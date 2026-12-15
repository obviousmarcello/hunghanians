import pg from 'pg';
import { DuplicateError } from './errors.js';

/**
 * PostgreSQL storage (used with Supabase). Works with a direct connection or with
 * a connection pooler; no named prepared statements are used, so Supabase's
 * transaction-mode pooler is fine.
 *
 * Migrations are applied in order and recorded in `schema_migrations`. Never edit
 * an existing entry once deployed - append a new one (and mirror it in mysql.js and
 * sqlite.js). Row level security is switched on for every table: the app connects
 * as a role that has an explicit policy (see supabase/setup.sql), and Supabase's
 * public API keys (anon, authenticated) get no access at all.
 */
const MIGRATIONS = [
    [
        `CREATE TABLE IF NOT EXISTS messages (
            id          SERIAL        PRIMARY KEY,
            created_at  TIMESTAMPTZ   NOT NULL,
            name        VARCHAR(100)  NOT NULL,
            email       VARCHAR(254)  NOT NULL,
            subject     VARCHAR(200)  NOT NULL,
            message     TEXT          NOT NULL,
            lang        VARCHAR(5)    NOT NULL DEFAULT 'en',
            handled     SMALLINT      NOT NULL DEFAULT 0
        )`,

        `CREATE TABLE IF NOT EXISTS registrations (
            id          SERIAL        PRIMARY KEY,
            created_at  TIMESTAMPTZ   NOT NULL,
            event_id    VARCHAR(100)  NOT NULL,
            name        VARCHAR(100)  NOT NULL,
            email       VARCHAR(254)  NOT NULL,
            phone       VARCHAR(40)   NULL,
            adults      SMALLINT      NOT NULL,
            children    SMALLINT      NOT NULL DEFAULT 0,
            infants     SMALLINT      NOT NULL DEFAULT 0,
            notes       TEXT          NULL,
            lang        VARCHAR(5)    NOT NULL DEFAULT 'en',
            total_fee   INTEGER       NOT NULL,
            currency    CHAR(3)       NOT NULL,
            status      VARCHAR(10)   NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'paid', 'cancelled')),
            CONSTRAINT uq_registrations_event_email UNIQUE (event_id, email)
        )`,
        'CREATE INDEX IF NOT EXISTS idx_registrations_event ON registrations (event_id, status)',

        'ALTER TABLE messages ENABLE ROW LEVEL SECURITY',
        'ALTER TABLE registrations ENABLE ROW LEVEL SECURITY',
    ],
    [
        // Events edited from the admin page. `data` is the event as JSON (see server/event.js).
        `CREATE TABLE IF NOT EXISTS events (
            id          VARCHAR(100)  PRIMARY KEY,
            data        TEXT          NOT NULL,
            is_current  SMALLINT      NOT NULL DEFAULT 0,
            updated_at  TIMESTAMPTZ   NOT NULL
        )`,
        'ALTER TABLE events ENABLE ROW LEVEL SECURITY',
    ],
    [
        // Photos guests upload for an event. The files live in photo storage (server/photostore.js).
        `CREATE TABLE IF NOT EXISTS guest_photos (
            id          SERIAL        PRIMARY KEY,
            created_at  TIMESTAMPTZ   NOT NULL,
            event_id    VARCHAR(100)  NOT NULL,
            path        VARCHAR(200)  NOT NULL,
            thumb_path  VARCHAR(200)  NOT NULL,
            width       INTEGER       NOT NULL,
            height      INTEGER       NOT NULL,
            bytes       INTEGER       NOT NULL,
            status      VARCHAR(10)   NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
            reports     INTEGER       NOT NULL DEFAULT 0
        )`,
        'CREATE INDEX IF NOT EXISTS idx_guest_photos_event ON guest_photos (event_id, status)',
        'ALTER TABLE guest_photos ENABLE ROW LEVEL SECURITY',
    ],
    [
        // The photos of the website's own gallery (managed on the admin page). Files are in photo storage.
        `CREATE TABLE IF NOT EXISTS gallery_albums (
            id          VARCHAR(100)  PRIMARY KEY,
            title_en    VARCHAR(200)  NOT NULL,
            title_hu    VARCHAR(200)  NOT NULL,
            position    INTEGER       NOT NULL DEFAULT 0
        )`,
        `CREATE TABLE IF NOT EXISTS gallery_photos (
            id          SERIAL        PRIMARY KEY,
            created_at  TIMESTAMPTZ   NOT NULL,
            slug        VARCHAR(60)   NOT NULL UNIQUE,
            folder      VARCHAR(100)  NOT NULL,
            ext         VARCHAR(5)    NOT NULL,
            album_id    VARCHAR(100)  NOT NULL,
            width       INTEGER       NOT NULL,
            height      INTEGER       NOT NULL,
            color       VARCHAR(9)    NOT NULL,
            caption_en  VARCHAR(300)  NOT NULL DEFAULT '',
            caption_hu  VARCHAR(300)  NOT NULL DEFAULT '',
            featured    SMALLINT      NULL,
            position    INTEGER       NOT NULL,
            bytes       INTEGER       NOT NULL
        )`,
        'CREATE INDEX IF NOT EXISTS idx_gallery_photos_album ON gallery_photos (album_id, position)',
        'ALTER TABLE gallery_albums ENABLE ROW LEVEL SECURITY',
        'ALTER TABLE gallery_photos ENABLE ROW LEVEL SECURITY',
    ],
];

const UNIQUE_VIOLATION = '23505';

/** Timestamps are returned as ISO 8601 strings in UTC, like the other stores. */
const ISO = (column) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const REGISTRATION_COLUMNS = `id, ${ISO('created_at')} AS "createdAt", event_id AS "eventId", name, email, phone,
    adults, children, infants, notes, lang, total_fee AS "totalFee", currency, status`;

const PHOTO_COLUMNS = `id, ${ISO('created_at')} AS "createdAt", event_id AS "eventId", path, thumb_path AS "thumbPath",
    width, height, bytes, status, reports`;

const GALLERY_COLUMNS = `id, ${ISO('created_at')} AS "createdAt", slug, folder, ext, album_id AS album, width, height, color,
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

const MESSAGE_COLUMNS = `id, ${ISO('created_at')} AS "createdAt", name, email, subject, message, lang, handled`;

async function migrate(pool) {
    const client = await pool.connect();
    try {
        const applied = async () => {
            const { rows } = await client.query('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations');
            return Number(rows[0].v);
        };
        // The usual case: nothing to do. No lock and no writes, so an app role without CREATE rights can start,
        // and starting many instances at once never waits on each other.
        const { rows: found } = await client.query("SELECT to_regclass('schema_migrations') AS t");
        if (found[0].t && (await applied()) >= MIGRATIONS.length) return;

        await client.query('BEGIN');
        try {
            // A transaction-level lock: it is released by COMMIT/ROLLBACK, so it also works behind a transaction
            // pooler (Supabase's). A session-level lock would stay behind on a pooled connection and block every
            // later start-up.
            await client.query("SELECT pg_advisory_xact_lock(hashtext('hunghanians_migrations'))");
            const { rows: again } = await client.query("SELECT to_regclass('schema_migrations') AS t");
            if (!again[0].t) {
                await client.query(
                    `CREATE TABLE schema_migrations (
                        version    INTEGER      NOT NULL PRIMARY KEY,
                        applied_at TIMESTAMPTZ  NOT NULL
                    )`,
                );
            }
            for (let v = await applied(); v < MIGRATIONS.length; v++) {
                for (const statement of MIGRATIONS[v]) await client.query(statement);
                await client.query('INSERT INTO schema_migrations (version, applied_at) VALUES ($1, now())', [v + 1]);
            }
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        }
    } finally {
        client.release();
    }
}

/** Connects to PostgreSQL, applies migrations and returns the store. */
export async function openPostgres({ host, port, user, password, database, ssl }) {
    const pool = new pg.Pool({
        host,
        port,
        user,
        password,
        database,
        ssl,
        max: 5,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 10_000,
    });
    // An idle connection that the server drops must not crash the process.
    pool.on('error', (err) => console.warn('Idle database connection error:', err.message));

    try {
        await migrate(pool);
    } catch (err) {
        await pool.end().catch(() => {});
        throw err;
    }

    const query = async (sql, params) => pool.query(sql, params);

    return {
        client: 'postgres',
        async ping() {
            await pool.query('SELECT 1');
        },
        close: () => pool.end(),

        async createMessage(msg) {
            const { rows } = await query(
                `INSERT INTO messages (created_at, name, email, subject, message, lang)
                 VALUES (now(), $1, $2, $3, $4, $5) RETURNING id`,
                [msg.name, msg.email, msg.subject, msg.message, msg.lang],
            );
            return rows[0].id;
        },
        async listMessages() {
            const { rows } = await query(`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY id DESC`);
            return rows;
        },
        async setMessageHandled(id, handled) {
            const result = await query('UPDATE messages SET handled = $1 WHERE id = $2', [handled ? 1 : 0, id]);
            return result.rowCount > 0;
        },

        async createRegistration(reg) {
            let id;
            try {
                const { rows } = await query(
                    `INSERT INTO registrations
                        (created_at, event_id, name, email, phone, adults, children, infants, notes, lang, total_fee, currency)
                     VALUES (now(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
                    [
                        reg.eventId, reg.name, reg.email, reg.phone, reg.adults, reg.children,
                        reg.infants, reg.notes, reg.lang, reg.totalFee, reg.currency,
                    ],
                );
                id = rows[0].id;
            } catch (err) {
                if (err.code === UNIQUE_VIOLATION) throw new DuplicateError();
                throw err;
            }
            return this.getRegistration(id);
        },
        async getRegistration(id) {
            const { rows } = await query(`SELECT ${REGISTRATION_COLUMNS} FROM registrations WHERE id = $1`, [id]);
            return rows[0];
        },
        async listRegistrations(eventId) {
            const { rows } = await query(
                `SELECT ${REGISTRATION_COLUMNS} FROM registrations WHERE event_id = $1 ORDER BY id`,
                [eventId],
            );
            return rows;
        },
        async setRegistrationStatus(id, status) {
            const result = await query('UPDATE registrations SET status = $1 WHERE id = $2', [status, id]);
            return result.rowCount > 0;
        },
        async registrationSummary(eventId) {
            const { rows } = await query(
                `SELECT status,
                        COUNT(*)                    AS registrations,
                        COALESCE(SUM(adults), 0)    AS adults,
                        COALESCE(SUM(children), 0)  AS children,
                        COALESCE(SUM(infants), 0)   AS infants,
                        COALESCE(SUM(total_fee), 0) AS "totalFee"
                 FROM registrations WHERE event_id = $1 GROUP BY status ORDER BY status`,
                [eventId],
            );
            // COUNT and SUM come back as bigint strings.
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
            const { rows } = await query(
                `SELECT id, data, is_current, ${ISO('updated_at')} AS "updatedAt"
                 FROM events ORDER BY is_current DESC, updated_at DESC`,
            );
            return rows.map((r) => ({
                id: r.id,
                current: r.is_current === 1,
                updatedAt: r.updatedAt,
                data: JSON.parse(r.data),
            }));
        },
        async getEvent(id) {
            const { rows } = await query('SELECT data FROM events WHERE id = $1', [id]);
            return rows[0] ? JSON.parse(rows[0].data) : null;
        },
        async getCurrentEvent() {
            const { rows } = await query('SELECT data FROM events WHERE is_current = 1');
            return rows[0] ? JSON.parse(rows[0].data) : null;
        },
        async saveEvent(event, { makeCurrent = false } = {}) {
            await query(
                `INSERT INTO events (id, data, is_current, updated_at) VALUES ($1, $2, 0, now())
                 ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
                [event.id, JSON.stringify(event)],
            );
            // The first event ever saved becomes the current one.
            const { rows } = await query('SELECT COUNT(*) AS n FROM events WHERE is_current = 1');
            if (makeCurrent || Number(rows[0].n) === 0) {
                await query('UPDATE events SET is_current = CASE WHEN id = $1 THEN 1 ELSE 0 END', [event.id]);
            }
        },
        async setCurrentEvent(id) {
            if (!(await this.getEvent(id))) return false;
            await query('UPDATE events SET is_current = CASE WHEN id = $1 THEN 1 ELSE 0 END', [id]);
            return true;
        },

        async createGuestPhoto(p) {
            const { rows } = await query(
                `INSERT INTO guest_photos (created_at, event_id, path, thumb_path, width, height, bytes)
                 VALUES (now(), $1, $2, $3, $4, $5, $6) RETURNING ${PHOTO_COLUMNS}`,
                [p.eventId, p.path, p.thumbPath, p.width, p.height, p.bytes],
            );
            return rows[0];
        },
        async getGuestPhoto(id) {
            const { rows } = await query(`SELECT ${PHOTO_COLUMNS} FROM guest_photos WHERE id = $1`, [id]);
            return rows[0] ?? null;
        },
        async listGuestPhotos({ eventId = null, status = null, limit = 500 } = {}) {
            const { rows } = await query(
                `SELECT ${PHOTO_COLUMNS} FROM guest_photos
                 WHERE ($1::text IS NULL OR event_id = $1::text) AND ($2::text IS NULL OR status = $2::text)
                 ORDER BY id DESC LIMIT $3`,
                [eventId, status, limit],
            );
            return rows;
        },
        /** One report hides the photo until the organizer looks at it. */
        async reportGuestPhoto(id) {
            const result = await query(
                "UPDATE guest_photos SET reports = reports + 1, status = 'hidden' WHERE id = $1",
                [id],
            );
            return result.rowCount > 0;
        },
        async setGuestPhotoStatus(id, status) {
            const result = await query(
                `UPDATE guest_photos SET status = $2::varchar,
                    reports = CASE WHEN $2::varchar = 'visible' THEN 0 ELSE reports END WHERE id = $1`,
                [id, status],
            );
            return result.rowCount > 0;
        },
        async deleteGuestPhoto(id) {
            const { rows } = await query(`DELETE FROM guest_photos WHERE id = $1 RETURNING ${PHOTO_COLUMNS}`, [id]);
            return rows[0] ?? null;
        },
        async listGalleryAlbums() {
            const { rows } = await query('SELECT id, title_en, title_hu, position FROM gallery_albums ORDER BY position, id');
            return rows.map((a) => ({ id: a.id, title: { en: a.title_en, hu: a.title_hu }, position: a.position }));
        },
        async saveGalleryAlbum({ id, title }) {
            await query(
                `INSERT INTO gallery_albums (id, title_en, title_hu, position)
                 VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position), 0) + 1 FROM gallery_albums))
                 ON CONFLICT (id) DO UPDATE SET title_en = EXCLUDED.title_en, title_hu = EXCLUDED.title_hu`,
                [id, title.en, title.hu],
            );
        },
        /** Returns 'ok', 'missing' or 'not_empty' (an album with photos cannot be deleted). */
        async deleteGalleryAlbum(id) {
            const found = await query('SELECT 1 FROM gallery_albums WHERE id = $1', [id]);
            if (!found.rows.length) return 'missing';
            const { rows } = await query('SELECT COUNT(*) AS n FROM gallery_photos WHERE album_id = $1', [id]);
            if (Number(rows[0].n) > 0) return 'not_empty';
            await query('DELETE FROM gallery_albums WHERE id = $1', [id]);
            return 'ok';
        },
        async listGalleryPhotos() {
            const { rows } = await query(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos ORDER BY position, id DESC`);
            return rows.map(galleryRow);
        },
        async getGalleryPhoto(id) {
            const { rows } = await query(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos WHERE id = $1`, [id]);
            return galleryRow(rows[0]) ?? null;
        },
        async getGalleryPhotoBySlug(slug) {
            const { rows } = await query(`SELECT ${GALLERY_COLUMNS} FROM gallery_photos WHERE slug = $1`, [slug]);
            return galleryRow(rows[0]) ?? null;
        },
        async createGalleryPhoto(p) {
            const { rows } = await query(
                `INSERT INTO gallery_photos
                    (created_at, slug, folder, ext, album_id, width, height, color, caption_en, caption_hu, featured, position, bytes)
                 VALUES (now(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                    COALESCE($11::integer, (SELECT COALESCE(MIN(position), 1) - 1 FROM gallery_photos)), $12)
                 RETURNING ${GALLERY_COLUMNS}`,
                [p.slug, p.folder, p.ext, p.album, p.width, p.height, p.color, p.caption?.en ?? '', p.caption?.hu ?? '',
                    p.featured ?? null, p.position ?? null, p.bytes],
            );
            const row = rows[0];
            if (p.featured) await query('UPDATE gallery_photos SET featured = NULL WHERE featured = $1 AND id != $2', [p.featured, row.id]);
            return galleryRow(row);
        },
        async updateGalleryPhoto(id, patch) {
            const current = await this.getGalleryPhoto(id);
            if (!current) return null;
            const featured = 'featured' in patch ? patch.featured : current.featured;
            await query(
                'UPDATE gallery_photos SET album_id = $2, caption_en = $3, caption_hu = $4, featured = $5 WHERE id = $1',
                [id, patch.album ?? current.album, patch.caption?.en ?? current.caption.en, patch.caption?.hu ?? current.caption.hu, featured],
            );
            if (featured) await query('UPDATE gallery_photos SET featured = NULL WHERE featured = $1 AND id != $2', [featured, id]);
            return this.getGalleryPhoto(id);
        },
        async deleteGalleryPhoto(id) {
            const { rows } = await query(`DELETE FROM gallery_photos WHERE id = $1 RETURNING ${GALLERY_COLUMNS}`, [id]);
            return galleryRow(rows[0]) ?? null;
        },
        async galleryStats() {
            const { rows } = await query('SELECT COUNT(*) AS photos, COALESCE(SUM(bytes), 0) AS bytes FROM gallery_photos');
            return { photos: Number(rows[0].photos), bytes: Number(rows[0].bytes) };
        },

        async guestPhotoStats() {
            const { rows } = await query('SELECT COUNT(*) AS photos, COALESCE(SUM(bytes), 0) AS bytes FROM guest_photos');
            return { photos: Number(rows[0].photos), bytes: Number(rows[0].bytes) };
        },

        async headcount(eventId) {
            const { rows } = await query(
                `SELECT COALESCE(SUM(adults + children + infants), 0) AS people
                 FROM registrations WHERE event_id = $1 AND status != 'cancelled'`,
                [eventId],
            );
            return Number(rows[0].people);
        },
    };
}
