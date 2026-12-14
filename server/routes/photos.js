import crypto from 'node:crypto';
import express, { Router } from 'express';
import { cleanJpeg, JpegError } from '../jpeg.js';
import { rateLimit } from '../middleware.js';
import { contentTypeOf } from '../photostore.js';

const MAX_FULL_BYTES = 2_500_000;
const MAX_THUMB_BYTES = 250_000;

/** The public address of a stored photo, as the website needs it. */
export function publicPhoto(photo, store) {
    return {
        id: photo.id,
        eventId: photo.eventId,
        url: store.url(photo.path),
        thumbUrl: store.url(photo.thumbPath),
        width: photo.width,
        height: photo.height,
        createdAt: photo.createdAt,
    };
}

function decode(value, maxBytes) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
    // Check the size before decoding so a huge string is never turned into a buffer.
    if (Math.floor((value.length * 3) / 4) > maxBytes + 3) return null;
    const buffer = Buffer.from(value, 'base64');
    return buffer.length <= maxBytes ? buffer : null;
}

/**
 * Guest photos. Anyone can add photos to an event and report a photo; one report hides
 * it until the organizer has looked at it (see the Photos panel of the admin page).
 * The browser sends one photo per request (a full size JPEG and a thumbnail, base64 in JSON)
 * so each request stays below the 4.5 MB body limit of serverless hosts.
 */
export function photoRoutes({ db, photos, fallbackEvent, config, logger }) {
    const router = Router();
    const { windowMs, uploads, reports } = config.photoRateLimit;
    const uploadLimiter = rateLimit({ windowMs, max: uploads });
    const reportLimiter = rateLimit({ windowMs, max: reports });

    const needStore = (req, res, next) =>
        photos ? next() : res.status(503).json({ error: 'Photo uploads are not available right now.' });

    const eventExists = async (id) => id === fallbackEvent.id || Boolean(await db.getEvent(id));

    // The events photos can be added to (names only), current event first.
    router.get('/events', async (req, res) => {
        const saved = await db.listEvents();
        const events = saved.map((e) => ({ id: e.id, name: e.data.name, current: e.current }));
        if (!events.some((e) => e.id === fallbackEvent.id)) {
            events.push({ id: fallbackEvent.id, name: fallbackEvent.name, current: !saved.some((e) => e.current) });
        }
        res.set('Cache-Control', 'no-cache');
        res.json({ events });
    });

    router.get('/', needStore, async (req, res) => {
        const eventId = typeof req.query.event === 'string' && req.query.event ? req.query.event : null;
        const rows = await db.listGuestPhotos({ eventId, status: 'visible', limit: 500 });
        res.set('Cache-Control', 'no-cache');
        res.json({ photos: rows.map((photo) => publicPhoto(photo, photos)) });
    });

    // Photo files when they are kept on disk (development). Supabase serves its own files.
    router.get(/^\/files\/(.+)$/, needStore, async (req, res) => {
        if (photos.kind !== 'disk') return res.status(404).json({ error: 'Not found' });
        try {
            const file = await photos.read(req.params[0]);
            res.set({ 'Content-Type': contentTypeOf(req.params[0]), 'Cache-Control': 'public, max-age=31536000, immutable' });
            res.send(file);
        } catch {
            res.status(404).json({ error: 'Not found' });
        }
    });

    router.post('/', needStore, uploadLimiter, express.json({ limit: '4mb' }), async (req, res) => {
        const body = req.body ?? {};
        // The hidden form field catches simple bots; pretend success so they move on.
        if (body.website) return res.status(201).json({ ok: true });

        if (body.consent !== true) {
            return res.status(400).json({ error: 'Please confirm that you took the photo and that the people in it are fine with it.' });
        }
        const eventId = typeof body.eventId === 'string' ? body.eventId : '';
        if (!eventId || !(await eventExists(eventId))) return res.status(404).json({ error: 'Unknown event.' });

        const fullRaw = decode(body.full, MAX_FULL_BYTES);
        const thumbRaw = decode(body.thumb, MAX_THUMB_BYTES);
        if (!fullRaw || !thumbRaw) return res.status(400).json({ error: 'The photo is too large or not a valid image.' });

        let full;
        let thumb;
        try {
            full = cleanJpeg(fullRaw, { maxSide: 4000 });
            thumb = cleanJpeg(thumbRaw, { maxSide: 1200 });
        } catch (err) {
            if (err instanceof JpegError) return res.status(400).json({ error: err.message });
            throw err;
        }

        const name = crypto.randomBytes(9).toString('hex');
        const path = `${eventId}/${name}.jpg`;
        const thumbPath = `${eventId}/${name}-t.jpg`;
        await photos.put(path, full.buffer, 'image/jpeg');
        try {
            await photos.put(thumbPath, thumb.buffer, 'image/jpeg');
            const row = await db.createGuestPhoto({
                eventId,
                path,
                thumbPath,
                width: full.width,
                height: full.height,
                bytes: full.buffer.length + thumb.buffer.length,
            });
            res.status(201).json({ ok: true, photo: publicPhoto(row, photos) });
        } catch (err) {
            await photos.remove([path, thumbPath]).catch((e) => logger.error('Could not clean up a photo:', e.message));
            throw err;
        }
    });

    router.post('/:id/report', needStore, reportLimiter, async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
        if (!(await db.reportGuestPhoto(id))) return res.status(404).json({ error: 'Not found' });
        res.json({ ok: true });
    });

    return router;
}
