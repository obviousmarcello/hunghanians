/* Hunghanians - front-end behaviour.
 *
 * The site works as a plain static site (GitHub Pages). When the Node backend
 * in /server is serving the site, the contact form posts to it and the
 * "Register" buttons open a built-in registration form instead of Google Forms.
 */
(() => {
    'use strict';

    document.documentElement.classList.add('js');

    const LANG_KEY = 'hunghanians.lang';
    const SUPPORTED_LANGS = ['en', 'hu'];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const MESSAGES = {
        en: {
            sending: 'Sending...',
            genericError: 'Oops! There was a problem sending your message. Please try again.',
            invalidForm: 'Please fill in all required fields correctly.',
            eventLive: 'The Get Together is happening now.',
            registrationClosed: {
                closed: 'Registration is closed.',
                deadline_passed: 'The registration deadline has passed.',
                full: 'The event is full.',
            },
            daysToGo: (n) => (n === 1 ? '1 day to go' : `${n} days to go`),
            total: (amount) => `Total to pay: ${amount}`,
            earlybirdLeft: (days) => (days <= 1 ? 'Earlybird ends today' : `Earlybird · ${days} days left`),
            earlybirdEnded: 'Earlybird offer ended',
            perPerson: '/ person',
            viewAllPhotos: (n) => `View all ${n} photos`,
            allPhotos: 'All',
            photoCount: (n) => (n === 1 ? '1 photo' : `${n} photos`),
            galleryEmpty: 'No photos here yet.',
            galleryError: 'Sorry, the gallery could not be loaded. Please try again later.',
            guestPhoto: 'Guest photo',
            reported: 'Thank you. The photo is hidden until we have looked at it.',
            reportFailed: 'Sorry, the report could not be sent. Please try again.',
            pickedFiles: (n) => (n === 1 ? '1 photo chosen' : `${n} photos chosen`),
            tooManyFiles: (n) => `Only the first ${n} photos will be uploaded. You can add more afterwards.`,
            needPhotos: 'Please choose at least one photo.',
            needConsent: 'Please confirm that you took the photos and that the people in them are fine with it.',
            uploading: (i, n) => `Uploading photo ${i} of ${n}...`,
            uploadDone: (n) => (n === 1 ? 'Done! Your photo is on the website.' : `Done! ${n} photos are on the website.`),
            uploadPartial: (ok, failed) => `${ok} uploaded, ${failed} could not be uploaded (they may not be photos this browser can read, e.g. some iPhone formats).`,
            uploadFailed: 'Sorry, the upload did not work. Please try again.',
            uploadLimit: 'Too many uploads from this connection. Please try again later.',
            uploadUnavailable: 'Photo uploads are not available right now. Please try again later.',
        },
        hu: {
            sending: 'Küldés...',
            genericError: 'Hoppá! Hiba történt az üzenet küldésekor. Kérlek, próbáld újra.',
            invalidForm: 'Kérjük, töltsd ki helyesen az összes kötelező mezőt.',
            eventLive: 'A találkozó most zajlik.',
            registrationClosed: {
                closed: 'A regisztráció le van zárva.',
                deadline_passed: 'A regisztrációs határidő lejárt.',
                full: 'Az esemény betelt.',
            },
            daysToGo: (n) => `${n} nap van hátra`,
            total: (amount) => `Fizetendő összeg: ${amount}`,
            earlybirdLeft: (days) => (days <= 1 ? 'Az earlybird ma lejár' : `Earlybird · még ${days} nap`),
            earlybirdEnded: 'Az earlybird ajánlat lejárt',
            perPerson: '/ fő',
            viewAllPhotos: (n) => `Mind a(z) ${n} fotó`,
            allPhotos: 'Összes',
            photoCount: (n) => `${n} fotó`,
            galleryEmpty: 'Itt még nincsenek fotók.',
            galleryError: 'Sajnos a galériát nem sikerült betölteni. Kérjük, próbáld újra később.',
            guestPhoto: 'Vendég fotója',
            reported: 'Köszönjük. A fotó addig rejtve marad, amíg meg nem nézzük.',
            reportFailed: 'Sajnos a jelentést nem sikerült elküldeni. Kérjük, próbáld újra.',
            pickedFiles: (n) => `${n} fotó kiválasztva`,
            tooManyFiles: (n) => `Csak az első ${n} fotó kerül feltöltésre. Utána tölthetsz fel továbbiakat.`,
            needPhotos: 'Kérjük, válassz legalább egy fotót.',
            needConsent: 'Kérjük, erősítsd meg, hogy te készítetted a fotókat, és a rajtuk szereplők egyetértenek.',
            uploading: (i, n) => `${i}. fotó feltöltése a(z) ${n} közül...`,
            uploadDone: (n) => (n === 1 ? 'Kész! A fotód felkerült a weboldalra.' : `Kész! ${n} fotó felkerült a weboldalra.`),
            uploadPartial: (ok, failed) => `${ok} feltöltve, ${failed} nem sikerült (lehet, hogy ezt a formátumot a böngésző nem tudja olvasni, pl. egyes iPhone-formátumokat).`,
            uploadFailed: 'Sajnos a feltöltés nem sikerült. Kérjük, próbáld újra.',
            uploadLimit: 'Túl sok feltöltés erről a kapcsolatról. Kérjük, próbáld újra később.',
            uploadUnavailable: 'A fotófeltöltés jelenleg nem érhető el. Kérjük, próbáld újra később.',
        },
    };

    let currentLang = 'en';
    const t = (key) => MESSAGES[currentLang][key];
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

    const formatMoney = (amount, currency = 'HUF') =>
        new Intl.NumberFormat(currentLang === 'hu' ? 'hu-HU' : 'en-GB', {
            style: 'currency',
            currency,
            maximumFractionDigits: 0,
        }).format(amount);

    /* ---------------------------------------------------------------- i18n */

    function applyLanguage(lang) {
        currentLang = SUPPORTED_LANGS.includes(lang) ? lang : 'en';
        document.documentElement.lang = currentLang;

        $$('[data-en]').forEach((el) => {
            const text = el.dataset[currentLang];
            if (text) el.textContent = text;
        });

        $$('.lang-btn').forEach((btn) => {
            btn.setAttribute('aria-pressed', String(btn.dataset.lang === currentLang));
        });

        try {
            localStorage.setItem(LANG_KEY, currentLang);
        } catch {
            /* storage unavailable (private mode etc.) - ignore */
        }

        document.dispatchEvent(new CustomEvent('languagechange'));
    }

    function initialLanguage() {
        try {
            const saved = localStorage.getItem(LANG_KEY);
            if (SUPPORTED_LANGS.includes(saved)) return saved;
        } catch {
            /* ignore */
        }
        return (navigator.language || '').toLowerCase().startsWith('hu') ? 'hu' : 'en';
    }

    function initLanguageSwitcher() {
        $$('.lang-btn').forEach((btn) => btn.addEventListener('click', () => applyLanguage(btn.dataset.lang)));
        const lang = initialLanguage();
        if (lang !== 'en') applyLanguage(lang);
    }

    /* ---------------------------------------------------------- navigation */

    function initNavigation() {
        const nav = $('#nav');
        const toggle = $('#menuToggle');
        const links = $('#navLinks');
        let menuOpen = false;

        const setOpen = (open) => {
            menuOpen = open;
            links.classList.toggle('open', open);
            toggle.setAttribute('aria-expanded', String(open));
        };

        toggle.addEventListener('click', () => setOpen(!menuOpen));
        $$('a', links).forEach((a) => a.addEventListener('click', () => setOpen(false)));
        document.addEventListener('click', (e) => {
            if (menuOpen && !nav.contains(e.target)) setOpen(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && menuOpen) setOpen(false);
        });

        // Highlight the nav link of the section currently in view.
        const navLinks = new Map($$('a[href^="#"]', links).map((a) => [a.getAttribute('href').slice(1), a]));
        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    const link = navLinks.get(entry.target.id);
                    if (link) link.classList.toggle('is-active', entry.isIntersecting);
                });
            },
            { rootMargin: '-45% 0px -50% 0px' },
        );
        navLinks.forEach((_, id) => {
            const section = document.getElementById(id);
            if (section) observer.observe(section);
        });
    }

    /* -------------------------------------------------------- event state */
    // Sets html[data-event-state] to upcoming, live or past; the CSS shows and
    // hides the matching parts of the page, so it changes by itself after the event.

    const countdown = {
        el: null,
        start: NaN,
        end: NaN,
        timer: null,

        init() {
            this.el = $('#countdown');
            if (!this.el) return;
            this.setDates(this.el.dataset.start, this.el.dataset.end);
            document.addEventListener('languagechange', () => this.render());
        },

        setDates(start, end) {
            if (!this.el) return; // only the home page has a countdown
            this.start = Date.parse(start);
            this.end = Date.parse(end);
            if (Number.isNaN(this.end)) this.end = this.start + 24 * 60 * 60 * 1000;
            clearInterval(this.timer);
            this.render();
            if (Date.now() < this.end) this.timer = setInterval(() => this.render(), 60000);
        },

        render() {
            if (Number.isNaN(this.start)) return;
            const now = Date.now();
            const status = $('#whenStatus', this.el);
            const state = now < this.start ? 'upcoming' : now < this.end ? 'live' : 'past';
            document.documentElement.dataset.eventState = state;

            if (state === 'upcoming') {
                status.textContent = t('daysToGo')(Math.ceil((this.start - now) / 86400000));
            } else if (state === 'live') {
                status.textContent = t('eventLive');
            } else {
                status.textContent = '';
                clearInterval(this.timer);
            }
        },
    };

    /* ------------------------------------------------------- pricing card */

    const pricing = {
        card: null,
        until: NaN,
        prices: null, // { adult, child, currency } once known from the backend

        init() {
            this.card = $('#priceCard');
            if (!this.card) return;
            this.until = Date.parse(this.card.dataset.earlybirdUntil);
            document.addEventListener('languagechange', () => this.render());
            this.render();
        },

        update(event) {
            if (!event?.prices) return;
            this.prices = { ...event.prices, currency: event.currency };
            this.until = Date.parse(event.prices.validUntil);
            this.render();
        },

        render() {
            const badge = $('#earlybirdBadge');
            if (!Number.isNaN(this.until)) {
                const daysLeft = Math.ceil((this.until - Date.now()) / 86400000);
                badge.textContent = daysLeft > 0 ? t('earlybirdLeft')(daysLeft) : t('earlybirdEnded');
                badge.classList.toggle('badge--muted', daysLeft <= 0);
            } else if (this.prices) {
                badge.hidden = true; // regular (final) pricing tier
            }

            if (this.prices) {
                $$('[data-price]', this.card).forEach((el) => {
                    const amount = this.prices[el.dataset.price];
                    if (typeof amount === 'number') el.textContent = formatMoney(amount, this.prices.currency);
                });
            }
        },
    };

    /* ------------------------------------------------------------- dialogs */

    function openDialog(dialog) {
        if (dialog.open) return;
        dialog.showModal();
        document.body.classList.add('no-scroll');
    }

    function initDialogs() {
        $$('dialog').forEach((dialog) => {
            dialog.addEventListener('close', () => {
                document.body.classList.remove('no-scroll');
                dialog.dispatchEvent(new CustomEvent('dialogreset'));
            });
            // Clicking the backdrop (the dialog element itself) closes it.
            dialog.addEventListener('click', (e) => {
                if (e.target === dialog) dialog.close();
            });
            $$('[data-close]', dialog).forEach((btn) => btn.addEventListener('click', () => dialog.close()));
        });
    }

    /* ------------------------------------------------------------ gallery */
    // Photos come from assets/data/gallery.json, which `npm run gallery` writes.

    const GALLERY_URL = 'assets/data/gallery.json';
    const FEATURED_LAYOUT = ['gallery-item--feature', '', '', '', ''];
    const PAGE_SIZE = 40;

    // The photos are managed on the admin page and served by /api/gallery. Until some have been added
    // there, the list that came with the website (gallery.json) is shown instead, so the page is never empty.
    let galleryData = null;
    const loadGallery = () => {
        galleryData ??= (async () => {
            try {
                const api = await fetch('/api/gallery', { cache: 'no-cache' });
                if (api.ok) {
                    const data = await api.json();
                    if (data.photos.length) return data;
                }
            } catch {
                /* fall back to the static list */
            }
            const res = await fetch(GALLERY_URL, { cache: 'no-cache' });
            if (!res.ok) throw new Error(`Gallery request failed with ${res.status}`);
            return res.json();
        })();
        return galleryData;
    };

    const albumTitle = (data, id) => {
        const album = data.albums.find((a) => a.id === id);
        return album?.title?.[currentLang] || album?.title?.en || '';
    };
    const captionText = (photo) => (photo.guest ? t('guestPhoto') : photo.caption?.[currentLang] || photo.caption?.en || '');

    function createTile(photo, className, sizes) {
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = className;
        tile.style.setProperty('--w', photo.width);
        tile.style.setProperty('--h', photo.height);
        tile.style.setProperty('--ph', photo.color);

        const img = document.createElement('img');
        img.src = photo.src[480];
        img.srcset = `${photo.src[480]} 480w, ${photo.src[960]} 960w`;
        img.sizes = sizes;
        img.width = photo.width;
        img.height = photo.height;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = captionText(photo);
        img.addEventListener('load', () => tile.classList.add('is-loaded'), { once: true });
        tile.append(img);

        const text = captionText(photo);
        if (text) {
            const caption = document.createElement('span');
            caption.className = 'gallery-caption';
            caption.textContent = text;
            tile.append(caption);
        }
        return tile;
    }

    /** A photo uploaded by a guest, in the same shape as the entries of gallery.json. */
    const guestToPhoto = (p) => ({
        id: `g${p.id}`,
        guest: true,
        guestId: p.id,
        album: p.eventId,
        width: p.width,
        height: p.height,
        color: '#e4e0d6',
        src: { 480: p.thumbUrl, 960: p.thumbUrl, 1920: p.url },
    });

    /** The photo viewer. Works on any list of photos from gallery.json. */
    const lightbox = {
        list: [],
        index: 0,
        onChange: null,
        onClose: null,
        onReport: null,

        init() {
            this.dialog = $('#lightbox');
            if (!this.dialog) return false;
            this.img = $('#lightboxImage');
            this.caption = $('#lightboxCaption');
            this.counter = $('#lightboxCounter');
            this.report = $('#lightboxReport');
            this.report?.addEventListener('click', () => this.onReport?.(this.list[this.index]));

            $$('[data-step]', this.dialog).forEach((btn) =>
                btn.addEventListener('click', () => this.show(this.index + Number(btn.dataset.step))),
            );
            this.dialog.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowLeft') this.show(this.index - 1);
                if (e.key === 'ArrowRight') this.show(this.index + 1);
            });
            // Clicking empty space around the photo closes the viewer.
            this.dialog.addEventListener('click', (e) => {
                if (e.target === this.dialog || e.target.classList.contains('lightbox-figure')) this.dialog.close();
            });
            this.dialog.addEventListener('close', () => this.onClose?.());

            // Swipe left/right on touch screens.
            let startX = null;
            this.img.addEventListener('pointerdown', (e) => {
                startX = e.clientX;
            });
            this.img.addEventListener('pointerup', (e) => {
                if (startX === null) return;
                const dx = e.clientX - startX;
                startX = null;
                if (Math.abs(dx) > 40) this.show(this.index + (dx < 0 ? 1 : -1));
            });

            document.addEventListener('languagechange', () => {
                if (this.dialog.open) this.show(this.index);
            });
            return true;
        },

        open(list, index) {
            this.list = list;
            this.show(index);
            openDialog(this.dialog);
        },

        show(i) {
            const { list } = this;
            if (!list.length) return;
            this.index = (i + list.length) % list.length;
            const photo = list[this.index];
            this.img.width = photo.width;
            this.img.height = photo.height;
            this.img.src = photo.src[1920];
            this.img.alt = captionText(photo);
            this.caption.textContent = captionText(photo);
            this.counter.textContent = `${this.index + 1} / ${list.length}`;
            if (this.report) {
                this.report.hidden = !photo.guest;
                this.report.disabled = false;
            }
            this.img.classList.remove('is-entering');
            void this.img.offsetWidth;
            this.img.classList.add('is-entering');
            // Warm the cache for the neighbours.
            [this.index - 1, this.index + 1].forEach((n) => {
                new Image().src = list[(n + list.length) % list.length].src[1920];
            });
            this.onChange?.(photo);
        },
    };

    /** Homepage: up to five photos (those with a "featured" position first, then the newest). */
    async function initFeaturedGallery() {
        const grid = $('#galleryGrid');
        if (!grid) return;
        const viewAll = $('#galleryViewAll');

        let data;
        try {
            data = await loadGallery();
        } catch (err) {
            console.error(err);
            grid.closest('section').hidden = true;
            return;
        }

        const featured = data.photos
            .filter((p) => typeof p.featured === 'number')
            .sort((a, b) => a.featured - b.featured);
        const rest = data.photos.filter((p) => typeof p.featured !== 'number');
        const shown = [...featured, ...rest].slice(0, FEATURED_LAYOUT.length);

        const render = () => {
            grid.replaceChildren(
                ...shown.map((photo, i) => {
                    const tile = createTile(
                        photo,
                        `gallery-item ${FEATURED_LAYOUT[i]}`.trim(),
                        i === 0 ? '(max-width: 860px) 100vw, 50vw' : '(max-width: 860px) 50vw, 25vw',
                    );
                    tile.addEventListener('click', () => lightbox.open(shown, i));
                    return tile;
                }),
            );
            if (viewAll) {
                viewAll.hidden = data.photos.length <= shown.length;
                viewAll.textContent = t('viewAllPhotos')(data.photos.length);
            }
        };
        render();
        document.addEventListener('languagechange', render);
    }

    /** gallery.html: every photo, filterable by album, loaded in batches while scrolling. */
    async function initPhotoWall() {
        const wall = $('#photoWall');
        if (!wall) return;
        const filters = $('#albumFilters');
        const count = $('#galleryCount');
        const sentinel = $('#wallSentinel');
        const status = $('#wallStatus');

        let data;
        try {
            data = await loadGallery();
        } catch (err) {
            console.error(err);
            status.textContent = t('galleryError');
            status.hidden = false;
            return;
        }

        // Guest photos are optional: when the API is not there the curated gallery still works.
        let photos = data.photos;
        let albums = data.albums;
        const loadGuests = async () => {
            try {
                const [photoRes, eventRes] = await Promise.all([fetch('/api/photos', { cache: 'no-cache' }), fetch('/api/photos/events', { cache: 'no-cache' })]);
                if (!photoRes.ok) return;
                const guests = (await photoRes.json()).photos.map(guestToPhoto);
                const events = eventRes.ok ? (await eventRes.json()).events : [];
                albums = [...data.albums];
                for (const g of guests) {
                    if (albums.some((a) => a.id === g.album)) continue;
                    const known = events.find((e) => e.id === g.album);
                    albums.push({ id: g.album, title: known?.name ?? { en: g.album } });
                }
                photos = [...data.photos, ...guests];
                if (events.length) $('#uploadActions').hidden = false;
            } catch {
                /* keep the curated photos */
            }
        };
        await loadGuests();

        const params = new URLSearchParams(location.search);
        let album = albums.some((a) => a.id === params.get('album')) ? params.get('album') : 'all';
        let list = [];
        let rendered = 0;

        const appendBatch = () => {
            const next = list.slice(rendered, rendered + PAGE_SIZE);
            const offset = rendered;
            wall.append(
                ...next.map((photo, i) => {
                    const tile = createTile(photo, 'photo-tile', '(max-width: 600px) 50vw, 360px');
                    tile.addEventListener('click', () => lightbox.open(list, offset + i));
                    return tile;
                }),
            );
            rendered += next.length;
            sentinel.hidden = rendered >= list.length;
        };

        const renderFilters = () => {
            const counts = Object.fromEntries(albums.map((a) => [a.id, 0]));
            photos.forEach((p) => {
                counts[p.album] = (counts[p.album] || 0) + 1;
            });
            const options = [
                ['all', t('allPhotos'), photos.length],
                ...albums.filter((a) => counts[a.id]).map((a) => [a.id, albumTitle({ albums }, a.id), counts[a.id]]),
            ];
            filters.hidden = options.length <= 2; // "All" plus a single album: no need to filter
            filters.replaceChildren(
                ...options.map(([id, label, n]) => {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'chip';
                    chip.setAttribute('aria-pressed', String(id === album));
                    chip.textContent = `${label} `;
                    const small = document.createElement('small');
                    small.textContent = n;
                    chip.append(small);
                    chip.addEventListener('click', () => {
                        album = id;
                        const url = new URL(location.href);
                        if (id === 'all') url.searchParams.delete('album');
                        else url.searchParams.set('album', id);
                        history.replaceState(null, '', url);
                        render();
                    });
                    return chip;
                }),
            );
        };

        const render = ({ keepCount = false } = {}) => {
            const keep = keepCount ? rendered : 0;
            list = album === 'all' ? photos : photos.filter((p) => p.album === album);
            count.textContent = t('photoCount')(list.length);
            status.textContent = list.length ? '' : t('galleryEmpty');
            status.hidden = list.length > 0;
            renderFilters();
            wall.replaceChildren();
            rendered = 0;
            do appendBatch();
            while (rendered < keep && rendered < list.length);
        };

        render();
        document.addEventListener('languagechange', () => render({ keepCount: true }));

        new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting) && rendered < list.length) appendBatch();
            },
            { rootMargin: '1200px 0px' },
        ).observe(sentinel);

        // Photos added by guests (see initUpload) and reports from the viewer.
        const notice = $('#wallNotice');
        const tell = (message) => {
            notice.textContent = message;
            notice.hidden = !message;
        };
        document.addEventListener('guestphotosadded', async () => {
            await loadGuests();
            render({ keepCount: true });
        });
        lightbox.onReport = async (photo) => {
            lightbox.report.disabled = true;
            try {
                const response = await fetch(`/api/photos/${photo.guestId}/report`, { method: 'POST' });
                if (!response.ok) throw new Error(`Report failed with ${response.status}`);
            } catch (err) {
                console.error(err);
                lightbox.report.disabled = false;
                tell(t('reportFailed'));
                return;
            }
            photos = photos.filter((p) => p !== photo);
            lightbox.dialog.close();
            render({ keepCount: true });
            tell(t('reported'));
        };

        // Shareable links to a single photo: gallery.html#photo-<id>
        lightbox.onChange = (photo) => history.replaceState(null, '', `${location.pathname}${location.search}#photo-${photo.id}`);
        lightbox.onClose = () => history.replaceState(null, '', `${location.pathname}${location.search}`);
        const linked = location.hash.startsWith('#photo-') ? list.findIndex((p) => `#photo-${p.id}` === location.hash) : -1;
        if (linked >= 0) lightbox.open(list, linked);
    }

    /* ------------------------------------------------------- guest uploads */

    const MAX_UPLOADS = 15;

    /** Draws the picture smaller on a canvas. The result is a fresh JPEG without camera data (no GPS location). */
    async function shrinkToJpeg(file, maxSide, quality) {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
        context.drawImage(bitmap, 0, 0, width, height);
        bitmap.close?.();
        const toBlob = (q) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
        let blob = await toBlob(quality);
        if (blob && blob.size > 2_300_000) blob = await toBlob(0.6);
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

    function initUpload() {
        const dialog = $('#uploadModal');
        const open = $('#openUpload');
        if (!dialog || !open) return;
        const form = $('#uploadForm');
        const select = $('#uploadEvent');
        const files = $('#uploadFiles');
        const picked = $('#uploadPicked');
        const errorBox = $('#uploadError');
        const status = $('#uploadStatus');
        const progress = $('#uploadProgress');
        const submit = $('#uploadSubmit');

        const fillEvents = async () => {
            try {
                const response = await fetch('/api/photos/events', { cache: 'no-cache' });
                const { events } = await response.json();
                const wanted = new URLSearchParams(location.search).get('album');
                select.replaceChildren(
                    ...events.map((e) => {
                        const option = document.createElement('option');
                        option.value = e.id;
                        option.textContent = e.name?.[currentLang] || e.name?.en || e.id;
                        option.selected = wanted ? e.id === wanted : e.current;
                        return option;
                    }),
                );
            } catch {
                /* the upload will report the problem */
            }
        };

        open.addEventListener('click', async () => {
            errorBox.textContent = '';
            status.textContent = '';
            progress.hidden = true;
            await fillEvents();
            openDialog(dialog);
        });
        files.addEventListener('change', () => {
            const n = files.files.length;
            picked.textContent = !n ? '' : n > MAX_UPLOADS ? `${t('pickedFiles')(n)}. ${t('tooManyFiles')(MAX_UPLOADS)}` : t('pickedFiles')(n);
        });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            errorBox.textContent = '';
            const chosen = [...files.files].slice(0, MAX_UPLOADS);
            if (!chosen.length) return void (errorBox.textContent = t('needPhotos'));
            if (!$('#uploadConsent').checked) return void (errorBox.textContent = t('needConsent'));

            submit.disabled = true;
            progress.hidden = false;
            progress.max = chosen.length;
            progress.value = 0;
            let uploaded = 0;
            let failed = 0;
            let fatal = '';

            for (const [i, file] of chosen.entries()) {
                status.textContent = t('uploading')(i + 1, chosen.length);
                try {
                    const [full, thumb] = await Promise.all([shrinkToJpeg(file, 2000, 0.85), shrinkToJpeg(file, 600, 0.8)]);
                    const response = await fetch('/api/photos', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            eventId: select.value,
                            consent: true,
                            website: $('#uploadWebsite').value,
                            full: await blobToBase64(full),
                            thumb: await blobToBase64(thumb),
                        }),
                    });
                    if (response.status === 429) throw Object.assign(new Error(t('uploadLimit')), { fatal: true });
                    if (response.status === 503) throw Object.assign(new Error(t('uploadUnavailable')), { fatal: true });
                    if (!response.ok) throw new Error(`Upload failed with ${response.status}`);
                    uploaded++;
                } catch (err) {
                    console.error(err);
                    failed++;
                    if (err.fatal) {
                        fatal = err.message;
                        break;
                    }
                }
                progress.value = i + 1;
            }

            submit.disabled = false;
            progress.hidden = true;
            if (uploaded) {
                files.value = '';
                picked.textContent = '';
                $('#uploadConsent').checked = false;
                document.dispatchEvent(new CustomEvent('guestphotosadded'));
            }
            if (fatal) errorBox.textContent = fatal;
            else if (!uploaded) errorBox.textContent = t('uploadFailed');
            status.textContent = !uploaded ? '' : failed ? t('uploadPartial')(uploaded, failed) : t('uploadDone')(uploaded);
        });
    }

    function initGallery() {
        initUpload();
        if (!lightbox.init()) return;
        initFeaturedGallery();
        initPhotoWall();
    }

    /* ---------------------------------------------------------------- map */

    function initMap() {
        const button = $('#showMap');
        const wrapper = $('#mapWrapper');
        if (!button || !wrapper) return;

        button.addEventListener('click', () => {
            if (!wrapper.firstChild) {
                const iframe = document.createElement('iframe');
                iframe.src = wrapper.dataset.src;
                iframe.title = 'Map of the event location';
                iframe.loading = 'lazy';
                iframe.referrerPolicy = 'no-referrer-when-downgrade';
                iframe.allowFullscreen = true;
                wrapper.append(iframe);
            }
            const show = wrapper.hidden;
            wrapper.hidden = !show;
            button.setAttribute('aria-expanded', String(show));
        });
    }

    /* --------------------------------------------------------------- forms */

    /** Thrown when the backend replied with a validation error the user should see. */
    class UserFacingError extends Error {}

    async function postJson(url, data) {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ ...data, lang: currentLang }),
        });
        const body = await response.json().catch(() => ({}));
        if (response.ok) return body;
        if (response.status === 400 || response.status === 409 || response.status === 429) {
            throw new UserFacingError(body.error || t('genericError'));
        }
        throw new Error(`Request failed with ${response.status}`);
    }

    /**
     * Wires a form: client-side validation, loading state, error display and a
     * success panel (the `.success-message` next to the form). Returns a reset
     * function that brings the form back.
     */
    function setupForm(form, submit) {
        const container = form.parentElement;
        const button = $('[type="submit"]', form);
        const errorBox = $('.form-error', form);
        const success = $('.success-message', container);

        const restoreButton = () => {
            button.disabled = false;
            button.textContent = button.dataset[currentLang];
        };

        const reset = () => {
            form.reset();
            form.hidden = false;
            success.hidden = true;
            errorBox.textContent = '';
            restoreButton();
        };

        $('[data-reset]', container)?.addEventListener('click', () => {
            reset();
            $('input', form)?.focus();
        });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            errorBox.textContent = '';

            if (!form.checkValidity()) {
                errorBox.textContent = t('invalidForm');
                $(':invalid', form)?.focus();
                return;
            }

            button.disabled = true;
            button.textContent = t('sending');

            try {
                await submit(Object.fromEntries(new FormData(form)));
                form.hidden = true;
                success.hidden = false;
            } catch (err) {
                errorBox.textContent = err instanceof UserFacingError ? err.message : t('genericError');
            } finally {
                restoreButton();
            }
        });

        return reset;
    }

    function initContactForm(backendReady) {
        const form = $('#contactForm');
        if (!form) return;

        setupForm(form, async (data) => {
            const backend = await backendReady;
            if (backend.available) return postJson(form.dataset.api, data);

            // Static hosting fallback: Formspree.
            if (data.website) return; // honeypot
            const formspreeData = new FormData();
            formspreeData.append('name', data.name);
            formspreeData.append('email', data.email);
            formspreeData.append('_subject', data.subject);
            formspreeData.append('message', data.message);
            const response = await fetch(form.action, {
                method: 'POST',
                body: formspreeData,
                headers: { Accept: 'application/json' },
            });
            if (!response.ok) throw new Error('Formspree submission failed');
        });
    }

    function initRegistration(backend) {
        const dialog = $('#registerModal');
        const form = $('#registerForm');
        if (!dialog || !form) return;
        const totalEl = $('.registration-total', dialog);

        // Without a backend (or once registration closes) the buttons keep linking to Google Forms.
        if (!backend.available || !backend.event?.registrationOpen) return;

        $$('.js-register').forEach((button) =>
            button.addEventListener('click', (e) => {
                e.preventDefault();
                openDialog(dialog);
                $('input', form)?.focus();
            }),
        );

        const reset = setupForm(form, async (data) => {
            const result = await postJson(form.dataset.api, data);
            totalEl.textContent =
                typeof result?.totalFee === 'number' ? t('total')(formatMoney(result.totalFee, result.currency)) : '';
        });
        dialog.addEventListener('dialogreset', () => {
            reset();
            totalEl.textContent = '';
        });
    }

    /* ---------------------------------------------------- event from the API */
    // The admin page (/admin.html) edits the event; this fills the page from /api/event.
    // Without the backend the text written in index.html stays as it is.

    const EVENT_TZ = 'Europe/Budapest';

    function eventDates(startsAt, endsAt) {
        const part = (ms, options, locale = 'en-GB') =>
            new Intl.DateTimeFormat(locale, { timeZone: EVENT_TZ, ...options }).format(new Date(ms));
        const start = Date.parse(startsAt);
        const last = Date.parse(endsAt) - 60_000; // an event ending at midnight ends the day before
        const startDay = part(start, { day: 'numeric' });
        const lastDay = part(last, { day: 'numeric' });
        const sameMonth = part(start, { month: 'numeric', year: 'numeric' }) === part(last, { month: 'numeric', year: 'numeric' });
        const month = (locale) =>
            sameMonth
                ? part(start, { month: 'long', year: 'numeric' }, locale)
                : `${part(start, { month: 'short' }, locale)} – ${part(last, { month: 'short', year: 'numeric' }, locale)}`;
        return {
            day: startDay === lastDay && sameMonth ? startDay : `${startDay}–${lastDay}`,
            month: { en: month('en-GB'), hu: month('hu-HU') },
        };
    }

    function renderEvent(event) {
        // Only the home page has the event block; other pages share this script.
        if (!event?.id || !$('.when-day')) return;

        const title = $('.when-title');
        if (title && event.name?.en) {
            title.dataset.en = event.name.en;
            title.dataset.hu = event.name.hu || event.name.en;
            title.textContent = title.dataset[currentLang];
        }

        const dates = event.startsAt && event.endsAt ? eventDates(event.startsAt, event.endsAt) : null;
        if (dates) {
            $('.when-day').textContent = dates.day;
            const month = $('.when-month');
            month.dataset.en = dates.month.en;
            month.dataset.hu = dates.month.hu;
            month.textContent = dates.month[currentLang];
        }

        if (event.location) $('.when-place').textContent = event.location;

        if (event.mapQuery) {
            const query = encodeURIComponent(event.mapQuery);
            const link = $('[data-maps-link]');
            if (link) link.href = `https://www.google.com/maps/search/?api=1&query=${query}`;
            const wrapper = $('#mapWrapper');
            if (wrapper) {
                wrapper.dataset.src = `https://www.google.com/maps?q=${query}&output=embed`;
                wrapper.replaceChildren(); // reload the map for this place if it was already open
            }
        }

        $$('.js-register').forEach((a) => {
            if (event.registrationUrl) a.href = event.registrationUrl;
        });
        $$('[data-facebook]').forEach((a) => {
            if (event.facebookUrl) a.href = event.facebookUrl;
            a.closest('li')?.toggleAttribute('hidden', !event.facebookUrl);
            if (!a.closest('li')) a.toggleAttribute('hidden', !event.facebookUrl);
        });

        // Registration closed (by the organisers, the deadline or a full event): say so instead of offering the buttons.
        const closed = event.registrationOpen === false;
        document.documentElement.dataset.registration = closed ? 'closed' : 'open';
        const note = $('#regNote');
        if (note) {
            note.hidden = !closed;
            note.textContent = closed ? t('registrationClosed')[event.registrationClosedReason] || t('registrationClosed').closed : '';
        }
        document.addEventListener('languagechange', () => {
            if (note && closed) note.textContent = t('registrationClosed')[event.registrationClosedReason] || t('registrationClosed').closed;
        });
    }

    /* ------------------------------------------------------------- backend */

    /** Detects whether the API is available (it isn't on GitHub Pages). */
    async function detectBackend() {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        try {
            const response = await fetch('/api/event', {
                headers: { Accept: 'application/json' },
                signal: controller.signal,
            });
            const type = response.headers.get('content-type') || '';
            if (!response.ok || !type.includes('application/json')) return { available: false };
            return { available: true, event: await response.json() };
        } catch {
            return { available: false };
        } finally {
            clearTimeout(timeout);
        }
    }

    /* ---------------------------------------------------------------- boot */

    async function main() {
        $('#year').textContent = new Date().getFullYear();

        initLanguageSwitcher();
        initNavigation();
        countdown.init();
        pricing.init();
        initDialogs();
        initGallery();
        initMap();

        const backendReady = detectBackend();
        initContactForm(backendReady);

        const backend = await backendReady;
        renderEvent(backend.event);
        if (!$('#countdown')) return; // the rest is for the home page only
        if (backend.event?.startsAt) countdown.setDates(backend.event.startsAt, backend.event.endsAt);
        pricing.update(backend.event);
        initRegistration(backend);
    }

    main();
})();
