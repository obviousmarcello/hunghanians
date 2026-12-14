// Vercel build step: copies the public part of the site into public/ so the CDN serves it.
// Server code, photo originals, tests and data never end up there.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const entry of ['index.html', 'gallery.html', 'privacy.html', 'admin.html', 'ghana_hungary_event.html', 'assets']) {
    fs.cpSync(path.join(root, entry), path.join(out, entry), { recursive: true });
}
console.log(`Copied the site to ${path.relative(root, out)}/`);
