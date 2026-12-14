import mysql from 'mysql2/promise';
import { DuplicateError } from './errors.js';

/**
 * MySQL storage, for hosts without a persistent disk (e.g. GoDaddy Node.js
 * Hosting, which provides a managed MySQL database).
 *
 * Migrations are applied in order and recorded in `schema_migrations`. Never
 * edit an existing entry once deployed - append a new one (and mirror it in
 * sqlite.js). MySQL commits DDL implicitly, so each statement is idempotent.
 */
const MIGRATIONS = [
    [
        `CREATE TABLE IF NOT EXISTS messages (
            id          INT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
            created_at  DATETIME(3)   NOT NULL,
            name        VARCHAR(100)  NOT NULL,
            email       VARCHAR(254)  NOT NULL,
            subject     VARCHAR(200)  NOT NULL,
            message     TEXT          NOT NULL,
            lang        VARCHAR(5)    NOT NULL DEFAULT 'en',
            handled     TINYINT(1)    NOT NULL DEFAULT 0
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

        `CREATE TABLE IF NOT EXISTS registrations (
            id          INT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
            created_at  DATETIME(3)   NOT NULL,
            event_id    VARCHAR(100)  NOT NULL,
            name        VARCHAR(100)  NOT NULL,
            email       VARCHAR(254)  NOT NULL,
            phone       VARCHAR(40)   NULL,
            adults      SMALLINT      NOT NULL,
            children    SMALLINT      NOT NULL DEFAULT 0,
            infants     SMALLINT      NOT NULL DEFAULT 0,
            notes       TEXT          NULL,
            lang        VARCHAR(5)    NOT NULL DEFAULT 'en',
            total_fee   INT           NOT NULL,
            currency    CHAR(3)       NOT NULL,
            status      ENUM('pending', 'paid', 'cancelled') NOT NULL DEFAULT 'pending',
            UNIQUE KEY uq_registrations_event_email (event_id, email),
            KEY idx_registrations_event (event_id, status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
    [
        // Events edited from the admin page. `data` is the event as JSON (see server/event.js).
        `CREATE TABLE IF NOT EXISTS events (
            id          VARCHAR(100) NOT NULL PRIMARY KEY,
            data        TEXT         NOT NULL,
            is_current  TINYINT(1)   NOT NULL DEFAULT 0,
            updated_at  DATETIME(3)  NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
    [
        // Photos guests upload for an event. The files live in photo storage (server/photostore.js).
        `CREATE TABLE IF NOT EXISTS guest_photos (
            id          INT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
            created_at  DATETIME(3)   NOT NULL,
            event_id    VARCHAR(100)  NOT NULL,
            path        VARCHAR(200)  NOT NULL,
            thumb_path  VARCHAR(200)  NOT NULL,
            width       INT           NOT NULL,
            height      INT           NOT NULL,
            bytes       INT           NOT NULL,
            status      ENUM('visible', 'hidden') NOT NULL DEFAULT 'visible',
            reports     INT           NOT NULL DEFAULT 0,
            KEY idx_guest_photos_event (event_id, status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
    [
        // The photos of the website's own gallery (managed on the admin page). Files are in photo storage.
        `CREATE TABLE IF NOT EXISTS gallery_albums (
            id          VARCHAR(100)  NOT NULL PRIMARY KEY,
            title_en    VARCHAR(200)  NOT NULL,
            title_hu    VARCHAR(200)  NOT NULL,
            position    INT           NOT NULL DEFAULT 0
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        `CREATE TABLE IF NOT EXISTS gallery_photos (
            id          INT UNSIGNED  NOT NULL AUTO_INCREMENT PRIMARY KEY,
            created_at  DATETIME(3)   NOT NULL,
            slug        VARCHAR(60)   NOT NULL,
            folder      VARCHAR(100)  NOT NULL,
            ext         VARCHAR(5)    NOT NULL,
            album_id    VARCHAR(100)  NOT NULL,
            width       INT           NOT NULL,
            height      INT           NOT NULL,
            color       VARCHAR(9)    NOT NULL,
            caption_en  VARCHAR(300)  NOT NULL DEFAULT '',
            caption_hu  VARCHAR(300)  NOT NULL DEFAULT '',
            featured    SMALLINT      NULL,
            position    INT           NOT NULL,
            bytes       INT           NOT NULL,
            UNIQUE KEY uq_gallery_photos_slug (slug),
            KEY idx_gallery_photos_album (album_id, position)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
];

const ER_DUP_ENTRY = 1062;

const REGISTRATION_COLUMNS = `id, created_at AS createdAt, event_id AS eventId, name, email, phone,
    adults, children, infants, notes, lang, total_fee AS totalFee, currency, status`;

const PHOTO_COLUMNS = `id, created_at AS createdAt, event_id AS eventId, path, thumb_path AS thumbPath,
    width, height, bytes, status, reports`;

const GALLERY_COLUMNS = `id, created_at AS createdAt, slug, folder, ext, album_id AS album, width, height, color,
    caption_en, caption_hu, featured, position, bytes`;

const galleryRow = (row) =>
    row && {
        id: row.id,
        createdAt: toIso(row.createdAt),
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

const MESSAGE_COLUMNS = `id, created_at AS createdAt, name, email, subject, message, lang, handled`;

/** JS Date -> 'YYYY-MM-DD HH:MM:SS.mmm' in UTC (independent of the server's time zone). */
const toSqlDate = (date) => date.toISOString().slice(0, 23).replace('T', ' ');

/** 'YYYY-MM-DD HH:MM:SS.mmm' (UTC) -> ISO 8601, matching what the SQLite store returns. */
const toIso = (value) => (value ? `${String(value).replace(' ', 'T')}Z` : value);

const mapRow = (row) => (row ? { ...row, createdAt: toIso(row.createdAt) } : row);

async function migrate(pool) {
    const conn = await pool.getConnection();
    try {
        // Serialise migrations if several instances start at once.
        await conn.query("SELECT GET_LOCK('hunghanians_migrations', 30)");
        await conn.query(
            `CREATE TABLE IF NOT EXISTS schema_migrations (
                version    INT UNSIGNED NOT NULL PRIMARY KEY,
                applied_at DATETIME(3)  NOT NULL
            ) ENGINE=InnoDB`,
        );
        const [rows] = await conn.query('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations');
        for (let v = Number(rows[0].v); v < MIGRATIONS.length; v++) {
            for (const statement of MIGRATIONS[v]) await conn.query(statement);
            await conn.query('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [
                v + 1,
                toSqlDate(new Date()),
            ]);
        }
    } finally {
        await conn.query("SELECT RELEASE_LOCK('hunghanians_migrations')").catch(() => {});
        conn.release();
    }
}

/** Connects to MySQL, applies migrations and returns the store. */
export async function openMysql({ host, port, user, password, database, ssl }) {
    const pool = mysql.createPool({
        host,
        port,
        user,
        password,
        database,
        ssl,
        charset: 'utf8mb4_unicode_ci',
        dateStrings: true,
        connectionLimit: 5,
        waitForConnections: true,
        enableKeepAlive: true,
    });

    try {
        await migrate(pool);
    } catch (err) {
        await pool.end().catch(() => {});
        throw err;
    }

    const query = async (sql, params) => (await pool.execute(sql, params))[0];

    return {
        client: 'mysql',
        async ping() {
            await pool.query('SELECT 1');
        },
        close: () => pool.end(),

        async createMessage(msg) {
            const result = await query(
                `INSERT INTO messages (created_at, name, email, subject, message, lang)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [toSqlDate(new Date()), msg.name, msg.email, msg.subject, msg.message, msg.lang],
            );
            return result.insertId;
        },
        async listMessages() {
            const rows = await query(`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY id DESC`);
            return rows.map(mapRow);
        },
        async setMessageHandled(id, handled) {
            const result = await query('UPDATE messages SET handled = ? WHERE id = ?', [handled ? 1 : 0, id]);
            return result.affectedRows > 0;
        },

        async createRegistration(reg) {
            let result;
            try {
                result = await query(
                    `INSERT INTO registrations
                        (created_at, event_id, name, email, phone, adults, children, infants, notes, lang, total_fee, currency)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        toSqlDate(new Date()), reg.eventId, reg.name, reg.email, reg.phone, reg.adults,
                        reg.children, reg.infants, reg.notes, reg.lang, reg.totalFee, reg.currency,
                    ],
                );
            } catch (err) {
                if (err.errno === ER_DUP_ENTRY) throw new DuplicateError();
                throw err;
            }
            return this.getRegistration(result.insertId);
        },
        async getRegistration(id) {
            const rows = await query(`SELECT ${REGISTRATION_COLUMNS} FROM registrations WHERE id = ?`, [id]);
            return mapRow(rows[0]);
        },
        async listRegistrations(eventId) {
            const rows = await query(
                `SELECT ${REGISTRATION_COLUMNS} FROM registrations WHERE event_id = ? ORDER BY id`,
                [eventId],
            );
            return rows.map(mapRow);
        },
        async setRegistrationStatus(id, status) {
            const result = await query('UPDATE registrations SET status = ? WHERE id = ?', [status, id]);
            // affectedRows (not changedRows) so setting the same status again still counts as found.
            return result.affectedRows > 0;
        },
        async registrationSummary(eventId) {
            const rows = await query(
                `SELECT status,
                        COUNT(*)                    AS registrations,
                        COALESCE(SUM(adults), 0)    AS adults,
                        COALESCE(SUM(children), 0)  AS children,
                        COALESCE(SUM(infants), 0)   AS infants,
                        COALESCE(SUM(total_fee), 0) AS totalFee
                 FROM registrations WHERE event_id = ? GROUP BY status ORDER BY status`,
                [eventId],
            );
            // SUM() comes back as a DECIMAL string from MySQL.
            return rows.map((r) => ({
                status: r.status,
                registrations: Number(r.registrations),
                adults: Number(r.adults),
                children: Number(r.children),
                infants: Number(r.infants),
                totalFee: Number(r.totalFee),
            }));
        },
        async listEvents() {
            const rows = await query(
                'SELECT id, data, is_current, updated_at FROM events ORDER BY is_current DESC, updated_at DESC',
            );
            return rows.map((r) => ({
                id: r.id,
                current: Number(r.is_current) === 1,
                updatedAt: toIso(r.updated_at),
                data: JSON.parse(r.data),
            }));
        },
        async getEvent(id) {
            const rows = await query('SELECT data FROM events WHERE id = ?', [id]);
            return rows[0] ? JSON.parse(rows[0].data) : null;
        },
        async getCurrentEvent() {
            const rows = await query('SELECT data FROM events WHERE is_current = 1');
            return rows[0] ? JSON.parse(rows[0].data) : null;
        },
        async saveEvent(event, { makeCurrent = false } = {}) {
            await query(
                `INSERT INTO events (id, data, is_current, updated_at) VALUES (?, ?, 0, ?)
                 ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at)`,
                [event.id, JSON.stringify(event), toSqlDate(new Date())],
            );
            // The first event ever saved becomes the current one.
            const [{ n }] = await query('SELECT COUNT(*) AS n FROM events WHERE is_current = 1');
            if (makeCurrent || Number(n) === 0) {
                await query('UPDATE events SET is_current = CASE WHEN id = ? THEN 1 ELSE 0 END', [event.id]);
            }
        },
        async setCurrentEvent(id) {
            if (!(await this.getEvent(id))) return false;
            await query('UPDATE events SET is_current = CASE WHEN id = ? THEN 1 ELSE 0 END', [id]);
            return true;
        },

        async createGuestPhoto(p) {
            const result = await query(
                `INSERT INTO guest_photos (created_at, event_id, path, thumb_path, width, height, bytes)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [toSqlDate(new Date()), p.eventId, p.path, p.thumbPath, p.width, p.height, p.bytes],
            );
            return this.getGuestPhoto(result.insertId);
        },
        async getGuestPhoto(id) {
            const rows = await query(`SELECT ${PHOTO_COLUMNS} FROM guest_photos WHERE id = ?`, [id]);
            return rows[0] ? mapRow(rows[0]) : null;
        },
        async listGuestPhotos({ eventId = null, status = null, limit = 500 } = {}) {
            const rows = await query(
                `SELECT ${PHOTO_COLUMNS} FROM guest_photos
                 WHERE (? IS NULL OR event_id = ?) AND (? IS NULL OR status = ?)
                 ORDER BY id DESC LIMIT ${Number(limit)}`,
                [eventId, eventId, status, status],
            );
            return rows.map(mapRow);
        },
        /** One report hides the photo until the organizer looks at it. */
        async reportGuestPhoto(id) {
            const result = await query("UPDATE guest_photos SET reports = reports + 1, status = 'hidden' WHERE id = ?", [id]);
            return result.affectedRows > 0;
        },
        async setGuestPhotoStatus(id, status) {
            const result = await query(
                "UPDATE guest_photos SET status = ?, reports = CASE WHEN ? = 'visible' THEN 0 ELSE reports END WHERE id = ?",
                [status, status, id],
            );
            return result.affectedRows > 0;
        },
        async deleteGuestPhoto(id) {
            const photo = await this.getGuestPhoto(id);
            if (!photo) return null;
            await query('DELETE FROM guest_photos WHERE id = ?', [id]);
            return photo;
        },
        async listGalleryAlbums() {
            const rows = await query('SELECT id, title_en, title_hu, position FROM gallery_albums ORDER BY position, id');
            return rows.map((a) => ({ id: a.id, title: { en: a.title_en, hu: a.title_hu }, position: a.position }));
        },
        async saveGalleryAlbum({ id, title }) {
            const [{ p }] = await query('SELECT COALESCE(MAX(position), 0) AS p FROM gallery_albums');
            await query(
                `INSERT INTO gallery_albums (id, title_en, title_hu, position) VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE title_en = VALUES(title_en), title_hu = VALUES(title_hu)`,
                [id, title.en, title.hu, Number(p) + 1],
            );
        },
        /** Returns 'ok', 'missing' or 'not_empty' (an album with photos cannot be deleted). */
        async deleteGalleryAlbum(id) {
            const found = await query('SELECT 1 FROM gallery_albums WHERE id = ?', [id]);
            if (!found.length) return 'missing';
            const [{ n }] = await query('SELECT COUNT(*) AS n FROM gallery_photos WHERE album_id = ?', [id]);
            if (Number(n) > 0) return 'not_empty';
            await query('DELETE FROM gallery_albums WHERE id = ?', [id]);
            return 'ok';
        },
        async listGalleryPhotos() {
            const rows = await query(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos ORDER BY position, id DESC`);
            return rows.map(galleryRow);
        },
        async getGalleryPhoto(id) {
            const rows = await query(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos WHERE id = ?`, [id]);
            return galleryRow(rows[0]) ?? null;
        },
        async getGalleryPhotoBySlug(slug) {
            const rows = await query(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos WHERE slug = ?`, [slug]);
            return galleryRow(rows[0]) ?? null;
        },
        async createGalleryPhoto(p) {
            let position = p.position;
            if (position == null) {
                const [{ m }] = await query('SELECT COALESCE(MIN(position), 1) AS m FROM gallery_photos');
                position = Number(m) - 1;
            }
            const result = await query(
                `INSERT INTO gallery_photos
                    (created_at, slug, folder, ext, album_id, width, height, color, caption_en, caption_hu, featured, position, bytes)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [toSqlDate(new Date()), p.slug, p.folder, p.ext, p.album, p.width, p.height, p.color, p.caption?.en ?? '',
                    p.caption?.hu ?? '', p.featured ?? null, position, p.bytes],
            );
            if (p.featured) await query('UPDATE gallery_photos SET featured = NULL WHERE featured = ? AND id != ?', [p.featured, result.insertId]);
            return this.getGalleryPhoto(result.insertId);
        },
        async updateGalleryPhoto(id, patch) {
            const current = await this.getGalleryPhoto(id);
            if (!current) return null;
            const featured = 'featured' in patch ? patch.featured : current.featured;
            await query(
                'UPDATE gallery_photos SET album_id = ?, caption_en = ?, caption_hu = ?, featured = ? WHERE id = ?',
                [patch.album ?? current.album, patch.caption?.en ?? current.caption.en, patch.caption?.hu ?? current.caption.hu, featured, id],
            );
            if (featured) await query('UPDATE gallery_photos SET featured = NULL WHERE featured = ? AND id != ?', [featured, id]);
            return this.getGalleryPhoto(id);
        },
        async deleteGalleryPhoto(id) {
            const row = await this.getGalleryPhoto(id);
            if (!row) return null;
            await query('DELETE FROM gallery_photos WHERE id = ?', [id]);
            return row;
        },
        async galleryStats() {
            const rows = await query('SELECT COUNT(*) AS photos, COALESCE(SUM(bytes), 0) AS bytes FROM gallery_photos');
            return { photos: Number(rows[0].photos), bytes: Number(rows[0].bytes) };
        },

        async guestPhotoStats() {
            const rows = await query('SELECT COUNT(*) AS photos, COALESCE(SUM(bytes), 0) AS bytes FROM guest_photos');
            return { photos: Number(rows[0].photos), bytes: Number(rows[0].bytes) };
        },

        async headcount(eventId) {
            const rows = await query(
                `SELECT COALESCE(SUM(adults + children + infants), 0) AS people
                 FROM registrations WHERE event_id = ? AND status != 'cancelled'`,
                [eventId],
            );
            return Number(rows[0].people);
        },
    };
}
