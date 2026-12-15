import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { databaseConfig } from '../server/config.js';
import { openStorage } from '../server/storage/index.js';
import { calculateFee } from '../server/event.js';
import { toCsv } from '../server/routes/admin.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { cleanJpeg } from '../server/jpeg.js';
import { createDiskPhotoStore } from '../server/photostore.js';

const ADMIN_TOKEN = 'test-admin-token-1234567890';

const baseEvent = () => ({
    id: 'test-event',
    name: { en: 'Test Event', hu: 'Teszt esemény' },
    location: 'Somewhere',
    startsAt: '2026-08-08T00:00:00+02:00',
    endsAt: '2026-08-10T00:00:00+02:00',
    currency: 'HUF',
    registration: { open: true, closesAt: '2026-08-01T00:00:00+02:00', capacity: null },
    pricing: [
        { until: '2026-03-31T23:59:59+02:00', adult: 10000, child: 5000, infant: 0 },
        { adult: 12000, child: 6000, infant: 0 },
    ],
});

const validRegistration = (overrides = {}) => ({
    name: 'Kofi Mensah',
    email: 'kofi@example.com',
    phone: '+36 30 123 4567',
    adults: 2,
    children: 1,
    infants: 1,
    notes: 'Vegetarian',
    consent: 'yes',
    lang: 'en',
    ...overrides,
});


/** Storage backends to run the API suite against. MySQL only runs when TEST_MYSQL_URL is set. */
const BACKENDS = [['SQLite', () => openStorage({ client: 'sqlite', path: ':memory:' })]];

if (process.env.TEST_MYSQL_URL) {
    const mysqlConfig = databaseConfig({ DATABASE_URL: process.env.TEST_MYSQL_URL });
    BACKENDS.push([
        'MySQL',
        async () => {
            // Start every test from an empty schema; this also exercises the migrations.
            const { default: mysql } = await import('mysql2/promise');
            const { host, port, user, password, database } = mysqlConfig;
            const conn = await mysql.createConnection({ host, port, user, password, database });
            await conn.query('DROP TABLE IF EXISTS messages, registrations, events, guest_photos, gallery_albums, gallery_photos, schema_migrations');
            await conn.end();
            return openStorage(mysqlConfig);
        },
    ]);
}

if (process.env.TEST_POSTGRES_URL) {
    const pgConfig = databaseConfig({ DATABASE_URL: process.env.TEST_POSTGRES_URL });
    BACKENDS.push([
        'PostgreSQL',
        async () => {
            const { default: pg } = await import('pg');
            const { host, port, user, password, database } = pgConfig;
            const conn = new pg.Client({ host, port, user, password, database });
            await conn.connect();
            await conn.query('DROP TABLE IF EXISTS messages, registrations, events, guest_photos, gallery_albums, gallery_photos, schema_migrations');
            await conn.end();
            return openStorage(pgConfig);
        },
    ]);
}

for (const [backendName, openDb] of BACKENDS) {
describe(`API (${backendName})`, () => {
    let server;
    let baseUrl;
    let db;
    let event;
    let sentMail;
    let clock;

    let photoDir;
    async function startServer(eventOverrides = {}, envOverrides = {}) {
        if (server) await new Promise((r) => server.close(r));
        await db?.close();
        if (photoDir) fs.rmSync(photoDir, { recursive: true, force: true });
        photoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-photos-'));

        event = { ...baseEvent(), ...eventOverrides };
        db = await openDb();
        sentMail = [];
        const config = loadConfig({ ADMIN_TOKEN, RATE_LIMIT_MAX: '100', ...envOverrides });
        const mailer = { enabled: true, send: async (mail) => sentMail.push(mail) };
        const logger = { info() {}, error() {} };
        const photos = config.photosEnabled ? createDiskPhotoStore({ dir: photoDir }) : null;
        const gallery = config.photosEnabled
            ? createDiskPhotoStore({ dir: path.join(photoDir, 'gallery'), urlPrefix: '/api/gallery/files' })
            : null;
        const app = createApp({ config, db, event, mailer, logger, now: () => clock, photos, gallery });

        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    }

    function request(path, { method = 'GET', body, token, headers = {} } = {}) {
        return fetch(baseUrl + path, {
            method,
            headers: {
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...headers,
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
    }

    const flushMail = () => new Promise((r) => setImmediate(r));

    before(() => {
        clock = new Date('2026-03-01T12:00:00Z');
    });

    beforeEach(async () => {
        clock = new Date('2026-03-01T12:00:00Z');
        await startServer();
    });

    after(async () => {
        await new Promise((r) => server.close(r));
        await db.close();
        fs.rmSync(photoDir, { recursive: true, force: true });
        server = undefined;
        db = undefined;
    });

    describe('static site', () => {
        test('serves index.html with a CSP', async () => {
            const res = await request('/');
            assert.equal(res.status, 200);
            assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
            assert.match(await res.text(), /Akwaaba/);
        });

        test('serves the gallery page and an uncached photo list', async () => {
            const page = await request('/gallery.html');
            assert.equal(page.status, 200);
            assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
            const list = await request('/assets/data/gallery.json');
            assert.equal(list.status, 200);
            assert.equal(list.headers.get('cache-control'), 'no-cache');
            assert.ok(Array.isArray((await list.json()).photos));
        });

        test('serves the admin page, hidden from search engines', async () => {
            const res = await request('/admin.html');
            assert.equal(res.status, 200);
            assert.equal(res.headers.get('x-robots-tag'), 'noindex');
            assert.match(await res.text(), /name="robots" content="noindex/);
        });

        test('serves assets', async () => {
            const res = await request('/assets/js/main.js');
            assert.equal(res.status, 200);
        });

        test('does not expose server code, data or dotfiles', async () => {
            for (const path of ['/server/app.js', '/package.json', '/data/hunghanians.db', '/.git/config', '/assets/../server/app.js']) {
                const res = await request(path);
                assert.equal(res.status, 404, path);
            }
        });
    });

    describe('GET /api/event', () => {
        test('returns public event info with current prices', async () => {
            const res = await request('/api/event');
            assert.equal(res.status, 200);
            const body = await res.json();
            assert.equal(body.id, 'test-event');
            assert.equal(body.registrationOpen, true);
            assert.deepEqual(body.prices, { adult: 10000, child: 5000, infant: 0, validUntil: '2026-03-31T23:59:59+02:00' });
        });

        test('reports registration closed after the deadline', async () => {
            clock = new Date('2026-08-05T00:00:00Z');
            const body = await (await request('/api/event')).json();
            assert.equal(body.registrationOpen, false);
            assert.equal(body.registrationClosedReason, 'deadline_passed');
            assert.equal(body.prices.adult, 12000);
        });
    });

    describe('POST /api/contact', () => {
        const message = { name: 'Ama', email: 'Ama@Example.com', subject: 'Hello', message: 'Akwaaba!' };

        test('stores the message and notifies the organisers', async () => {
            const res = await request('/api/contact', { method: 'POST', body: message });
            assert.equal(res.status, 201);
            const [stored] = (await db.listMessages());
            assert.equal(stored.email, 'ama@example.com');
            await flushMail();
            assert.equal(sentMail.length, 1);
            assert.equal(sentMail[0].replyTo, 'ama@example.com');
        });

        test('accepts form-encoded bodies', async () => {
            const res = await fetch(`${baseUrl}/api/contact`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams(message),
            });
            assert.equal(res.status, 201);
        });

        test('rejects invalid input with field errors', async () => {
            const res = await request('/api/contact', { method: 'POST', body: { ...message, email: 'nope' } });
            assert.equal(res.status, 400);
            const body = await res.json();
            assert.ok(body.fields.email);
            assert.equal((await db.listMessages()).length, 0);
        });

        test('rejects malformed JSON', async () => {
            const res = await fetch(`${baseUrl}/api/contact`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{not json',
            });
            assert.equal(res.status, 400);
        });

        test('silently drops honeypot submissions', async () => {
            const res = await request('/api/contact', { method: 'POST', body: { ...message, website: 'http://spam' } });
            assert.equal(res.status, 201);
            assert.equal((await db.listMessages()).length, 0);
        });

        test('rate limits by IP', async () => {
            await startServer({}, { RATE_LIMIT_MAX: '2' });
            for (let i = 0; i < 2; i++) {
                assert.equal((await request('/api/contact', { method: 'POST', body: message })).status, 201);
            }
            const res = await request('/api/contact', { method: 'POST', body: message });
            assert.equal(res.status, 429);
            assert.ok(res.headers.get('retry-after'));
        });
    });

    describe('POST /api/registrations', () => {
        test('creates a registration with the earlybird fee and sends emails', async () => {
            const res = await request('/api/registrations', { method: 'POST', body: validRegistration() });
            assert.equal(res.status, 201);
            const body = await res.json();
            assert.equal(body.totalFee, 2 * 10000 + 5000);
            assert.equal(body.currency, 'HUF');

            await flushMail();
            const recipients = sentMail.map((m) => m.to).sort();
            assert.deepEqual(recipients, ['hunghanians@gmail.com', 'kofi@example.com']);
        });

        test('uses the regular price after the earlybird deadline', async () => {
            clock = new Date('2026-04-15T12:00:00Z');
            const body = await (await request('/api/registrations', { method: 'POST', body: validRegistration() })).json();
            assert.equal(body.totalFee, 2 * 12000 + 6000);
        });

        test('sends the confirmation in Hungarian when lang=hu', async () => {
            await request('/api/registrations', { method: 'POST', body: validRegistration({ lang: 'hu' }) });
            await flushMail();
            const confirmation = sentMail.find((m) => m.to === 'kofi@example.com');
            assert.match(confirmation.text, /Kedves Kofi Mensah/);
        });

        test('requires consent', async () => {
            const res = await request('/api/registrations', { method: 'POST', body: validRegistration({ consent: undefined }) });
            assert.equal(res.status, 400);
            assert.ok((await res.json()).fields.consent);
        });

        test('validates attendee counts', async () => {
            for (const bad of [{ adults: 0 }, { adults: 1.5 }, { children: -1 }, { adults: 'many' }]) {
                const res = await request('/api/registrations', { method: 'POST', body: validRegistration(bad) });
                assert.equal(res.status, 400, JSON.stringify(bad));
            }
        });

        test('rejects duplicate emails (case-insensitive)', async () => {
            await request('/api/registrations', { method: 'POST', body: validRegistration() });
            const res = await request('/api/registrations', {
                method: 'POST',
                body: validRegistration({ email: 'KOFI@example.com' }),
            });
            assert.equal(res.status, 409);
            assert.equal((await res.json()).reason, 'duplicate');
        });

        test('allows only one of two simultaneous registrations with the same email', async () => {
            const [a, b] = await Promise.all([
                request('/api/registrations', { method: 'POST', body: validRegistration() }),
                request('/api/registrations', { method: 'POST', body: validRegistration() }),
            ]);
            assert.deepEqual([a.status, b.status].sort(), [201, 409]);
            assert.equal((await db.listRegistrations(event.id)).length, 1);
        });

        test('health check reports the database', async () => {
            const res = await request('/api/health');
            assert.equal(res.status, 200);
            assert.equal((await res.json()).status, 'ok');
        });

        test('rejects registrations after the deadline', async () => {
            clock = new Date('2026-08-02T00:00:00Z');
            const res = await request('/api/registrations', { method: 'POST', body: validRegistration() });
            assert.equal(res.status, 409);
            assert.equal((await res.json()).reason, 'deadline_passed');
        });

        test('enforces capacity', async () => {
            await startServer({ registration: { open: true, capacity: 5 } });
            assert.equal((await request('/api/registrations', { method: 'POST', body: validRegistration() })).status, 201);
            // 4 people registered, 1 spot left; a party of 2 must be refused.
            const res = await request('/api/registrations', {
                method: 'POST',
                body: validRegistration({ email: 'other@example.com', adults: 2, children: 0, infants: 0 }),
            });
            assert.equal(res.status, 409);
            assert.equal((await res.json()).reason, 'full');
        });
    });

    describe('admin API', () => {
        test('is disabled without ADMIN_TOKEN', async () => {
            await startServer({}, { ADMIN_TOKEN: '' });
            assert.equal((await request('/api/admin/summary', { token: 'anything' })).status, 404);
        });

        test('requires the correct token', async () => {
            assert.equal((await request('/api/admin/summary')).status, 401);
            assert.equal((await request('/api/admin/summary', { token: 'wrong-token-wrong-token' })).status, 401);
            assert.equal((await request('/api/admin/summary', { token: ADMIN_TOKEN })).status, 200);
        });

        test('lists registrations, updates status and summarises', async () => {
            await request('/api/registrations', { method: 'POST', body: validRegistration() });
            await request('/api/registrations', {
                method: 'POST',
                body: validRegistration({ email: 'efua@example.com', adults: 1, children: 0, infants: 0 }),
            });

            const list = await (await request('/api/admin/registrations', { token: ADMIN_TOKEN })).json();
            assert.equal(list.length, 2);
            assert.equal(list[0].status, 'pending');

            const patched = await request(`/api/admin/registrations/${list[0].id}`, {
                method: 'PATCH',
                token: ADMIN_TOKEN,
                body: { status: 'paid' },
            });
            assert.equal(patched.status, 200);
            assert.equal((await patched.json()).status, 'paid');

            const bad = await request(`/api/admin/registrations/${list[0].id}`, {
                method: 'PATCH',
                token: ADMIN_TOKEN,
                body: { status: 'refunded' },
            });
            assert.equal(bad.status, 400);

            const summary = await (await request('/api/admin/summary', { token: ADMIN_TOKEN })).json();
            assert.equal(summary.expected.people, 5);
            assert.equal(summary.paidTotal, 25000);
            assert.equal(summary.outstandingTotal, 10000);
        });

        test('exports registrations as CSV', async () => {
            await request('/api/registrations', { method: 'POST', body: validRegistration({ notes: '=HYPERLINK("x")' }) });
            const res = await request('/api/admin/registrations?format=csv', { token: ADMIN_TOKEN });
            assert.equal(res.status, 200);
            assert.match(res.headers.get('content-type'), /text\/csv/);
            const bytes = Buffer.from(await res.arrayBuffer());
            assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM so Excel reads accents');
            const text = bytes.subarray(3).toString('utf8');
            assert.match(text, /^id,createdAt,name/);
            assert.match(text, /"'=HYPERLINK\(""x""\)"/);
        });

        test('lists messages and marks them handled', async () => {
            await request('/api/contact', {
                method: 'POST',
                body: { name: 'Ama', email: 'ama@example.com', subject: 'Hi', message: 'Hello' },
            });
            const [msg] = await (await request('/api/admin/messages', { token: ADMIN_TOKEN })).json();
            assert.equal(msg.handled, 0);
            const res = await request(`/api/admin/messages/${msg.id}`, { method: 'PATCH', token: ADMIN_TOKEN, body: { handled: true } });
            assert.equal(res.status, 200);
            assert.equal((await db.listMessages())[0].handled, 1);
        });
    });

    describe('events managed from the admin page', () => {
        const next = () => ({
            name: { en: 'Get Together 2027', hu: 'Ghánai találkozó 2027' },
            location: 'Inárcs, Szőlőhegy',
            mapQuery: 'Kelet-Európa Misszió Inárcs',
            startsAt: '2027-08-07T00:00:00+02:00',
            endsAt: '2027-08-09T00:00:00+02:00',
            currency: 'HUF',
            registration: { open: true, closesAt: '2027-08-01T00:00:00+02:00', capacity: '150' },
            pricing: [
                { until: '2027-03-31T23:59:59+02:00', adult: '11000', child: 5500, infant: 0 },
                { adult: 13000, child: 6500, infant: 0 },
            ],
            registrationUrl: 'https://forms.example.com/2027',
            facebookUrl: 'https://www.facebook.com/events/2027',
        });
        const put = (id, body) => request(`/api/admin/events/${id}`, { method: 'PUT', token: ADMIN_TOKEN, body });

        test('needs the admin token', async () => {
            assert.equal((await request('/api/admin/events')).status, 401);
            assert.equal((await request('/api/admin/events/get-together-2027', { method: 'PUT', body: next() })).status, 401);
        });

        test('lists the built-in event until one is saved', async () => {
            const body = await (await request('/api/admin/events', { token: ADMIN_TOKEN })).json();
            assert.equal(body.currentId, 'test-event');
            assert.equal(body.events[0].builtin, true);
        });

        test('keeps listing the built-in event after another one is saved', async () => {
            await put('get-together-2027', { ...next(), makeCurrent: true });
            const body = await (await request('/api/admin/events', { token: ADMIN_TOKEN })).json();
            assert.equal(body.currentId, 'get-together-2027');
            assert.deepEqual(body.events.map((e) => e.id).sort(), ['get-together-2027', 'test-event']);
            assert.equal(body.events.find((e) => e.id === 'test-event').builtin, true);
        });

        test('saves a new event, cleans the input and does not switch the website over by itself', async () => {
            // The first saved event becomes current; here it is a second one, so the website stays as it was.
            assert.equal((await put('test-event', event)).status, 200);
            const res = await put('get-together-2027', next());
            assert.equal(res.status, 200);
            const saved = await res.json();
            assert.equal(saved.current, false);
            assert.equal(saved.data.registration.capacity, 150);
            assert.equal(saved.data.pricing[0].adult, 11000);
            assert.equal(saved.data.startsAt, '2027-08-06T22:00:00.000Z');
            assert.equal((await (await request('/api/event')).json()).id, 'test-event');
        });

        test('making an event current changes what the public page gets, including prices and links', async () => {
            await put('test-event', event);
            await put('get-together-2027', next());
            const res = await request('/api/admin/events/get-together-2027/current', { method: 'POST', token: ADMIN_TOKEN });
            assert.equal(res.status, 200);
            const pub = await (await request('/api/event')).json();
            assert.equal(pub.id, 'get-together-2027');
            assert.equal(pub.name.hu, 'Ghánai találkozó 2027');
            assert.equal(pub.prices.adult, 11000);
            assert.equal(pub.registrationUrl, 'https://forms.example.com/2027');
            assert.equal(pub.mapQuery, 'Kelet-Európa Misszió Inárcs');
            const list = await (await request('/api/admin/events', { token: ADMIN_TOKEN })).json();
            assert.equal(list.events.filter((e) => e.current).length, 1);
        });

        test('registrations go to the current event and use its prices', async () => {
            await put('test-event', event);
            await put('get-together-2027', { ...next(), makeCurrent: true });
            const res = await request('/api/registrations', { method: 'POST', body: validRegistration() });
            assert.equal(res.status, 201);
            const [reg] = await db.listRegistrations('get-together-2027');
            assert.equal(reg.totalFee, 2 * 11000 + 5500);
            assert.equal((await db.listRegistrations('test-event')).length, 0);
        });

        test('can close registration from the admin page', async () => {
            await put('test-event', { ...event, registration: { open: false } , makeCurrent: true });
            const pub = await (await request('/api/event')).json();
            assert.equal(pub.registrationOpen, false);
            assert.equal(pub.registrationClosedReason, 'closed');
        });

        test('rejects bad input with a clear message', async () => {
            const bad = await put('Bad Id!', next());
            assert.equal(bad.status, 400);
            assert.match((await bad.json()).error, /lowercase/);

            for (const [change, field] of [
                [{ name: { en: '', hu: 'x' } }, 'nameEn'],
                [{ endsAt: '2027-08-01T00:00:00+02:00' }, 'endsAt'],
                [{ pricing: [] }, 'pricing'],
                [{ pricing: [{ adult: 1, child: 1 }, { adult: 2, child: 2 }] }, 'pricing'],
                [{ registrationUrl: 'http://insecure.example.com' }, 'registrationUrl'],
                [{ registration: { open: true, capacity: 'many' } }, 'capacity'],
            ]) {
                const res = await put('get-together-2027', { ...next(), ...change });
                assert.equal(res.status, 400, field);
                assert.ok((await res.json()).fields[field], field);
            }
        });

        test('cannot make an unsaved event current', async () => {
            const res = await request('/api/admin/events/nope-nope/current', { method: 'POST', token: ADMIN_TOKEN });
            assert.equal(res.status, 404);
        });

        test('summary and CSV can be requested for another event', async () => {
            await put('test-event', event);
            await put('get-together-2027', next());
            await db.createRegistration({ eventId: 'get-together-2027', name: 'A', email: 'a@example.com', phone: null, adults: 1, children: 0, infants: 0, notes: null, lang: 'en', totalFee: 11000, currency: 'HUF' });
            const sum = await (await request('/api/admin/summary?event=get-together-2027', { token: ADMIN_TOKEN })).json();
            assert.equal(sum.eventId, 'get-together-2027');
            assert.equal(sum.expected.people, 1);
            assert.equal((await request('/api/admin/summary?event=unknown', { token: ADMIN_TOKEN })).status, 404);
        });
    });

    describe('gallery managed from the admin page', () => {
        const admin = (path, options = {}) => request(`/api/admin/gallery${path}`, { token: ADMIN_TOKEN, ...options });
        const jpegBase64 = async (size) =>
            (await sharp({ create: { width: size, height: Math.round(size * 0.66), channels: 3, background: '#0a5c36' } }).jpeg().toBuffer()).toString('base64');
        const newPhoto = async (overrides = {}) => ({
            album: 'summer',
            caption: { en: 'Dance circle', hu: 'Tánc' },
            color: '#0a5c36',
            v480: await jpegBase64(480),
            v960: await jpegBase64(960),
            v1920: await jpegBase64(1920),
            ...overrides,
        });
        const makeAlbum = (id = 'summer', en = 'Summer') =>
            admin(`/albums/${id}`, { method: 'PUT', body: { title: { en, hu: `${en} HU` } } });

        test('needs the admin token', async () => {
            assert.equal((await request('/api/admin/gallery')).status, 401);
            assert.equal((await request('/api/admin/gallery/import', { method: 'POST', body: {} })).status, 401);
        });

        test('albums can be created, listed and deleted when empty', async () => {
            assert.equal((await makeAlbum('x')).status, 400); // too short an address
            assert.equal((await makeAlbum('summer')).status, 200);
            const list = await (await admin('')).json();
            assert.deepEqual(list.albums.map((a) => [a.id, a.title.en, a.title.hu]), [['summer', 'Summer', 'Summer HU']]);
            assert.equal((await admin('/albums/summer', { method: 'DELETE' })).status, 200);
            assert.equal((await admin('/albums/summer', { method: 'DELETE' })).status, 404);
        });

        test('uploads a photo in three sizes and shows it on the public gallery', async () => {
            await makeAlbum();
            const res = await admin('/photos', { method: 'POST', body: await newPhoto() });
            assert.equal(res.status, 201);
            const photo = await res.json();
            assert.equal(photo.album, 'summer');
            assert.equal(photo.width, 1920);

            const pub = await (await request('/api/gallery')).json();
            assert.equal(pub.photos.length, 1);
            assert.equal(pub.photos[0].caption.hu, 'Tánc');
            assert.equal(pub.photos[0].featured, false);
            assert.deepEqual(Object.keys(pub.photos[0].src), ['480', '960', '1920']);
            assert.equal((await request(pub.photos[0].src[960])).status, 200);
            assert.deepEqual(pub.albums.map((a) => a.id), ['summer']);
            assert.equal((await (await admin('')).json()).stats.photos, 1);
        });

        test('refuses a photo for an unknown album or with a bad image', async () => {
            await makeAlbum();
            assert.equal((await admin('/photos', { method: 'POST', body: await newPhoto({ album: 'nope-nope' }) })).status, 400);
            assert.equal((await admin('/photos', { method: 'POST', body: await newPhoto({ v480: Buffer.from('not an image').toString('base64') }) })).status, 400);
            assert.equal((await admin('/photos', { method: 'POST', body: await newPhoto({ color: 'red' }) })).status, 400);
            assert.equal((await (await request('/api/gallery')).json()).photos.length, 0);
        });

        test('edits captions, moves between albums and keeps featured positions unique', async () => {
            await makeAlbum();
            await makeAlbum('winter', 'Winter');
            const a = await (await admin('/photos', { method: 'POST', body: await newPhoto() })).json();
            const b = await (await admin('/photos', { method: 'POST', body: await newPhoto() })).json();
            const patch = (photo, body) => admin(`/photos/${photo.dbId}`, { method: 'PATCH', body });

            assert.equal((await patch(a, { featured: 2 })).status, 200);
            assert.equal((await patch(b, { featured: 2 })).status, 200); // takes the place of a
            const list = (await (await request('/api/gallery')).json()).photos;
            assert.equal(list.filter((p) => p.featured === 2).length, 1);
            assert.equal(list.find((p) => p.featured === 2).id, b.id);

            assert.equal((await patch(a, { featured: 9 })).status, 400);
            assert.equal((await patch(a, { album: 'nope-nope' })).status, 400);
            const moved = await (await patch(a, { album: 'winter', caption: { en: 'New', hu: 'Új' } })).json();
            assert.equal(moved.album, 'winter');
            assert.equal(moved.caption.hu, 'Új');
            assert.equal((await admin('/albums/winter', { method: 'DELETE' })).status, 409);
            assert.equal((await patch({ dbId: 9999 }, { featured: null })).status, 404);
        });

        test('deleting a photo removes its files', async () => {
            await makeAlbum();
            const photo = await (await admin('/photos', { method: 'POST', body: await newPhoto() })).json();
            const url = photo.src[480];
            assert.equal((await request(url)).status, 200);
            assert.equal((await admin(`/photos/${photo.dbId}`, { method: 'DELETE' })).status, 200);
            assert.equal((await request(url)).status, 404);
            assert.equal((await (await request('/api/gallery')).json()).photos.length, 0);
        });

        test('imports the photos that came with the website, a few at a time, and only once', async () => {
            const manifest = JSON.parse(fs.readFileSync('assets/data/gallery.json', 'utf8'));
            const status = await (await admin('/import')).json();
            assert.equal(status.total, manifest.photos.length);
            assert.equal(status.remaining, manifest.photos.length);

            let remaining = status.remaining;
            let calls = 0;
            while (remaining > 0 && calls++ < 20) {
                const res = await admin('/import', { method: 'POST', body: {} });
                assert.equal(res.status, 200);
                remaining = (await res.json()).remaining;
            }
            assert.equal(remaining, 0);
            assert.ok(calls > 1, 'imports in several rounds');

            const pub = await (await request('/api/gallery')).json();
            assert.equal(pub.photos.length, manifest.photos.length);
            assert.deepEqual(pub.photos.map((p) => p.id), manifest.photos.map((p) => p.id), 'same order as before');
            assert.deepEqual(pub.albums.map((a) => a.id), manifest.albums.map((a) => a.id));
            assert.equal((await request(pub.photos[0].src[1920])).status, 200);
            assert.ok(pub.photos.every((p) => p.featured === false || (p.featured >= 1 && p.featured <= 5)));

            assert.equal((await (await admin('/import', { method: 'POST', body: {} })).json()).imported, 0);
            assert.equal((await (await request('/api/gallery')).json()).photos.length, manifest.photos.length);
        });
    });

    describe('guest photos', () => {
        /** A real JPEG, with a fake EXIF block (as phones write, GPS included) inserted after the start marker. */
        async function jpeg({ width = 800, height = 600, withExif = false } = {}) {
            const plain = await sharp({ create: { width, height, channels: 3, background: '#c8102e' } }).jpeg().toBuffer();
            if (!withExif) return plain;
            const payload = Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from('GPS-LATITUDE-47.5 GPS-LONGITUDE-19.0')]);
            const segment = Buffer.alloc(4 + payload.length);
            segment.writeUInt16BE(0xffe1, 0);
            segment.writeUInt16BE(payload.length + 2, 2);
            payload.copy(segment, 4);
            return Buffer.concat([plain.subarray(0, 2), segment, plain.subarray(2)]);
        }
        const b64 = (buf) => buf.toString('base64');
        const upload = async (overrides = {}) =>
            request('/api/photos', {
                method: 'POST',
                body: {
                    eventId: 'test-event',
                    consent: true,
                    full: b64(await jpeg({ withExif: true })),
                    thumb: b64(await jpeg({ width: 200, height: 150 })),
                    ...overrides,
                },
            });

        test('stores a photo, removes the location data and lists it', async () => {
            const res = await upload();
            assert.equal(res.status, 201);
            const { photo } = await res.json();
            assert.equal(photo.eventId, 'test-event');
            assert.equal(photo.width, 800);
            assert.equal(photo.height, 600);

            const file = Buffer.from(await (await request(photo.url)).arrayBuffer());
            assert.ok(!file.includes('GPS-LATITUDE'), 'the location must not be stored');
            assert.deepEqual([...file.subarray(0, 2)], [0xff, 0xd8]);
            assert.equal((await sharp(file).metadata()).width, 800);

            const list = await (await request('/api/photos?event=test-event')).json();
            assert.equal(list.photos.length, 1);
            assert.equal((await (await request('/api/photos?event=other-event')).json()).photos.length, 0);
        });

        test('needs consent, a known event and a real JPEG', async () => {
            assert.equal((await upload({ consent: false })).status, 400);
            assert.equal((await upload({ eventId: 'no-such-event' })).status, 404);
            assert.equal((await upload({ full: b64(Buffer.from('not an image at all')) })).status, 400);
            assert.equal((await upload({ full: 'not base64!' })).status, 400);
            assert.equal((await upload({ full: b64(Buffer.alloc(3_000_000, 1)) })).status, 400);
            assert.equal((await (await request('/api/photos')).json()).photos.length, 0);
        });

        test('a filled-in hidden field is ignored without storing anything', async () => {
            const res = await upload({ website: 'http://spam.example' });
            assert.equal(res.status, 201);
            assert.equal((await (await request('/api/photos')).json()).photos.length, 0);
        });

        test('one report hides a photo until the organizer restores it', async () => {
            const { photo } = await (await upload()).json();
            assert.equal((await request(`/api/photos/${photo.id}/report`, { method: 'POST' })).status, 200);
            assert.equal((await (await request('/api/photos')).json()).photos.length, 0);

            const admin = await (await request('/api/admin/photos', { token: ADMIN_TOKEN })).json();
            assert.equal(admin.photos[0].status, 'hidden');
            assert.equal(admin.photos[0].reports, 1);
            assert.equal(admin.stats.photos, 1);

            const patch = (status) =>
                request(`/api/admin/photos/${photo.id}`, { method: 'PATCH', body: { status }, token: ADMIN_TOKEN });
            assert.equal((await patch('visible')).status, 200);
            assert.equal((await (await request('/api/photos')).json()).photos.length, 1);
            assert.equal((await patch('nonsense')).status, 400);
            assert.equal((await request('/api/photos/9999/report', { method: 'POST' })).status, 404);
        });

        test('the organizer can delete a photo and its files', async () => {
            const { photo } = await (await upload()).json();
            assert.equal((await request(photo.url)).status, 200);
            const del = (id, token) => request(`/api/admin/photos/${id}`, { method: 'DELETE', token });
            assert.equal((await del(photo.id)).status, 401);
            assert.equal((await del(photo.id, ADMIN_TOKEN)).status, 200);
            assert.equal((await request(photo.url)).status, 404);
            assert.equal((await request(photo.thumbUrl)).status, 404);
            assert.equal((await del(photo.id, ADMIN_TOKEN)).status, 404);
        });

        test('the admin photo list needs the token', async () => {
            assert.equal((await request('/api/admin/photos')).status, 401);
        });

        test('uploads are limited per visitor', async () => {
            await startServer({}, { PHOTO_UPLOADS_PER_HOUR: '2' });
            assert.equal((await upload()).status, 201);
            assert.equal((await upload()).status, 201);
            assert.equal((await upload()).status, 429);
        });

        test('photos are switched off where there is no storage', async () => {
            await startServer({}, { VERCEL: '1' });
            assert.equal((await upload()).status, 503);
            assert.equal((await request('/api/photos')).status, 503);
        });
    });
});
}

describe('database configuration', () => {
    test('defaults to a local SQLite file', () => {
        assert.equal(databaseConfig({}).client, 'sqlite');
        assert.equal(databaseConfig({ DATABASE_PATH: '/tmp/x.db' }).path, '/tmp/x.db');
    });

    test('parses DATABASE_URL, including encoded credentials', () => {
        const cfg = databaseConfig({ DATABASE_URL: 'mysql://user%40x:p%23ss@db.example.com:3307/hh' });
        assert.deepEqual(
            { client: cfg.client, host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database },
            { client: 'mysql', host: 'db.example.com', port: 3307, user: 'user@x', password: 'p#ss', database: 'hh' },
        );
    });

    test('parses a PostgreSQL DATABASE_URL (Supabase pooler user names contain a dot)', () => {
        const cfg = databaseConfig({ DATABASE_URL: 'postgresql://app.abc123:p%40ss@pooler.example.com:6543/postgres' });
        assert.deepEqual(
            { client: cfg.client, host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database },
            { client: 'postgres', host: 'pooler.example.com', port: 6543, user: 'app.abc123', password: 'p@ss', database: 'postgres' },
        );
    });

    test('rejects a DATABASE_URL that is neither MySQL nor PostgreSQL', () => {
        assert.throws(() => databaseConfig({ DATABASE_URL: 'sqlite://x' }), /mysql:\/\/ or postgres:\/\//);
    });

    test('accepts the common MySQL variable names and reports which were used', () => {
        const cfg = databaseConfig({ DB_HOST: 'h', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_NAME: 'd' });
        assert.equal(cfg.client, 'mysql');
        assert.equal(cfg.port, 3306);
        assert.deepEqual(cfg.source, ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_NAME']);
    });

    test('explains which variables are missing', () => {
        assert.throws(() => databaseConfig({ MYSQL_HOST: 'h', MYSQL_USER: 'u' }), /MYSQL_DATABASE/);
    });
});

describe('helpers', () => {
    test('calculateFee picks the tier valid at the given time', () => {
        const ev = baseEvent();
        const party = { adults: 1, children: 2, infants: 1 };
        assert.equal(calculateFee(ev, party, new Date('2026-03-31T21:00:00Z')), 20000);
        assert.equal(calculateFee(ev, party, new Date('2026-04-01T00:00:00Z')), 24000);
    });

    test('toCsv escapes quotes, commas and newlines', () => {
        const csv = toCsv([{ a: 'x,y', b: 'say "hi"\nthere' }], ['a', 'b']);
        assert.equal(csv, '﻿a,b\r\n"x,y","say ""hi""\nthere"\r\n');
    });
});

describe('cleanJpeg', () => {
    test('rejects things that are not JPEG images', () => {
        assert.throws(() => cleanJpeg(Buffer.from('hello world, not an image')), /Not a JPEG/);
        assert.throws(() => cleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])), /Damaged/);
    });

    test('keeps a plain JPEG decodable and reports its size', async () => {
        const plain = await sharp({ create: { width: 64, height: 32, channels: 3, background: '#0a5c36' } }).jpeg().toBuffer();
        const { buffer, width, height } = cleanJpeg(plain);
        assert.equal(width, 64);
        assert.equal(height, 32);
        assert.equal((await sharp(buffer).metadata()).height, 32);
    });

    test('refuses pictures that are too large', async () => {
        const big = await sharp({ create: { width: 500, height: 100, channels: 3, background: '#000' } }).jpeg().toBuffer();
        assert.throws(() => cleanJpeg(big, { maxSide: 400 }), /too large/);
    });
});

if (process.env.TEST_POSTGRES_URL) {
    describe('PostgreSQL start-up behind a transaction pooler', () => {
        test('an old session-level migration lock does not block a start when nothing needs migrating', async () => {
            const pgConfig = databaseConfig({ DATABASE_URL: process.env.TEST_POSTGRES_URL });
            const { default: pg } = await import('pg');
            const { host, port, user, password, database } = pgConfig;
            const reset = new pg.Client({ host, port, user, password, database });
            await reset.connect();
            await reset.query('DROP TABLE IF EXISTS messages, registrations, events, guest_photos, gallery_albums, gallery_photos, schema_migrations');
            await reset.end();

            const first = await openStorage(pgConfig); // creates the schema
            await first.close();

            // What a transaction pooler leaves behind: a lock that nobody will ever release.
            const holder = new pg.Client({ host, port, user, password, database });
            await holder.connect();
            await holder.query("SELECT pg_advisory_lock(hashtext('hunghanians_migrations'))");
            try {
                const second = await Promise.race([
                    openStorage(pgConfig),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('start-up waited for the lock')), 5000)),
                ]);
                await second.ping();
                await second.close();
            } finally {
                await holder.end();
            }
        });
    });
}
