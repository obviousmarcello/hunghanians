import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DuplicateError } from './errors.js';

/**
 * SQLite storage (Node's built-in node:sqlite). Used for local development and
 * tests, or on any host with a persistent disk.
 *
 * Schema migrations are applied in order. Never edit an existing entry once it
 * has been deployed - append a new one instead (and mirror it in mysql.js).
 */
const MIGRATIONS = [
    `CREATE TABLE messages (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        name        TEXT    NOT NULL,
        email       TEXT    NOT NULL,
        subject     TEXT    NOT NULL,
        message     TEXT    NOT NULL,
        lang        TEXT    NOT NULL DEFAULT 'en',
        handled     INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE registrations (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        event_id    TEXT    NOT NULL,
        name        TEXT    NOT NULL,
        email       TEXT    NOT NULL,
        phone       TEXT,
        adults      INTEGER NOT NULL,
        children    INTEGER NOT NULL DEFAULT 0,
        infants     INTEGER NOT NULL DEFAULT 0,
        notes       TEXT,
        lang        TEXT    NOT NULL DEFAULT 'en',
        total_fee   INTEGER NOT NULL,
        currency    TEXT    NOT NULL,
        status      TEXT    NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'paid', 'cancelled')),
        UNIQUE (event_id, email)
    );

    CREATE INDEX idx_registrations_event ON registrations (event_id, status);`,

    // Events edited from the admin page. `data` is the event as JSON (see server/event.js).
    `CREATE TABLE events (
        id          TEXT    PRIMARY KEY,
        data        TEXT    NOT NULL,
        is_current  INTEGER NOT NULL DEFAULT 0,
        updated_at  TEXT    NOT NULL
    );`,

    // Photos guests upload for an event. The files live in photo storage (server/photostore.js).
    `CREATE TABLE guest_photos (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        event_id    TEXT    NOT NULL,
        path        TEXT    NOT NULL,
        thumb_path  TEXT    NOT NULL,
        width       INTEGER NOT NULL,
        height      INTEGER NOT NULL,
        bytes       INTEGER NOT NULL,
        status      TEXT    NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
        reports     INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX idx_guest_photos_event ON guest_photos (event_id, status);`,

    // The photos of the website's own gallery (managed on the admin page). Files are in photo storage.
    `CREATE TABLE gallery_albums (
        id          TEXT    PRIMARY KEY,
        title_en    TEXT    NOT NULL,
        title_hu    TEXT    NOT NULL,
        position    INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE gallery_photos (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        slug        TEXT    NOT NULL UNIQUE,
        folder      TEXT    NOT NULL,
        ext         TEXT    NOT NULL,
        album_id    TEXT    NOT NULL,
        width       INTEGER NOT NULL,
        height      INTEGER NOT NULL,
        color       TEXT    NOT NULL,
        caption_en  TEXT    NOT NULL DEFAULT '',
        caption_hu  TEXT    NOT NULL DEFAULT '',
        featured    INTEGER NULL,
        position    INTEGER NOT NULL,
        bytes       INTEGER NOT NULL
    );

    CREATE INDEX idx_gallery_photos_album ON gallery_photos (album_id, position);`,
];

function migrate(db) {
    const { user_version: current } = db.prepare('PRAGMA user_version').get();
    for (let v = current; v < MIGRATIONS.length; v++) {
        db.exec('BEGIN');
        try {
            db.exec(MIGRATIONS[v]);
            db.exec(`PRAGMA user_version = ${v + 1}`);
            db.exec('COMMIT');
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
    }
}

const REGISTRATION_COLUMNS = `id, created_at AS createdAt, event_id AS eventId, name, email, phone,
    adults, children, infants, notes, lang, total_fee AS totalFee, currency, status`;

const MESSAGE_COLUMNS = `id, created_at AS createdAt, name, email, subject, message, lang, handled`;

const PHOTO_COLUMNS = `id, created_at AS createdAt, event_id AS eventId, path, thumb_path AS thumbPath,
    width, height, bytes, status, reports`;

const GALLERY_COLUMNS = `id, created_at AS createdAt, slug, folder, ext, album_id AS album, width, height, color,
    caption_en, caption_hu, featured, position, bytes`;

const galleryRow = (row) =>
    row && {
        id: row.id,
        createdAt: row.createdAt,
        slug: row.slug,
        folder: row.folder,
        ext: row.ext,
        album: row.album,
        width: row.width,
        height: row.height,
        color: row.color,
        caption: { en: row.caption_en, hu: row.caption_hu },
        featured: row.featured ?? null,
        position: row.position,
        bytes: row.bytes,
    };

const eventRow = (row) => ({
    id: row.id,
    current: row.is_current === 1,
    updatedAt: row.updated_at,
    data: JSON.parse(row.data),
});

/** Opens (and migrates) the SQLite database. Pass ':memory:' for tests. */
export function openSqlite(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });

    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    migrate(db);

    const stmts = {
        insertMessage: db.prepare(
            `INSERT INTO messages (name, email, subject, message, lang)
             VALUES (:name, :email, :subject, :message, :lang)`,
        ),
        listMessages: db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY id DESC`),
        markMessageHandled: db.prepare('UPDATE messages SET handled = :handled WHERE id = :id'),

        insertRegistration: db.prepare(
            `INSERT INTO registrations
                (event_id, name, email, phone, adults, children, infants, notes, lang, total_fee, currency)
             VALUES
                (:eventId, :name, :email, :phone, :adults, :children, :infants, :notes, :lang, :totalFee, :currency)`,
        ),
        getRegistration: db.prepare(`SELECT ${REGISTRATION_COLUMNS} FROM registrations WHERE id = ?`),
        listRegistrations: db.prepare(
            `SELECT ${REGISTRATION_COLUMNS} FROM registrations WHERE event_id = ? ORDER BY id`,
        ),
        setRegistrationStatus: db.prepare('UPDATE registrations SET status = :status WHERE id = :id'),
        summary: db.prepare(
            `SELECT status,
                    COUNT(*)                    AS registrations,
                    COALESCE(SUM(adults), 0)    AS adults,
                    COALESCE(SUM(children), 0)  AS children,
                    COALESCE(SUM(infants), 0)   AS infants,
                    COALESCE(SUM(total_fee), 0) AS totalFee
             FROM registrations WHERE event_id = ? GROUP BY status ORDER BY status`,
        ),
        headcount: db.prepare(
            `SELECT COALESCE(SUM(adults + children + infants), 0) AS people
             FROM registrations WHERE event_id = ? AND status != 'cancelled'`,
        ),

        listEvents: db.prepare('SELECT id, data, is_current, updated_at FROM events ORDER BY is_current DESC, updated_at DESC'),
        getEvent: db.prepare('SELECT data FROM events WHERE id = ?'),
        currentEvent: db.prepare('SELECT data FROM events WHERE is_current = 1'),
        upsertEvent: db.prepare(
            `INSERT INTO events (id, data, is_current, updated_at) VALUES (:id, :data, 0, :updatedAt)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        ),
        makeCurrent: db.prepare('UPDATE events SET is_current = CASE WHEN id = ? THEN 1 ELSE 0 END'),
        countCurrent: db.prepare('SELECT COUNT(*) AS n FROM events WHERE is_current = 1'),

        insertPhoto: db.prepare(
            `INSERT INTO guest_photos (event_id, path, thumb_path, width, height, bytes)
             VALUES (:eventId, :path, :thumbPath, :width, :height, :bytes)`,
        ),
        getPhoto: db.prepare(`SELECT ${PHOTO_COLUMNS} FROM guest_photos WHERE id = ?`),
        listPhotos: db.prepare(
            `SELECT ${PHOTO_COLUMNS} FROM guest_photos
             WHERE (:eventId IS NULL OR event_id = :eventId) AND (:status IS NULL OR status = :status)
             ORDER BY id DESC LIMIT :limit`,
        ),
        reportPhoto: db.prepare(`UPDATE guest_photos SET reports = reports + 1, status = 'hidden' WHERE id = ?`),
        setPhotoStatus: db.prepare(
            `UPDATE guest_photos SET status = :status, reports = CASE WHEN :status = 'visible' THEN 0 ELSE reports END WHERE id = :id`,
        ),
        deletePhoto: db.prepare('DELETE FROM guest_photos WHERE id = ?'),
        photoStats: db.prepare('SELECT COUNT(*) AS photos, COALESCE(SUM(bytes), 0) AS bytes FROM guest_photos'),

        listAlbums: db.prepare('SELECT id, title_en, title_hu, position FROM gallery_albums ORDER BY position, id'),
        upsertAlbum: db.prepare(
            `INSERT INTO gallery_albums (id, title_en, title_hu, position) VALUES (:id, :en, :hu, :position)
             ON CONFLICT (id) DO UPDATE SET title_en = excluded.title_en, title_hu = excluded.title_hu`,
        ),
        albumPhotoCount: db.prepare('SELECT COUNT(*) AS n FROM gallery_photos WHERE album_id = ?'),
        albumExists: db.prepare('SELECT 1 AS ok FROM gallery_albums WHERE id = ?'),
        deleteAlbum: db.prepare('DELETE FROM gallery_albums WHERE id = ?'),
        maxAlbumPosition: db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM gallery_albums'),
        listGallery: db.prepare(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos ORDER BY position, id DESC`),
        getGallery: db.prepare(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos WHERE id = ?`),
        getGalleryBySlug: db.prepare(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos WHERE slug = ?`),
        minGalleryPosition: db.prepare('SELECT COALESCE(MIN(position), 1) AS p FROM gallery_photos'),
        insertGallery: db.prepare(
            `INSERT INTO gallery_photos
                (slug, folder, ext, album_id, width, height, color, caption_en, caption_hu, featured, position, bytes)
             VALUES (:slug, :folder, :ext, :album, :width, :height, :color, :captionEn, :captionHu, :featured, :position, :bytes)`,
        ),
        updateGallery: db.prepare(
            `UPDATE gallery_photos SET album_id = :album, caption_en = :captionEn, caption_hu = :captionHu, featured = :featured WHERE id = :id`,
        ),
        clearFeatured: db.prepare('UPDATE gallery_photos SET featured = NULL WHERE featured = :featured AND id != :id'),
        deleteGallery: db.prepare('DELETE FROM gallery_photos WHERE id = ?'),
        galleryStats: db.prepare('SELECT COUNT(*) AS photos, COALESCE(SUM(bytes), 0) AS bytes FROM gallery_photos'),
    };

    // Same async interface as the MySQL store, so routes don't care which one is used.
    return {
        client: 'sqlite',
        async ping() {
            db.prepare('SELECT 1').get();
        },
        async close() {
            db.close();
        },

        async createMessage(msg) {
            const { lastInsertRowid } = stmts.insertMessage.run(msg);
            return Number(lastInsertRowid);
        },
        async listMessages() {
            return stmts.listMessages.all();
        },
        async setMessageHandled(id, handled) {
            return stmts.markMessageHandled.run({ id, handled: handled ? 1 : 0 }).changes > 0;
        },

        async createRegistration(reg) {
            try {
                const { lastInsertRowid } = stmts.insertRegistration.run(reg);
                return stmts.getRegistration.get(Number(lastInsertRowid));
            } catch (err) {
                if (/UNIQUE constraint failed/.test(err.message)) throw new DuplicateError();
                throw err;
            }
        },
        async getRegistration(id) {
            return stmts.getRegistration.get(id);
        },
        async listRegistrations(eventId) {
            return stmts.listRegistrations.all(eventId);
        },
        async setRegistrationStatus(id, status) {
            return stmts.setRegistrationStatus.run({ id, status }).changes > 0;
        },
        async registrationSummary(eventId) {
            return stmts.summary.all(eventId);
        },
        async headcount(eventId) {
            return stmts.headcount.get(eventId).people;
        },

        async listEvents() {
            return stmts.listEvents.all().map(eventRow);
        },
        async getEvent(id) {
            const row = stmts.getEvent.get(id);
            return row ? JSON.parse(row.data) : null;
        },
        async getCurrentEvent() {
            const row = stmts.currentEvent.get();
            return row ? JSON.parse(row.data) : null;
        },
        async saveEvent(event, { makeCurrent = false } = {}) {
            stmts.upsertEvent.run({ id: event.id, data: JSON.stringify(event), updatedAt: new Date().toISOString() });
            // The first event ever saved becomes the current one.
            if (makeCurrent || stmts.countCurrent.get().n === 0) stmts.makeCurrent.run(event.id);
        },
        async setCurrentEvent(id) {
            if (!stmts.getEvent.get(id)) return false;
            stmts.makeCurrent.run(id);
            return true;
        },

        async createGuestPhoto(photo) {
            const { lastInsertRowid } = stmts.insertPhoto.run(photo);
            return stmts.getPhoto.get(Number(lastInsertRowid));
        },
        async getGuestPhoto(id) {
            return stmts.getPhoto.get(id) ?? null;
        },
        async listGuestPhotos({ eventId = null, status = null, limit = 500 } = {}) {
            return stmts.listPhotos.all({ eventId, status, limit });
        },
        /** One report hides the photo until the organizer looks at it. */
        async reportGuestPhoto(id) {
            return stmts.reportPhoto.run(id).changes > 0;
        },
        async setGuestPhotoStatus(id, status) {
            return stmts.setPhotoStatus.run({ id, status }).changes > 0;
        },
        async deleteGuestPhoto(id) {
            const photo = stmts.getPhoto.get(id);
            if (!photo) return null;
            stmts.deletePhoto.run(id);
            return photo;
        },
        async listGalleryAlbums() {
            return stmts.listAlbums.all().map((a) => ({ id: a.id, title: { en: a.title_en, hu: a.title_hu }, position: a.position }));
        },
        async saveGalleryAlbum({ id, title }) {
            stmts.upsertAlbum.run({ id, en: title.en, hu: title.hu, position: stmts.maxAlbumPosition.get().p + 1 });
        },
        /** Returns 'ok', 'missing' or 'not_empty' (an album with photos cannot be deleted). */
        async deleteGalleryAlbum(id) {
            if (!stmts.albumExists.get(id)) return 'missing';
            if (stmts.albumPhotoCount.get(id).n > 0) return 'not_empty';
            stmts.deleteAlbum.run(id);
            return 'ok';
        },
        async listGalleryPhotos() {
            return stmts.listGallery.all().map(galleryRow);
        },
        async getGalleryPhoto(id) {
            return galleryRow(stmts.getGallery.get(id)) ?? null;
        },
        async getGalleryPhotoBySlug(slug) {
            return galleryRow(stmts.getGalleryBySlug.get(slug)) ?? null;
        },
        async createGalleryPhoto(p) {
            const position = p.position ?? stmts.minGalleryPosition.get().p - 1;
            const { lastInsertRowid } = stmts.insertGallery.run({
                slug: p.slug, folder: p.folder, ext: p.ext, album: p.album, width: p.width, height: p.height, color: p.color,
                captionEn: p.caption?.en ?? '', captionHu: p.caption?.hu ?? '', featured: p.featured ?? null, position, bytes: p.bytes,
            });
            if (p.featured) stmts.clearFeatured.run({ featured: p.featured, id: Number(lastInsertRowid) });
            return galleryRow(stmts.getGallery.get(Number(lastInsertRowid)));
        },
        async updateGalleryPhoto(id, patch) {
            const current = stmts.getGallery.get(id);
            if (!current) return null;
            const next = {
                id,
                album: patch.album ?? current.album,
                captionEn: patch.caption?.en ?? current.caption_en,
                captionHu: patch.caption?.hu ?? current.caption_hu,
                featured: 'featured' in patch ? patch.featured : current.featured,
            };
            stmts.updateGallery.run(next);
            if (next.featured) stmts.clearFeatured.run({ featured: next.featured, id });
            return galleryRow(stmts.getGallery.get(id));
        },
        async deleteGalleryPhoto(id) {
            const row = galleryRow(stmts.getGallery.get(id));
            if (!row) return null;
            stmts.deleteGallery.run(id);
            return row;
        },
        async galleryStats() {
            const { photos, bytes } = stmts.galleryStats.get();
            return { photos: Number(photos), bytes: Number(bytes) };
        },

        async guestPhotoStats() {
            const { photos, bytes } = stmts.photoStats.get();
            return { photos: Number(photos), bytes: Number(bytes) };
        },
    };
}
