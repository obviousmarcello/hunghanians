import fs from 'node:fs';

/**
 * Event settings are edited on the admin page (/admin.html) and kept in the
 * database. server/event.json is the built-in event that is used until one has
 * been saved there (and whenever the database cannot be reached).
 *
 * - registration.closesAt: defaults to the event start when omitted.
 * - registration.capacity: maximum number of people (adults + children + infants), or null.
 * - pricing: tiers in chronological order; each applies until its `until`
 *   timestamp, and the last tier (without `until`) applies afterwards.
 */
export function loadEvent(file) {
    const event = JSON.parse(fs.readFileSync(file, 'utf8'));
    validateEvent(event);
    return event;
}

function validateEvent(event) {
    const problems = [];
    if (!event.id) problems.push('id is required');
    if (Number.isNaN(Date.parse(event.startsAt))) problems.push('startsAt must be an ISO date');
    if (Number.isNaN(Date.parse(event.endsAt))) problems.push('endsAt must be an ISO date');
    if (!Array.isArray(event.pricing) || event.pricing.length === 0) problems.push('pricing needs at least one tier');
    if (event.pricing?.at(-1)?.until) problems.push('the last pricing tier must not have an "until" date');
    if (problems.length) throw new Error(`Invalid event config: ${problems.join('; ')}`);
}

export function priceTier(event, now = new Date()) {
    return event.pricing.find((tier) => !tier.until || now <= new Date(tier.until));
}

export function calculateFee(event, { adults, children, infants }, now = new Date()) {
    const tier = priceTier(event, now);
    return adults * tier.adult + children * tier.child + infants * (tier.infant ?? 0);
}

export function registrationClosesAt(event) {
    return new Date(event.registration?.closesAt ?? event.startsAt);
}

/** Returns null when registration is open, or a reason code when it is not. */
export function registrationClosedReason(event, headcount, now = new Date()) {
    if (!event.registration?.open) return 'closed';
    if (now >= registrationClosesAt(event)) return 'deadline_passed';
    const capacity = event.registration.capacity;
    if (capacity != null && headcount >= capacity) return 'full';
    return null;
}

/** The public view of the event returned by GET /api/event. */
export function publicEvent(event, headcount, now = new Date()) {
    const tier = priceTier(event, now);
    const closedReason = registrationClosedReason(event, headcount, now);
    const capacity = event.registration?.capacity ?? null;
    return {
        id: event.id,
        name: event.name,
        location: event.location,
        mapQuery: event.mapQuery ?? null,
        registrationUrl: event.registrationUrl ?? null,
        facebookUrl: event.facebookUrl ?? null,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        currency: event.currency,
        prices: { adult: tier.adult, child: tier.child, infant: tier.infant ?? 0, validUntil: tier.until ?? null },
        registrationOpen: closedReason === null,
        registrationClosedReason: closedReason,
        registrationClosesAt: registrationClosesAt(event).toISOString(),
        spotsLeft: capacity == null ? null : Math.max(0, capacity - headcount),
    };
}

/**
 * Returns an async function that resolves the event the website currently shows:
 * the one marked as current in the database, or the built-in one from event.json.
 */
export function createEventSource({ db, fallback }) {
    return async () => {
        try {
            return (await db.getCurrentEvent()) ?? fallback;
        } catch {
            // Database unavailable: keep the site working with the built-in event.
            return fallback;
        }
    };
}

const SLUG = /^[a-z0-9][a-z0-9-]{2,59}$/;

const isoDate = (value) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

const cleanUrl = (value, errors, field) => {
    if (value == null || value === '') return null;
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && value.length <= 500) return url.toString();
    } catch {
        /* fall through */
    }
    errors[field] = 'Must be a full https:// link.';
    return null;
};

const wholeNumber = (value, { min = 0, max = 10_000_000 } = {}) => {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/**
 * Validates the event sent from the admin page. Only known fields are kept and
 * dates are normalised to ISO 8601 (UTC). Returns { value, errors }.
 */
export function validateEventInput(input, id) {
    const errors = {};
    const body = input && typeof input === 'object' ? input : {};

    if (!SLUG.test(id ?? '')) errors.id = 'Use 3-60 lowercase letters, numbers and dashes (for example get-together-2027).';

    const name = { en: cleanText(body.name?.en, 120), hu: cleanText(body.name?.hu, 120) };
    if (!name.en) errors.nameEn = 'Enter the event name in English.';
    if (!name.hu) errors.nameHu = 'Enter the event name in Hungarian.';

    const location = cleanText(body.location, 200);
    if (!location) errors.location = 'Enter the place.';

    const startsAt = isoDate(body.startsAt);
    const endsAt = isoDate(body.endsAt);
    if (!startsAt) errors.startsAt = 'Enter the start date and time.';
    if (!endsAt) errors.endsAt = 'Enter the end date and time.';
    if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) errors.endsAt = 'The end must be after the start.';

    const currency = cleanText(body.currency || 'HUF', 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) errors.currency = 'Use a 3-letter currency code, for example HUF.';

    const closesAt = body.registration?.closesAt ? isoDate(body.registration.closesAt) : null;
    if (body.registration?.closesAt && !closesAt) errors.closesAt = 'Enter a valid date and time, or leave it empty.';

    const capacityRaw = body.registration?.capacity;
    const capacity = capacityRaw == null || capacityRaw === '' ? null : wholeNumber(capacityRaw, { min: 1, max: 100_000 });
    if (capacityRaw != null && capacityRaw !== '' && capacity === null) errors.capacity = 'Enter a whole number, or leave it empty for no limit.';

    const tiersIn = Array.isArray(body.pricing) ? body.pricing : [];
    if (tiersIn.length < 1 || tiersIn.length > 6) errors.pricing = 'Add between 1 and 6 prices.';
    const pricing = [];
    tiersIn.slice(0, 6).forEach((tier, i) => {
        const last = i === tiersIn.length - 1;
        const adult = wholeNumber(tier?.adult);
        const child = wholeNumber(tier?.child);
        const infant = wholeNumber(tier?.infant ?? 0);
        if (adult === null || child === null || infant === null) {
            errors.pricing = 'Prices must be whole numbers (0 or more).';
            return;
        }
        const entry = { adult, child, infant };
        if (!last) {
            const until = isoDate(tier?.until);
            const before = pricing.at(-1)?.until;
            if (!until) errors.pricing = 'Every price except the last needs an "until" date.';
            else if (before && Date.parse(until) <= Date.parse(before)) errors.pricing = 'The "until" dates must be in order.';
            else entry.until = until;
        }
        pricing.push(entry);
    });

    const registrationUrl = cleanUrl(body.registrationUrl, errors, 'registrationUrl');
    const facebookUrl = cleanUrl(body.facebookUrl, errors, 'facebookUrl');
    const mapQuery = cleanText(body.mapQuery, 200) || null;

    const value = {
        id,
        name,
        location,
        mapQuery,
        startsAt,
        endsAt,
        currency,
        registration: { open: body.registration?.open === true, closesAt, capacity },
        pricing,
        registrationUrl,
        facebookUrl,
    };
    return { value, errors };
}
