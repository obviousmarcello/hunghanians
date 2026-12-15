# Hunghanians

Website of **Hunghanians**, the Ghanaian community in Hungary: <https://hunghanians.hu>.

The repository holds two things:

1. **A static website** (`index.html` + `assets/`). It works on its own and is what GitHub Pages serves today.
2. **An optional Node.js backend** (`server/`). It serves the same site and adds an API for contact
   messages, event registrations and an admin view.

The front end detects the backend at runtime (it calls `GET /api/event`):

| Feature        | Static hosting (GitHub Pages)       | With the backend                                    |
| -------------- | ----------------------------------- | --------------------------------------------------- |
| Contact form   | Sent through Formspree              | Stored in the database and emailed to the organisers |
| "Register" button | Opens the Google Form            | Opens the built-in registration form               |
| Countdown      | Uses `data-start`/`data-end` in `index.html` | Uses the dates in `server/event.json`      |

## Project layout

```
index.html                 Main page (all copy, in English and Hungarian)
gallery.html               Full photo gallery (albums, all photos)
ghana_hungary_event.html   Older event page, kept so existing links keep working
assets/css/styles.css      Styles
assets/js/main.js          Language switcher, countdown, gallery, dialogs, forms
assets/images/             Logos (logo-light/logo-dark.png, transparent)
  hero/                    Hero (desktop + mobile crops) and contact-section backgrounds
server/                    Express backend (API + static file server)
  event.json               Event dates, prices, capacity, registration on/off
test/                      Backend tests (node:test)
```

### Editing content

Event details are edited on the admin page (see *Managing events* below), not in the HTML.

* **Text** is in `index.html`. Each translated element carries both languages in
  `data-en="…"` / `data-hu="…"`. Update both attributes and the text between the tags.
  Only put these attributes on elements that contain plain text. If an element also has an icon,
  wrap the text in a `<span>` and put the attributes on the span.
* **Gallery**: managed on the admin page, see [Gallery photos on the admin page](#gallery-photos-on-the-admin-page).
* **Design tokens**: colours, the fluid type scale (`--step-*`) and spacing (`--space-*`) are defined at the top
  of `assets/css/styles.css`. Use them instead of fixed sizes.
* **Scroll animations**: add `class="reveal"` to any element to make it fade in as it scrolls into view.
* **Event dates and prices**: update `server/event.json`, and in `index.html` the `data-start` / `data-end`
  attributes on `#countdown`, `data-earlybird-until` on `#priceCard` and the amounts in the price table. The
  static site uses these, while the backend overrides them from `event.json`.

## Managing events (admin page)

Event details (name, dates, place, prices, registration) are edited on the admin page, so no code change is
needed. It needs the backend and the `ADMIN_TOKEN` setting (16 or more characters).

1. Open `https://hunghanians.hu/admin.html` and enter the admin token (it is only kept in that browser tab).
2. **Change an event:** pick it in the list, edit the fields and press **Save**. Dates are in Budapest time.
   For a weekend on 8-9 August, start on 8 August 00:00 and end on 10 August 00:00.
3. **Set up a new event:** press **New event**. It starts as a copy of the current one (names, place, prices),
   so only the dates and the address name (for example `get-together-2027`) need filling in. Saving it does
   not change the website yet.
4. **Switch the website to it:** tick "Show this event on the website" when saving, or press **Show on the
   website** later. The page then shows the new dates, place, prices and registration, and registrations go to
   the new event. Old registrations stay with the old event and can still be downloaded as CSV.
5. **Prices:** each row is a price that applies until its "until" date; the last row is the regular price.
   **Registration** can be closed with the checkbox, by a closing date, or with a maximum number of people.

Until an event has been saved here, the site uses the built-in one from `server/event.json`. The page picks
up the event by itself: before it, during it and after it, it shows the matching text.

## Guest photos (uploads by visitors)

On the gallery page, **Add your photos** lets anyone add up to 15 photos at a time to an event. There is
no sign-in and no name. The visitor ticks a consent box, and the browser shrinks every photo (2000 px,
plus a 600 px preview) and drops the camera data (including the GPS location); the server removes
metadata again before storing it. Photos appear straight away, marked "Guest photo", next to your own
photos of the same event (the event id is the album id).

* **Reports:** a visitor can press **Report this photo** in the viewer. One report hides the photo until you
  have looked at it. In the admin page (`/admin.html`), pick an event and open **Guest photos**: hidden
  photos are listed first with **Show** (puts it back and clears the reports) and **Delete** (removes the row and both
  files). The panel also shows how much of the 1 GB free Supabase Storage is used.
* **Storage:** Supabase Storage bucket `event-photos` (public bucket, created by `supabase/setup.sql`).
  Without Supabase settings, files go to `PHOTO_DIR` (default `data/guest-photos`) for local development.
* **Limits:** 60 uploads and 20 reports per visitor per hour (`PHOTO_UPLOADS_PER_HOUR`,
  `PHOTO_REPORTS_PER_HOUR`). On Vercel the counters are per function instance, so treat them as a brake, not
  a guarantee. There is no CAPTCHA and no email alert by design; check the admin page now and then.
* **Privacy page:** `privacy.html` (English and Hungarian) explains what is stored. Check it still
  matches what you do.

## Gallery photos on the admin page

The website's own photos (gallery page and home page) are managed on `/admin.html` under **Gallery photos**:
add photos to an album (the browser makes the three sizes and drops camera data), edit captions in English and
Hungarian, move a photo to another album, pick the five photos for the home page, and delete. Files are in the
Supabase Storage bucket `gallery`; the list is in the tables `gallery_albums` and `gallery_photos` and is served
at `/api/gallery` (cached for about 30 seconds). New photos appear first in their album.

The photos are not stored in the repository, so adding or removing photos never needs a commit or a deploy.

## Running the backend

Requires Node.js 22. With MySQL any Node 22 release works; the local SQLite database (the built-in `node:sqlite`)
needs Node 22.13 or newer. There are no native modules to compile.

```bash
npm install
```

```bash
cp .env.example .env    # optional, every setting has a default
```

```bash
npm start
```

`npm start` (plain `node server/index.js`) reads `.env` if it exists; variables set by the host take precedence.
Then open <http://localhost:3000>.

`npm run watch` restarts the server on file changes while you develop. Run `npm test` to run the API tests.
(`npm run dev` is the same as `npm start`, because some hosts, GoDaddy included, start apps with it.)

Locally, data is stored in SQLite at `data/hunghanians.db`, which git ignores. When MySQL settings are present
(see below) the app uses MySQL instead and creates its tables automatically on first start.

### Configuration

All settings are environment variables. See [`.env.example`](.env.example). The most important ones:

* Database: `DATABASE_URL=mysql://user:pass@host:3306/db`, or `MYSQL_HOST`/`DB_HOST`, `MYSQL_USER`/`DB_USER`,
  `MYSQL_PASSWORD`/`DB_PASSWORD`, `MYSQL_DATABASE`/`DB_NAME` (and optionally a port and `DB_SSL=true`).
  Without them, SQLite is used.
* `ADMIN_TOKEN`: enables the admin API (at least 16 characters).
* `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, …: outgoing email. Without them, emails are only logged.
  With Gmail, use an App Password.
* `ORGANIZER_EMAIL`: where notifications go (default `hunghanians@gmail.com`).
* `TRUST_PROXY=1`: set when running behind a reverse proxy, so rate limiting sees real client IPs.

### API

| Method & path                         | Description                                                  |
| ------------------------------------- | ------------------------------------------------------------ |
| `GET /api/health`                     | Liveness check                                                |
| `GET /api/event`                      | Public event info: dates, current prices, whether registration is open, spots left |
| `POST /api/contact`                   | `{ name, email, subject, message, lang }`                     |
| `POST /api/registrations`             | `{ name, email, phone?, adults, children?, infants?, notes?, consent, lang }`. Returns the total fee |

POST endpoints accept JSON or form-encoded bodies, are rate-limited per IP and include a honeypot
field (`website`) against spam bots. Registrations are refused (HTTP 409) when the email is already
registered, after `registration.closesAt`, or when `capacity` is reached. The fee is calculated on the
server from the pricing tier valid at the time of registration (for example earlybird until 31 March).

Registrants get a confirmation email in their language and the organisers get a notification.

### Admin API

Send `Authorization: Bearer $ADMIN_TOKEN` with every request.

```bash
# Headcount for food planning, plus paid and outstanding amounts
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://hunghanians.hu/api/admin/summary
```

```bash
# All registrations as a spreadsheet (opens in Excel with Hungarian accents intact)
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://hunghanians.hu/api/admin/registrations?format=csv" -o registrations.csv
```

```bash
# Mark registration 12 as paid (or "pending" / "cancelled")
curl -X PATCH -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
     -d '{"status":"paid"}' https://hunghanians.hu/api/admin/registrations/12
```

Also available: `GET /api/admin/registrations` (JSON), `GET /api/admin/messages`, and
`PATCH /api/admin/messages/:id` with `{"handled": true}`.

## Deployment

### GoDaddy Node.js Hosting (current setup)

GoDaddy runs the app as a Node.js 22 process from the GitHub repository and provides a managed MySQL
database. Its disk should not be relied on for data, so **the app must use that MySQL database**.

1. In the GoDaddy Node.js Hosting dashboard, the app is connected to this repository and the `main` branch.
   If asked for commands: install `npm ci`, start `npm start` (GoDaddy's default `npm run dev` works too).
   There is no build step. Never use `npm run watch` there: it restarts on file changes and isn't meant for hosting.
2. Under the app's environment variables, set:
   * `ADMIN_TOKEN`: a long random string (enables the admin API).
   * `TRUST_PROXY=1`: GoDaddy's proxy sits in front of the app; without this, every visitor shares one rate limit.
   * `ORGANIZER_EMAIL` and the `SMTP_*` / `MAIL_FROM` settings, so confirmation emails are actually sent.
3. Database: GoDaddy adds the managed database's host, user, password and name as environment variables.
   The app recognises `DATABASE_URL` and the common `MYSQL_*` / `DB_*` names. If GoDaddy uses other names,
   add `DATABASE_URL=mysql://USER:PASSWORD@HOST:PORT/DATABASE` yourself with the same values
   (URL-encode special characters in the password).
4. Deploy, then check:
   * The app log shows `Database: MySQL at … (from …)`. If it says `SQLite`, the database variables were not
     recognised and registrations **will not be kept**. Fix step 3 before going live.
   * `https://<your-app-address>/api/health` returns `{"status":"ok","database":"mysql"}`.
5. Point the domain: attach `hunghanians.hu` to the app in GoDaddy and update DNS as GoDaddy instructs. Then
   remove the custom domain from GitHub Pages (repository Settings → Pages) so the two don't compete.
6. Back up the database regularly (for example with an export from GoDaddy's database tools), and download the
   registrations CSV from the admin API before the event.

### Vercel + Supabase

The site is a static front end (`index.html`, `gallery.html`, `assets/`) plus an Express API. On Vercel the
front end is served from the CDN and the API runs as one serverless function (`api/index.js`); the data
lives in a Supabase Postgres database. `vercel.json` holds the settings, so nothing needs configuring in
the Vercel dashboard except the environment variables.

1. **Database (done once).** `supabase/setup.sql` documents what was created in the Supabase project:
   the `messages` and `registrations` tables with row level security, no access for Supabase's public
   keys, and a login role `hh_app` that the website uses. Give that role your own password in the
   Supabase SQL editor: `ALTER ROLE hh_app WITH PASSWORD '<a long random password>';`
2. **Vercel project.** Vercel dashboard → Add New → Project → import `obviousmarcello/hunghanians`
   (production branch `main`). Leave the framework as "Other"; the build settings come from `vercel.json`.
3. **Environment variables** (Project → Settings → Environment Variables):
   * `DATABASE_URL`: from Supabase → Connect → "Transaction pooler" (it works from Vercel, direct
     connections are IPv6 only). Replace the user with `hh_app.<project-ref>` and the password with the
     one from step 1, e.g. `postgresql://hh_app.<project-ref>:<password>@<pooler host>:6543/postgres`.
     URL-encode special characters in the password.
   * `DB_SSL=true` and `DB_SSL_REJECT_UNAUTHORIZED=false` (Supabase's pooler certificate is not in
     Node's trust store, so the connection is encrypted but the certificate is not verified).
   * `TRUST_PROXY=1`, `ADMIN_TOKEN` (16+ characters), `ORGANIZER_EMAIL` and the `SMTP_*` / `MAIL_FROM`
     settings. Without `SMTP_HOST` emails are only logged, so the organiser gets nothing.
   * `SUPABASE_URL` (`https://<project-ref>.supabase.co`) and `SUPABASE_SERVICE_KEY` (Supabase → Project
     Settings → API → the `service_role` key; a secret, never put it in the repository). These switch on
     guest photo uploads; without them uploads stay off on Vercel.
4. **Check** `https://<project>.vercel.app/api/health` returns `{"status":"ok","database":"postgres"}`,
   then send a test message from the contact form.
5. **Domain.** Add `hunghanians.hu` under Project → Settings → Domains and change the DNS records as
   Vercel shows. Remove the domain from GitHub Pages and GoDaddy afterwards.

Notes: the rate limiter keeps its counters in memory, so on Vercel it limits per function instance rather
than globally. Photos are added the same way as before (the GitHub Action commits them to `main`, and
Vercel redeploys). The Docker and GoDaddy options below keep working with SQLite or MySQL.

### If the server stops working

The website keeps running even when the database is unreachable or misconfigured: the server connects to
the database in the background and keeps retrying. Until it succeeds, the API answers 503 and the page falls
back to Formspree and the Google Form. The app log says what is wrong, for example:

* `Database connection failed (attempt 3): … Retrying in 5s.`: the database is down or the host, user or
  password is wrong. It recovers on its own once the database is reachable.
* `Database settings are invalid: …`: a variable is missing; the message names it. Fix it and redeploy.
* `Could not start the web server on …`: the port is wrong or already in use.
* `Fatal error, exiting: …`: an unexpected bug. Please report the full message.

`/api/health` shows the current state: `{"status":"ok","database":"mysql"}` when everything works.

### Other hosts

* **Static only (current setup):** GitHub Pages serves the repository root. `_config.yml`
  stops Jekyll from publishing the backend code.
* **With the backend:** deploy the `Dockerfile` to any container host (Fly.io, Render, Railway, a VPS…).
  Mount a persistent volume at `/app/data`, set the environment variables, and point the
  `hunghanians.hu` DNS at the new host instead of GitHub Pages. The backend serves the whole site,
  so nothing else is needed.

```bash
docker build -t hunghanians .
```

```bash
docker run -p 3000:3000 -v hunghanians-data:/app/data -e ADMIN_TOKEN=change-me-to-something-long hunghanians
```
