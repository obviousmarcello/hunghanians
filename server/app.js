import path from 'node:path';
import express from 'express';
import { ROOT_DIR } from './config.js';
import { cors, INDEX_CSP, securityHeaders } from './middleware.js';
import { createEventSource } from './event.js';
import { createPhotoStore } from './photostore.js';
import { galleryRoutes } from './routes/gallery.js';
import { photoRoutes } from './routes/photos.js';
import { adminRoutes } from './routes/admin.js';
import { publicRoutes } from './routes/public.js';

/**
 * Builds the Express app. Dependencies are injected so tests can use an
 * in-memory database, a fake mailer and a fixed clock.
 */
export function createApp({ config, db, event, mailer, logger = console, now, photos, gallery }) {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy);
    app.use(securityHeaders);

    // ---- API ----
    const api = express.Router();
    api.use(cors(config.corsOrigins));
    // Guest photos bring their own (larger) body parser, so they are mounted before the small global one.
    photos ??= config.photosEnabled ? createPhotoStore(config) : null;
    gallery ??= config.photosEnabled ? createPhotoStore(config, { purpose: 'gallery' }) : null;
    api.use('/gallery', galleryRoutes({ db, gallery }));
    api.use('/photos', photoRoutes({ db, photos, fallbackEvent: event, config, logger }));
    // Admin gallery uploads carry photos, so that part has its own, larger body limit (see routes/admin.js).
    const smallJson = express.json({ limit: '20kb' });
    api.use((req, res, next) => (req.path.startsWith('/admin/gallery') ? next() : smallJson(req, res, next)));
    api.use(express.urlencoded({ extended: false, limit: '20kb' }));
    // `event` is the built-in event; the one saved on the admin page takes precedence.
    const getEvent = createEventSource({ db, fallback: event });
    api.use(publicRoutes({ db, getEvent, mailer, config, logger, now }));
    api.use('/admin', adminRoutes({ db, getEvent, fallbackEvent: event, config, photos, gallery, logger }));
    api.use((req, res) => res.status(404).json({ error: 'Not found' }));
    app.use('/api', api);

    // ---- Static site ----
    // Only the public parts of the repository are served (never server code, data or .git).
    const sendPage = (file, csp) => (req, res) => {
        if (csp) res.set('Content-Security-Policy', csp);
        res.sendFile(path.join(ROOT_DIR, file));
    };
    app.get(['/', '/index.html'], sendPage('index.html', INDEX_CSP));
    app.get('/gallery.html', sendPage('gallery.html', INDEX_CSP));
    app.get('/privacy.html', sendPage('privacy.html', INDEX_CSP));
    app.get('/admin.html', (req, res, next) => {
        res.set('X-Robots-Tag', 'noindex');
        sendPage('admin.html', INDEX_CSP)(req, res, next);
    });
    app.get('/ghana_hungary_event.html', sendPage('ghana_hungary_event.html'));
    app.use(
        '/assets',
        express.static(path.join(ROOT_DIR, 'assets'), {
            maxAge: '7d',
            fallthrough: false,
            setHeaders(res, file) {
                // The photo list changes whenever photos are added; the photo files
                // themselves are named by content hash, so they can be cached for long.
                if (file.endsWith('.json')) res.set('Cache-Control', 'no-cache');
            },
        }),
    );

    app.use((req, res) => res.status(404).type('text').send('Not found'));

    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        const status = err.status || err.statusCode || 500;
        if (status >= 500 && !err.expose) logger.error(err);
        const message = err.expose
            ? err.message
            : status === 400
              ? 'Malformed request body.'
              : status >= 500
                ? 'Internal server error.'
                : err.message;
        if (req.path.startsWith('/api')) return res.status(status).json({ error: message });
        res.status(status).type('text').send(message);
    });

    return app;
}
