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
