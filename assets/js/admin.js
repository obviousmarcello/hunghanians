/* Hunghanians - admin page: set up and change events without touching code.
 * Talks to /api/admin/* with the admin token, which is only kept in this tab (sessionStorage). */
(() => {
    'use strict';

    const TOKEN_KEY = 'hunghanians.adminToken';
    const TZ = 'Europe/Budapest';
    const $ = (id) => document.getElementById(id);

    let token = '';
    let events = [];
    let currentId = null;
    let selectedId = null; // null while creating a new event
    let isBuiltin = false;

    /* ------------------------------------------------------- time zones */
    // Dates are typed and shown in Budapest time and stored as exact moments (ISO, UTC).

    const partsIn = (ms) => {
        const f = new Intl.DateTimeFormat('en-US', {
            timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        });
        return Object.fromEntries(f.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
    };

    const offsetMs = (ms) => {
        const p = partsIn(ms);
        return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000;
    };

    function budapestToIso(local) {
        if (!local) return '';
        const [date, time] = local.split('T');
        const [y, mo, d] = date.split('-').map(Number);
        const [h, mi] = time.split(':').map(Number);
        const wall = Date.UTC(y, mo - 1, d, h, mi);
        let ms = wall - offsetMs(wall);
        ms = wall - offsetMs(ms); // second pass handles the hour around daylight-saving changes
        return new Date(ms).toISOString();
    }

    function isoToBudapest(iso) {
        if (!iso) return '';
        const p = partsIn(Date.parse(iso));
        return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
    }

    /* ------------------------------------------------------------- API */

    async function api(path, { method = 'GET', body } = {}) {
        const response = await fetch(`/api/admin${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (response.status === 401) throw Object.assign(new Error('The token is not correct.'), { unauthorized: true });
        if (response.status === 404 && path === '/events') {
            throw new Error('The admin area is switched off. Set ADMIN_TOKEN on the server (16 or more characters).');
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw Object.assign(new Error(data.error || `Something went wrong (${response.status}).`), { fields: data.fields });
        return data;
    }

    /* ------------------------------------------------------------ status */

    let statusTimer;
    function say(message, { error = false } = {}) {
        const el = $('status');
        el.textContent = message;
        el.classList.toggle('is-error', error);
        clearTimeout(statusTimer);
        if (message && !error) statusTimer = setTimeout(() => (el.textContent = ''), 6000);
    }

    /* ----------------------------------------------------------- sign in */

    function showSignedIn(on) {
        $('loginPanel').hidden = on;
        $('eventsPanel').hidden = !on;
        $('signOut').hidden = !on;
    }

    async function signIn(value) {
        token = value;
        try {
            await load();
            sessionStorage.setItem(TOKEN_KEY, token);
            showSignedIn(true);
            $('loginError').textContent = '';
            loadGallery();
        } catch (err) {
            token = '';
            sessionStorage.removeItem(TOKEN_KEY);
            showSignedIn(false);
            $('loginError').textContent = err.message;
        }
    }

    function signOut() {
        token = '';
        sessionStorage.removeItem(TOKEN_KEY);
        $('token').value = '';
        showSignedIn(false);
    }

    /* ------------------------------------------------------------ events */

    async function load(selectId) {
        const data = await api('/events');
        events = data.events;
        currentId = data.currentId;
        renderList();
        const target = selectId ?? selectedId ?? currentId ?? events[0]?.id;
        if (target && events.some((e) => e.id === target)) select(target);
        else startNew();
    }

    function renderList() {
        const list = $('eventList');
        list.replaceChildren(
            ...events.map((e) => {
                const li = document.createElement('li');
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'admin-event';
                button.setAttribute('aria-pressed', String(e.id === selectedId));
                const name = document.createElement('strong');
                name.textContent = e.data.name.en;
                button.append(name);
                if (e.id === currentId) {
                    const badge = document.createElement('span');
                    badge.className = 'badge';
                    badge.textContent = 'On the website';
                    button.append(badge);
                }
                button.addEventListener('click', () => select(e.id));
                li.append(button);
                return li;
            }),
        );
    }

    /* ------------------------------------------------------------- tiers */

    function addTier(tier = {}) {
        const row = document.createElement('div');
        row.className = 'tier';
        row.innerHTML = `
            <div class="form-group"><label>Until <small>(empty = regular price)</small></label><input type="datetime-local" data-f="until"></div>
            <div class="form-group"><label>Adult</label><input type="number" min="0" step="1" inputmode="numeric" data-f="adult" required></div>
            <div class="form-group"><label>Child 6&ndash;14</label><input type="number" min="0" step="1" inputmode="numeric" data-f="child" required></div>
            <div class="form-group"><label>Under 6</label><input type="number" min="0" step="1" inputmode="numeric" data-f="infant" required></div>
            <button type="button" class="btn btn--small btn--text" data-remove aria-label="Remove this price">Remove</button>`;
        row.querySelector('[data-f=until]').value = isoToBudapest(tier.until);
        row.querySelector('[data-f=adult]').value = tier.adult ?? '';
        row.querySelector('[data-f=child]').value = tier.child ?? '';
        row.querySelector('[data-f=infant]').value = tier.infant ?? 0;
        row.querySelector('[data-remove]').addEventListener('click', () => {
            row.remove();
            syncTiers();
        });
        $('tiers').append(row);
    }

    /** The last row is the regular price: it has no "until" date. Rows can only be removed while more than one exists. */
    function syncTiers() {
        const rows = [...$('tiers').children];
        rows.forEach((row, i) => {
            const last = i === rows.length - 1;
            const until = row.querySelector('[data-f=until]');
            until.disabled = last;
            if (last) until.value = '';
            until.required = !last;
            row.querySelector('[data-remove]').hidden = rows.length === 1;
        });
    }

    /* -------------------------------------------------------------- form */

    const val = (id) => $(id).value.trim();

    function fill(id, data, { builtin = false, current = false } = {}) {
        selectedId = id;
        isBuiltin = builtin;
        $('formTitle').textContent = id ? data.name.en : 'New event';
        $('builtinNote').hidden = !builtin;
        $('evId').value = id ?? data.id ?? '';
        $('evId').readOnly = Boolean(id);
        $('evNameEn').value = data.name?.en ?? '';
        $('evNameHu').value = data.name?.hu ?? '';
        $('evLocation').value = data.location ?? '';
        $('evMapQuery').value = data.mapQuery ?? '';
        $('evStarts').value = isoToBudapest(data.startsAt);
        $('evEnds').value = isoToBudapest(data.endsAt);
        $('evRegOpen').checked = data.registration?.open ?? true;
        $('evClosesAt').value = isoToBudapest(data.registration?.closesAt);
        $('evCapacity').value = data.registration?.capacity ?? '';
        $('evRegUrl').value = data.registrationUrl ?? '';
        $('evFacebook').value = data.facebookUrl ?? '';
        $('evCurrency').value = data.currency ?? 'HUF';
        $('tiers').replaceChildren();
        (data.pricing?.length ? data.pricing : [{}]).forEach((tier) => addTier(tier));
        syncTiers();
        $('evMakeCurrent').checked = current;
        $('evMakeCurrent').disabled = current;
        $('makeCurrentBtn').hidden = !id || builtin || current;
        $('csvBtn').hidden = !id;
        $('formError').textContent = '';
        clearFieldErrors();
        renderList();
        loadSummary();
        loadPhotos();
    }

    function select(id) {
        const e = events.find((item) => item.id === id);
        fill(e.id, e.data, { builtin: Boolean(e.builtin), current: e.id === currentId });
    }

    function startNew() {
        // Start from the event on the website: same names, place and prices, with the dates left to fill in.
        const base = events.find((e) => e.id === currentId)?.data;
        const copy = base ? structuredClone(base) : {};
        delete copy.startsAt;
        delete copy.endsAt;
        if (copy.registration) delete copy.registration.closesAt;
        copy.id = '';
        fill(null, copy, { current: events.length === 0 });
        $('evMakeCurrent').disabled = events.length === 0;
        $('evId').focus();
    }

    function collect() {
        const rows = [...$('tiers').children];
        return {
            name: { en: val('evNameEn'), hu: val('evNameHu') },
            location: val('evLocation'),
            mapQuery: val('evMapQuery'),
            startsAt: budapestToIso(val('evStarts')),
            endsAt: budapestToIso(val('evEnds')),
            currency: val('evCurrency'),
            registration: {
                open: $('evRegOpen').checked,
                closesAt: budapestToIso(val('evClosesAt')) || null,
                capacity: val('evCapacity') === '' ? null : val('evCapacity'),
            },
            pricing: rows.map((row, i) => {
                const f = (name) => row.querySelector(`[data-f=${name}]`).value;
                const tier = { adult: f('adult'), child: f('child'), infant: f('infant') };
                if (i < rows.length - 1) tier.until = budapestToIso(f('until'));
                return tier;
            }),
            registrationUrl: val('evRegUrl'),
            facebookUrl: val('evFacebook'),
            makeCurrent: $('evMakeCurrent').checked,
        };
    }

    const FIELD_INPUTS = {
        id: 'evId', nameEn: 'evNameEn', nameHu: 'evNameHu', location: 'evLocation', startsAt: 'evStarts', endsAt: 'evEnds',
        currency: 'evCurrency', closesAt: 'evClosesAt', capacity: 'evCapacity', registrationUrl: 'evRegUrl', facebookUrl: 'evFacebook',
    };

    function clearFieldErrors() {
        Object.values(FIELD_INPUTS).forEach((id) => $(id).removeAttribute('aria-invalid'));
    }

    async function save(event) {
        event.preventDefault();
        clearFieldErrors();
        $('formError').textContent = '';
        const id = selectedId ?? val('evId');
        $('saveBtn').disabled = true;
        try {
            const saved = await api(`/events/${encodeURIComponent(id)}`, { method: 'PUT', body: collect() });
            await load(saved.id);
            say(`Saved "${saved.data.name.en}".`);
        } catch (err) {
            if (err.unauthorized) return signOut();
            $('formError').textContent = err.message;
            for (const field of Object.keys(err.fields ?? {})) $(FIELD_INPUTS[field])?.setAttribute('aria-invalid', 'true');
            $('formError').scrollIntoView({ block: 'nearest' });
        } finally {
            $('saveBtn').disabled = false;
        }
    }

    async function makeCurrent() {
        try {
            await api(`/events/${encodeURIComponent(selectedId)}/current`, { method: 'POST' });
            await load(selectedId);
            say('This event is now shown on the website.');
        } catch (err) {
            if (err.unauthorized) return signOut();
            say(err.message, { error: true });
        }
    }

    /* ----------------------------------------------- registrations summary */

    async function loadSummary() {
        const box = $('summary');
        box.hidden = true;
        if (!selectedId) return;
        const id = selectedId;
        try {
            const s = await api(`/summary?event=${encodeURIComponent(id)}`);
            if (id !== selectedId) return; // the selection changed while loading
            const money = (n) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: s.currency, maximumFractionDigits: 0 }).format(n);
            box.textContent = `${s.expected.registrations} registrations, ${s.expected.people} people (${s.expected.adults} adults, ${s.expected.children} children, ${s.expected.infants} under 6). Paid ${money(s.paidTotal)}, still to pay ${money(s.outstandingTotal)}.`;
            box.hidden = false;
        } catch {
            /* the summary is a convenience; ignore failures */
        }
    }

    /* ----------------------------------------------------- guest photos */

    async function loadPhotos() {
        const panel = $('photosPanel');
        panel.hidden = true;
        if (!selectedId) return;
        const id = selectedId;
        try {
            const { stats, photos } = await api(`/photos?event=${encodeURIComponent(id)}`);
            if (id !== selectedId) return; // the selection changed while loading
            const mb = (stats.bytes / 1_000_000).toFixed(1);
            $('photoStats').textContent = `${photos.length} photo${photos.length === 1 ? '' : 's'} for this event. All events together: ${stats.photos} photos, ${mb} MB used (the free Supabase plan has 1000 MB).`;
            // Hidden (reported) photos first: those are the ones that need a decision.
            const ordered = [...photos].sort((a, b) => Number(b.status === 'hidden') - Number(a.status === 'hidden'));
            $('photoGrid').replaceChildren(...ordered.map(photoCard));
            panel.hidden = false;
        } catch (err) {
            if (err.unauthorized) return signOut();
            // 503 means photo storage is not set up; the panel simply stays hidden.
        }
    }

    function photoCard(photo) {
        const item = document.createElement('li');
        item.className = `admin-photo${photo.status === 'hidden' ? ' is-hidden' : ''}`;
        const link = Object.assign(document.createElement('a'), { href: photo.url, target: '_blank', rel: 'noopener' });
        const img = Object.assign(document.createElement('img'), { src: photo.thumbUrl, alt: '', loading: 'lazy', width: photo.width, height: photo.height });
        link.append(img);
        const label = document.createElement('p');
        label.textContent = photo.status === 'hidden' ? `Hidden${photo.reports ? `, reported ${photo.reports}×` : ''}` : 'Visible';
        const toggle = Object.assign(document.createElement('button'), {
            type: 'button',
            className: 'btn btn--small btn--outline',
            textContent: photo.status === 'hidden' ? 'Show' : 'Hide',
        });
        toggle.addEventListener('click', () => photoAction(`/photos/${photo.id}`, { method: 'PATCH', body: { status: photo.status === 'hidden' ? 'visible' : 'hidden' } }));
        const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn--small btn--outline', textContent: 'Delete' });
        remove.addEventListener('click', () => {
            if (confirm('Delete this photo for good?')) photoAction(`/photos/${photo.id}`, { method: 'DELETE' });
        });
        const actions = document.createElement('div');
        actions.className = 'admin-photo-actions';
        actions.append(toggle, remove);
        item.append(link, label, actions);
        return item;
    }

    async function photoAction(path, options) {
        try {
            await api(path, options);
            await loadPhotos();
        } catch (err) {
            if (err.unauthorized) return signOut();
            say(err.message, { error: true });
        }
    }

    async function downloadCsv() {
        try {
            const response = await fetch(`/api/admin/registrations?format=csv&event=${encodeURIComponent(selectedId)}`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            if (!response.ok) throw new Error('Could not download the registrations.');
            const url = URL.createObjectURL(await response.blob());
            const link = Object.assign(document.createElement('a'), { href: url, download: `${selectedId}-registrations.csv` });
            link.click();
            URL.revokeObjectURL(url);
        } catch (err) {
            say(err.message, { error: true });
        }
    }

    /* ------------------------------------------------------ gallery photos */

    let gallery = { albums: [], photos: [], stats: { photos: 0, bytes: 0 } };
    let galleryAlbum = 'all';

    async function loadGallery() {
        try {
            gallery = await api('/gallery');
        } catch (err) {
            if (err.unauthorized) return signOut();
            // Show why instead of hiding the panel, so a missing setting is easy to spot.
            $('galleryPanel').hidden = false;
            $('galleryStats').textContent = `The gallery photos could not be loaded: ${err.message}`;
            $('albumList').replaceChildren();
            $('galleryGrid').replaceChildren();
            $('importBox').hidden = true;
            return;
        }
        $('galleryPanel').hidden = false;
        const mb = (gallery.stats.bytes / 1_000_000).toFixed(1);
        $('galleryStats').textContent = `${gallery.stats.photos} photos in the gallery, ${mb} MB (the free Supabase plan has 1000 MB for all photos together).`;
        renderAlbums();
        renderGalleryGrid();
        checkImport();
    }

    const albumTitle = (id) => gallery.albums.find((a) => a.id === id)?.title.en ?? id;

    function renderAlbums() {
        const counts = {};
        gallery.photos.forEach((p) => (counts[p.album] = (counts[p.album] || 0) + 1));
        $('albumList').replaceChildren(
            ...gallery.albums.map((album) => {
                const li = document.createElement('li');
                const label = document.createElement('span');
                label.textContent = `${album.title.en} / ${album.title.hu} (${album.id}), ${counts[album.id] || 0} photos `;
                const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn--small btn--outline', textContent: 'Delete' });
                remove.disabled = Boolean(counts[album.id]);
                remove.title = remove.disabled ? 'Move or delete the photos first' : '';
                remove.addEventListener('click', () => galleryAction(`/gallery/albums/${encodeURIComponent(album.id)}`, { method: 'DELETE' }));
                li.append(label, remove);
                return li;
            }),
        );
        const options = () => gallery.albums.map((a) => Object.assign(document.createElement('option'), { value: a.id, textContent: a.title.en }));
        const chosen = $('uploadAlbum').value;
        $('uploadAlbum').replaceChildren(...options());
        if (gallery.albums.some((a) => a.id === chosen)) $('uploadAlbum').value = chosen;

        const chip = (id, label) => {
            const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: label });
            b.setAttribute('aria-pressed', String(id === galleryAlbum));
            b.addEventListener('click', () => {
                galleryAlbum = id;
                renderAlbums();
                renderGalleryGrid();
            });
            return b;
        };
        $('galleryFilter').replaceChildren(chip('all', `All (${gallery.photos.length})`), ...gallery.albums.map((a) => chip(a.id, `${a.title.en} (${counts[a.id] || 0})`)));
    }

    function renderGalleryGrid() {
        const shown = gallery.photos.filter((p) => galleryAlbum === 'all' || p.album === galleryAlbum);
        $('galleryGrid').replaceChildren(...shown.map(galleryCard));
    }

    function galleryCard(photo) {
        const li = document.createElement('li');
        li.className = 'admin-photo admin-photo--edit';
        const img = Object.assign(document.createElement('img'), { src: photo.src[480], alt: '', loading: 'lazy', width: photo.width, height: photo.height });
        const link = Object.assign(document.createElement('a'), { href: photo.src[1920], target: '_blank', rel: 'noopener' });
        link.append(img);

        const field = (labelText, control) => {
            const wrap = document.createElement('label');
            wrap.className = 'admin-mini';
            wrap.append(Object.assign(document.createElement('span'), { textContent: labelText }), control);
            return wrap;
        };
        const album = document.createElement('select');
        gallery.albums.forEach((a) => album.append(Object.assign(document.createElement('option'), { value: a.id, textContent: a.title.en })));
        album.value = photo.album;
        const captionEn = Object.assign(document.createElement('input'), { type: 'text', maxLength: 300, value: photo.caption.en });
        const captionHu = Object.assign(document.createElement('input'), { type: 'text', maxLength: 300, value: photo.caption.hu });
        const featured = document.createElement('select');
        featured.append(Object.assign(document.createElement('option'), { value: '', textContent: 'Not on the home page' }));
        for (let n = 1; n <= 5; n++) featured.append(Object.assign(document.createElement('option'), { value: String(n), textContent: `Home page, place ${n}` }));
        featured.value = photo.featured ? String(photo.featured) : '';

        const save = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn--small btn--primary', textContent: 'Save' });
        save.addEventListener('click', () =>
            galleryAction(`/gallery/photos/${photo.dbId}`, {
                method: 'PATCH',
                body: { album: album.value, caption: { en: captionEn.value, hu: captionHu.value }, featured: featured.value ? Number(featured.value) : null },
            }, 'Saved.'),
        );
        const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn--small btn--outline', textContent: 'Delete' });
        remove.addEventListener('click', () => {
            if (confirm('Delete this photo for good?')) galleryAction(`/gallery/photos/${photo.dbId}`, { method: 'DELETE' });
        });
        const actions = document.createElement('div');
        actions.className = 'admin-photo-actions';
        actions.append(save, remove);
        li.append(link, field('Album', album), field('Caption (English)', captionEn), field('Caption (Hungarian)', captionHu), field('Home page', featured), actions);
        return li;
    }

    async function galleryAction(path, options, doneMessage) {
        try {
            await api(path, options);
            await loadGallery();
            if (doneMessage) say(doneMessage);
        } catch (err) {
            if (err.unauthorized) return signOut();
            say(err.message, { error: true });
        }
    }

    /* Photos that came with the website (the old gallery.json) can be copied into the photo storage once. */
    async function checkImport() {
        try {
            const { total, remaining, error } = await api('/gallery/import');
            $('importBox').hidden = !error && remaining === 0;
            $('importBtn').hidden = Boolean(error);
            $('importText').textContent = error || `${remaining} of the ${total} photos that came with the website are not in the photo storage yet.`;
        } catch (err) {
            $('importBox').hidden = false;
            $('importBtn').hidden = true;
            $('importText').textContent = `Could not check for photos to copy: ${err.message}`;
        }
    }

    async function runImport() {
        const button = $('importBtn');
        button.disabled = true;
        try {
            for (let guard = 0; guard < 50; guard++) {
                const result = await api('/gallery/import', { method: 'POST', body: {} });
                $('importText').textContent = `Copying... ${result.total - result.remaining} of ${result.total} done.`;
                if (result.remaining === 0 || result.imported === 0) break;
            }
            await loadGallery();
            say('The photos are now in the photo storage.');
        } catch (err) {
            if (err.unauthorized) return signOut();
            say(err.message, { error: true });
        } finally {
            button.disabled = false;
        }
    }

    /** Draws the picture smaller on a canvas: a fresh JPEG without camera data (no GPS location). */
    async function toJpeg(bitmap, maxSide, quality) {
        const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
        context.drawImage(bitmap, 0, 0, width, height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (!blob) throw new Error('Could not convert the photo.');
        return blob;
    }

    const blobToBase64 = (blob) =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1]);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });

    /** The average colour, shown while the photo loads. */
    function averageColor(bitmap) {
        const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    }

    async function uploadGalleryPhotos(event) {
        event.preventDefault();
        const error = $('galleryError');
        error.textContent = '';
        const files = [...$('galleryFiles').files];
        if (!$('uploadAlbum').value) return void (error.textContent = 'Add an album first.');
        if (!files.length) return void (error.textContent = 'Choose at least one photo.');

        const progress = $('galleryProgress');
        $('galleryUploadBtn').disabled = true;
        progress.hidden = false;
        progress.max = files.length;
        progress.value = 0;
        let failed = 0;
        for (const [i, file] of files.entries()) {
            say(`Uploading photo ${i + 1} of ${files.length}...`);
            try {
                const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
                const [v480, v960, v1920] = await Promise.all([toJpeg(bitmap, 480, 0.8), toJpeg(bitmap, 960, 0.82), toJpeg(bitmap, 1920, 0.86)]);
                const color = averageColor(bitmap);
                bitmap.close?.();
                await api('/gallery/photos', {
                    method: 'POST',
                    body: {
                        album: $('uploadAlbum').value,
                        color,
                        caption: { en: $('uploadCaptionEn').value, hu: $('uploadCaptionHu').value },
                        v480: await blobToBase64(v480),
                        v960: await blobToBase64(v960),
                        v1920: await blobToBase64(v1920),
                    },
                });
            } catch (err) {
                if (err.unauthorized) return signOut();
                console.error(err);
                failed++;
                error.textContent = `${failed} photo${failed === 1 ? '' : 's'} could not be uploaded: ${err.message}`;
            }
            progress.value = i + 1;
        }
        progress.hidden = true;
        $('galleryUploadBtn').disabled = false;
        $('galleryFiles').value = '';
        await loadGallery();
        say(failed ? `Uploaded ${files.length - failed} of ${files.length} photos.` : `Uploaded ${files.length} photo${files.length === 1 ? '' : 's'}.`, { error: Boolean(failed) });
    }

    $('albumForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const id = $('albumId').value.trim();
        galleryAction(`/gallery/albums/${encodeURIComponent(id)}`, { method: 'PUT', body: { title: { en: $('albumEn').value, hu: $('albumHu').value } } }, 'Album saved.');
        $('albumForm').reset();
    });
    $('galleryUploadForm').addEventListener('submit', uploadGalleryPhotos);
    $('importBtn').addEventListener('click', runImport);

    /* -------------------------------------------------------------- boot */

    $('loginForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const value = $('token').value.trim();
        if (!value) {
            $('loginError').textContent = 'Enter the admin token.';
            return;
        }
        signIn(value);
    });
    $('signOut').addEventListener('click', signOut);
    $('eventForm').addEventListener('submit', save);
    $('newEvent').addEventListener('click', startNew);
    $('addTier').addEventListener('click', () => {
        addTier();
        syncTiers();
    });
    $('makeCurrentBtn').addEventListener('click', makeCurrent);
    $('csvBtn').addEventListener('click', downloadCsv);

    try {
        const saved = sessionStorage.getItem(TOKEN_KEY);
        if (saved) signIn(saved);
    } catch {
        /* storage unavailable: sign in by hand */
    }
})();
