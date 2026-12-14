-- What was applied to the Supabase project "hunghanians" (migration hunghanians_initial_schema).
-- The tables below are also created by server/storage/postgres.js when it connects as an owner,
-- so a fresh Supabase project can be set up by running this file in the SQL editor.
-- Replace the password before running, and never commit a real one.

CREATE TABLE IF NOT EXISTS public.messages (
    id          SERIAL        PRIMARY KEY,
    created_at  TIMESTAMPTZ   NOT NULL,
    name        VARCHAR(100)  NOT NULL,
    email       VARCHAR(254)  NOT NULL,
    subject     VARCHAR(200)  NOT NULL,
    message     TEXT          NOT NULL,
    lang        VARCHAR(5)    NOT NULL DEFAULT 'en',
    handled     SMALLINT      NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.registrations (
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
);
CREATE INDEX IF NOT EXISTS idx_registrations_event ON public.registrations (event_id, status);

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registrations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
    version    INTEGER      NOT NULL PRIMARY KEY,
    applied_at TIMESTAMPTZ  NOT NULL
);
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
INSERT INTO public.schema_migrations (version, applied_at) VALUES (1, now()) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.events (
    id          VARCHAR(100)  PRIMARY KEY,
    data        TEXT          NOT NULL,
    is_current  SMALLINT      NOT NULL DEFAULT 0,
    updated_at  TIMESTAMPTZ   NOT NULL
);
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
INSERT INTO public.schema_migrations (version, applied_at) VALUES (2, now()) ON CONFLICT DO NOTHING;

-- Photos that guests upload for an event (the files are in the Storage bucket `event-photos`).
CREATE TABLE IF NOT EXISTS public.guest_photos (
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
);
CREATE INDEX IF NOT EXISTS idx_guest_photos_event ON public.guest_photos (event_id, status);
ALTER TABLE public.guest_photos ENABLE ROW LEVEL SECURITY;
INSERT INTO public.schema_migrations (version, applied_at) VALUES (3, now()) ON CONFLICT DO NOTHING;

-- The website's own gallery (managed on the admin page; files are in the Storage bucket `gallery`).
CREATE TABLE IF NOT EXISTS public.gallery_albums (
    id          VARCHAR(100)  PRIMARY KEY,
    title_en    VARCHAR(200)  NOT NULL,
    title_hu    VARCHAR(200)  NOT NULL,
    position    INTEGER       NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.gallery_photos (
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
);
CREATE INDEX IF NOT EXISTS idx_gallery_photos_album ON public.gallery_photos (album_id, position);
ALTER TABLE public.gallery_albums ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gallery_photos ENABLE ROW LEVEL SECURITY;
INSERT INTO public.schema_migrations (version, applied_at) VALUES (4, now()) ON CONFLICT DO NOTHING;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('gallery', 'gallery', true, 3000000, ARRAY['image/jpeg', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- Public bucket: the photo files are served straight from Supabase's CDN. Only the server
-- (with the service key) can add or delete files; visitors cannot list or write anything.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('event-photos', 'event-photos', true, 3000000, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;

-- Supabase's public API keys (anon, authenticated) must never see this data.
REVOKE ALL ON public.messages, public.registrations, public.events, public.guest_photos, public.gallery_albums, public.gallery_photos, public.schema_migrations FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.messages_id_seq, public.registrations_id_seq, public.guest_photos_id_seq, public.gallery_photos_id_seq FROM anon, authenticated;

-- The website connects as this role only (least privilege).
CREATE ROLE hh_app LOGIN PASSWORD 'CHANGE-ME';
GRANT USAGE ON SCHEMA public TO hh_app;
GRANT SELECT, INSERT, UPDATE ON public.messages, public.registrations, public.events TO hh_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.guest_photos, public.gallery_albums, public.gallery_photos TO hh_app;
GRANT SELECT ON public.schema_migrations TO hh_app;
GRANT USAGE, SELECT ON SEQUENCE public.messages_id_seq, public.registrations_id_seq, public.guest_photos_id_seq, public.gallery_photos_id_seq TO hh_app;

CREATE POLICY hh_app_all ON public.messages FOR ALL TO hh_app USING (true) WITH CHECK (true);
CREATE POLICY hh_app_all ON public.registrations FOR ALL TO hh_app USING (true) WITH CHECK (true);
CREATE POLICY hh_app_all ON public.events FOR ALL TO hh_app USING (true) WITH CHECK (true);
CREATE POLICY hh_app_all ON public.guest_photos FOR ALL TO hh_app USING (true) WITH CHECK (true);
CREATE POLICY hh_app_all ON public.gallery_albums FOR ALL TO hh_app USING (true) WITH CHECK (true);
CREATE POLICY hh_app_all ON public.gallery_photos FOR ALL TO hh_app USING (true) WITH CHECK (true);
CREATE POLICY hh_app_read ON public.schema_migrations FOR SELECT TO hh_app USING (true);
