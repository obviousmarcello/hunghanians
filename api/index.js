// Vercel entry point: the whole Express API runs as one serverless function.
// The static site is served from the CDN (see scripts/vercel-build.mjs and vercel.json).
import { waitUntil } from '@vercel/functions';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { loadEvent } from '../server/event.js';
import { createMailer } from '../server/mailer.js';
import { createResilientStorage, openStorage } from '../server/storage/index.js';

const config = loadConfig();
const event = loadEvent(config.eventConfigPath);

// A function may be frozen as soon as it has answered, so keep it alive until emails are sent.
const mailer = createMailer(config.smtp);
const send = mailer.send;
mailer.send = (mail) => {
    const sending = Promise.resolve(send(mail));
    waitUntil(sending.catch(() => {}));
    return sending;
};

const db = createResilientStorage(() => openStorage(config.database), {
    delaysMs: [500, 1_500, 4_000],
    configError: config.database.client === 'invalid' ? config.database.error : undefined,
});
const app = createApp({ config, db, event, mailer });

let starting;

export default async function handler(req, res) {
    if (!db.ready) {
        // Connect on the first request (and again after a failure). Timers do not run between
        // requests on a serverless function, so wait for the connection instead of retrying in the background.
        starting ??= db.start();
        await Promise.race([starting, new Promise((resolve) => setTimeout(resolve, 6_000))]);
    }
    return app(req, res);
}
