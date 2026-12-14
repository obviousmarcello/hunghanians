import express, { Router } from 'express';
import { validateEventInput } from '../event.js';
import { requireAdmin } from '../middleware.js';
import { galleryAdminRoutes } from './gallery.js';
import { publicPhoto } from './photos.js';

const STATUSES = new Set(['pending', 'paid', 'cancelled']);

const REGISTRATION_CSV_COLUMNS = [
    'id', 'createdAt', 'name', 'email', 'phone', 'adults', 'children', 'infants',
    'notes', 'lang', 'totalFee', 'currency', 'status',
];

function csvCell(value) {
    if (value == null) return '';
    let s = String(value);
    // Neutralise spreadsheet formula injection.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows, columns) {
    const lines = [columns.join(',')];
    for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(','));
    // BOM so Excel opens UTF-8 (Hungarian accents) correctly.
    return `﻿${lines.join('\r\n')}\r\n`;
}

function parseId(req, res) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
        res.status(400).json({ error: 'Invalid id' });
        return null;
    }
    return id;
}

/**
 * Admin API, protected by the ADMIN_TOKEN bearer token. Examples:
 *
 *   curl -H "Authorization: Bearer $ADMIN_TOKEN" https://hunghanians.hu/api/admin/summary
 *   curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://hunghanians.hu/api/admin/registrations?format=csv" -o registrations.csv
 *   curl -X PATCH -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
 *        -d '{"status":"paid"}' https://hunghanians.hu/api/admin/registrations/12
 */
export function adminRoutes({ db, getEvent, fallbackEvent, config, photos = null, gallery = null, logger = console }) {
    const router = Router();
    router.use(requireAdmin(config.adminToken));
    router.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });

    // The event the request is about: ?event=<id>, or the one the website currently shows.
    const eventFor = async (req) => {
        const id = req.query.event;
        if (!id) return getEvent();
        return (await db.getEvent(String(id))) ?? (fallbackEvent.id === id ? fallbackEvent : null);
    };

    router.get('/events', async (req, res) => {
        const saved = await db.listEvents();
        const currentId = saved.find((e) => e.current)?.id ?? fallbackEvent.id;
        // The built-in event stays in the list until it has been saved, so its registrations can still be found.
        const builtin = { id: fallbackEvent.id, current: currentId === fallbackEvent.id, builtin: true, updatedAt: null, data: fallbackEvent };
        res.json({ currentId, events: saved.some((e) => e.id === fallbackEvent.id) ? saved : [...saved, builtin] });
    });

    router.put('/events/:id', async (req, res) => {
        const { value, errors } = validateEventInput(req.body, req.params.id);
        if (Object.keys(errors).length) {
            return res.status(400).json({ error: Object.values(errors)[0], fields: errors });
        }
        await db.saveEvent(value, { makeCurrent: req.body?.makeCurrent === true });
        const saved = (await db.listEvents()).find((e) => e.id === value.id);
        res.json(saved);
    });

    router.post('/events/:id/current', async (req, res) => {
        if (!(await db.setCurrentEvent(req.params.id))) {
            return res.status(404).json({ error: 'Save the event first, then make it current.' });
        }
        res.json({ ok: true, currentId: req.params.id });
    });

    router.get('/summary', async (req, res) => {
        const event = await eventFor(req);
        if (!event) return res.status(404).json({ error: 'Unknown event' });
        const byStatus = await db.registrationSummary(event.id);
        const active = byStatus.filter((r) => r.status !== 'cancelled');
        const sum = (rows, key) => rows.reduce((acc, r) => acc + r[key], 0);
        res.json({
            eventId: event.id,
            byStatus,
            expected: {
                registrations: sum(active, 'registrations'),
                adults: sum(active, 'adults'),
                children: sum(active, 'children'),
                infants: sum(active, 'infants'),
                people: sum(active, 'adults') + sum(active, 'children') + sum(active, 'infants'),
            },
            paidTotal: sum(byStatus.filter((r) => r.status === 'paid'), 'totalFee'),
            outstandingTotal: sum(byStatus.filter((r) => r.status === 'pending'), 'totalFee'),
            currency: event.currency,
        });
    });

    router.get('/registrations', async (req, res) => {
        const event = await eventFor(req);
        if (!event) return res.status(404).json({ error: 'Unknown event' });
        const rows = await db.listRegistrations(event.id);
        if (req.query.format === 'csv') {
            res.set('Content-Type', 'text/csv; charset=utf-8');
            res.set('Content-Disposition', `attachment; filename="${event.id}-registrations.csv"`);
            return res.send(toCsv(rows, REGISTRATION_CSV_COLUMNS));
        }
        res.json(rows);
    });

    router.patch('/registrations/:id', async (req, res) => {
        const id = parseId(req, res);
        if (id === null) return;
        const status = req.body?.status;
        if (!STATUSES.has(status)) {
            return res.status(400).json({ error: `status must be one of: ${[...STATUSES].join(', ')}` });
        }
        if (!(await db.setRegistrationStatus(id, status))) return res.status(404).json({ error: 'Not found' });
        res.json(await db.getRegistration(id));
    });

    router.get('/messages', async (req, res) => {
        res.json(await db.listMessages());
    });

    router.patch('/messages/:id', async (req, res) => {
        const id = parseId(req, res);
        if (id === null) return;
        if (typeof req.body?.handled !== 'boolean') {
            return res.status(400).json({ error: 'handled must be true or false' });
        }
        if (!(await db.setMessageHandled(id, req.body.handled))) return res.status(404).json({ error: 'Not found' });
        res.json({ ok: true });
    });

    // ---- The website's own gallery (photos, albums, import) ----
    router.use('/gallery', express.json({ limit: '4mb' }), galleryAdminRoutes({ db, gallery, logger }));

    // ---- Guest photos ----
    const needPhotos = (req, res, next) =>
        photos ? next() : res.status(503).json({ error: 'Photo storage is not set up.' });

    // All photos, hidden ones included, so reported photos can be reviewed.
    router.get('/photos', needPhotos, async (req, res) => {
        const eventId = typeof req.query.event === 'string' && req.query.event ? req.query.event : null;
        const rows = await db.listGuestPhotos({ eventId, limit: 1000 });
        res.json({
            stats: await db.guestPhotoStats(),
            photos: rows.map((row) => ({ ...publicPhoto(row, photos), status: row.status, reports: row.reports })),
        });
    });

    router.patch('/photos/:id', needPhotos, async (req, res) => {
        const id = parseId(req, res);
        if (id === null) return;
        const status = req.body?.status;
        if (status !== 'visible' && status !== 'hidden') {
            return res.status(400).json({ error: 'status must be visible or hidden' });
        }
        if (!(await db.setGuestPhotoStatus(id, status))) return res.status(404).json({ error: 'Not found' });
        res.json({ ok: true });
    });

    router.delete('/photos/:id', needPhotos, async (req, res) => {
        const id = parseId(req, res);
        if (id === null) return;
        const photo = await db.deleteGuestPhoto(id);
        if (!photo) return res.status(404).json({ error: 'Not found' });
        // The row is gone either way; a file that could not be removed is only logged.
        await photos.remove([photo.path, photo.thumbPath]).catch((err) => logger.error('Could not delete a photo file:', err.message));
        res.json({ ok: true });
    });

    return router;
}
