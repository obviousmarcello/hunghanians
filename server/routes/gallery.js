import crypto from 'node:crypto';
import { Router } from 'express';
import { cleanJpeg, JpegError } from '../jpeg.js';
import { contentTypeOf } from '../photostore.js';

export const SIZES = [480, 960, 1920];
const SLUG = /^[a-z0-9][a-z0-9-]{2,59}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_BYTES = { 480: 150_000, 960: 500_000, 1920: 1_400_000 };

/** A gallery photo as the website needs it (the same shape the gallery page has always used). */
export function publicGalleryPhoto(row, store) {
    const src = Object.fromEntries(SIZES.map((size) => [size, store.url(`${row.folder}-${size}.${row.ext}`)]));
    return {
        id: row.slug,
        album: row.album,
        width: row.width,
        height: row.height,
        color: row.color,
        featured: row.featured ?? false,
        caption: row.caption,
        src,
    };
}

function decode(value, maxBytes) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
    if (Math.floor((value.length * 3) / 4) > maxBytes + 3) return null;
    const buffer = Buffer.from(value, 'base64');
    return buffer.length <= maxBytes ? buffer : null;
}

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function validTitle(title) {
    const en = text(title?.en, 200);
    const hu = text(title?.hu, 200) || en;
    return en ? { en, hu } : null;
}

/** GET /api/gallery: the website's own photos and albums. */
export function galleryRoutes({ db, gallery }) {
    const router = Router();
    const needStore = (req, res, next) =>
        gallery ? next() : res.status(503).json({ error: 'Photo storage is not set up.' });

    router.get('/', needStore, async (req, res) => {
        const [albums, photos] = await Promise.all([db.listGalleryAlbums(), db.listGalleryPhotos()]);
        // A short shared cache keeps the database quiet; changes show up within about half a minute.
        res.set('Cache-Control', 'public, max-age=0, s-maxage=30, stale-while-revalidate=300');
        res.json({
            albums: albums.map(({ id, title }) => ({ id, title })),
            photos: photos.map((row) => publicGalleryPhoto(row, gallery)),
        });
    });

    // Files, when they are kept on disk (development). Supabase serves its own files.
    router.get(/^\/files\/(.+)$/, needStore, async (req, res) => {
        if (gallery.kind !== 'disk') return res.status(404).json({ error: 'Not found' });
        try {
            const file = await gallery.read(req.params[0]);
            res.set({ 'Content-Type': contentTypeOf(req.params[0]), 'Cache-Control': 'public, max-age=31536000, immutable' });
            res.send(file);
        } catch {
            res.status(404).json({ error: 'Not found' });
        }
    });

    return router;
}

/** Mounted under /api/admin/gallery (the caller has already checked the admin token). */
export function galleryAdminRoutes({ db, gallery, logger }) {
    const router = Router();
    const needStore = (req, res, next) =>
        gallery ? next() : res.status(503).json({ error: 'Photo storage is not set up.' });

    const parseId = (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            res.status(400).json({ error: 'Invalid id' });
            return null;
        }
        return id;
    };
    const filesOf = (row) => SIZES.map((size) => `${row.folder}-${size}.${row.ext}`);
    const adminPhoto = (row) => ({ ...publicGalleryPhoto(row, gallery), dbId: row.id, bytes: row.bytes });

    router.get('/', needStore, async (req, res) => {
        const [albums, photos, stats] = await Promise.all([db.listGalleryAlbums(), db.listGalleryPhotos(), db.galleryStats()]);
        res.json({ albums, photos: photos.map(adminPhoto), stats });
    });

    // ---- albums ----
    router.put('/albums/:id', needStore, async (req, res) => {
        const id = req.params.id;
        const title = validTitle(req.body?.title);
        if (!SLUG.test(id)) return res.status(400).json({ error: 'The album address may use lowercase letters, numbers and dashes (3 to 60 characters).' });
        if (!title) return res.status(400).json({ error: 'Give the album a name.' });
        await db.saveGalleryAlbum({ id, title });
        res.json({ ok: true });
    });

    router.delete('/albums/:id', needStore, async (req, res) => {
        const result = await db.deleteGalleryAlbum(req.params.id);
        if (result === 'missing') return res.status(404).json({ error: 'Not found' });
        if (result === 'not_empty') return res.status(409).json({ error: 'Move or delete the photos in this album first.' });
        res.json({ ok: true });
    });

    // ---- photos ----
    // The browser sends the three sizes as JPEG (one photo per request keeps the body small).
    router.post('/photos', needStore, async (req, res) => {
        const body = req.body ?? {};
        const albums = await db.listGalleryAlbums();
        if (!albums.some((a) => a.id === body.album)) return res.status(400).json({ error: 'Choose an album.' });
        if (!COLOR.test(body.color ?? '')) return res.status(400).json({ error: 'Invalid colour.' });

        const cleaned = {};
        try {
            for (const size of SIZES) {
                const raw = decode(body[`v${size}`], MAX_BYTES[size]);
                if (!raw) return res.status(400).json({ error: 'The photo is too large or not a valid image.' });
                cleaned[size] = cleanJpeg(raw, { maxSide: size + 100 });
            }
        } catch (err) {
            if (err instanceof JpegError) return res.status(400).json({ error: err.message });
            throw err;
        }

        const slug = crypto.randomBytes(6).toString('hex');
        const folder = `${body.album}/${slug}`;
        const keys = SIZES.map((size) => `${folder}-${size}.jpg`);
        try {
            await Promise.all(SIZES.map((size, i) => gallery.put(keys[i], cleaned[size].buffer, 'image/jpeg')));
            const row = await db.createGalleryPhoto({
                slug,
                folder,
                ext: 'jpg',
                album: body.album,
                width: cleaned[1920].width,
                height: cleaned[1920].height,
                color: body.color.toLowerCase(),
                caption: { en: text(body.caption?.en, 300), hu: text(body.caption?.hu, 300) },
                bytes: SIZES.reduce((sum, size) => sum + cleaned[size].buffer.length, 0),
            });
            res.status(201).json(adminPhoto(row));
        } catch (err) {
            await gallery.remove(keys).catch((e) => logger.error('Could not clean up a photo:', e.message));
            throw err;
        }
    });

    router.patch('/photos/:id', needStore, async (req, res) => {
        const id = parseId(req, res);
        if (id === null) return;
        const body = req.body ?? {};
        const patch = {};
        if ('album' in body) {
            const albums = await db.listGalleryAlbums();
            if (!albums.some((a) => a.id === body.album)) return res.status(400).json({ error: 'Unknown album.' });
            patch.album = body.album;
        }
        if ('caption' in body) patch.caption = { en: text(body.caption?.en, 300), hu: text(body.caption?.hu, 300) };
        if ('featured' in body) {
            const n = body.featured;
            if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 5)) {
                return res.status(400).json({ error: 'Featured must be empty or a number from 1 to 5.' });
            }
            patch.featured = n;
        }
        const row = await db.updateGalleryPhoto(id, patch);
        if (!row) return res.status(404).json({ error: 'Not found' });
        res.json(adminPhoto(row));
    });

    router.delete('/photos/:id', needStore, async (req, res) => {
        const id = parseId(req, res);
        if (id === null) return;
        const row = await db.deleteGalleryPhoto(id);
        if (!row) return res.status(404).json({ error: 'Not found' });
        await gallery.remove(filesOf(row)).catch((err) => logger.error('Could not delete photo files:', err.message));
        res.json({ ok: true });
    });

    return router;
}
