import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Where uploaded guest photos are kept. Two implementations share one small interface:
 *
 *   put(key, buffer, contentType)  stores a file
 *   remove(keys)                   deletes files (missing files are not an error)
 *   url(key)                       the public address of a file
 *   usage()                        { files, bytes } or null when unknown
 *
 * Supabase Storage is used when SUPABASE_URL and SUPABASE_SERVICE_KEY are set (production).
 * Otherwise files go to a folder on disk (local development and tests).
 */

/** Keys look like `get-together-2026/ab12cd34.jpg`; anything else is refused. */
const KEY = /^[a-z0-9][a-z0-9-]{2,59}\/[a-z0-9]{8,40}(?:-t)?\.jpg$/;

function checkKey(key) {
    if (!KEY.test(key)) throw new Error('Invalid photo key.');
    return key;
}

export function createDiskPhotoStore({ dir, urlPrefix = '/api/photos/files' }) {
    const resolve = (key) => path.join(dir, ...checkKey(key).split('/'));
    return {
        kind: 'disk',
        dir,
        async put(key, buffer) {
            const file = resolve(key);
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, buffer);
        },
        async remove(keys) {
            await Promise.all(keys.map((key) => fs.rm(resolve(key), { force: true })));
        },
        url: (key) => `${urlPrefix}/${checkKey(key)}`,
        async read(key) {
            return fs.readFile(resolve(key));
        },
        async usage() {
            return null;
        },
    };
}

export function createSupabasePhotoStore({ url, serviceKey, bucket = 'event-photos', fetchImpl = fetch }) {
    const base = url.replace(/\/+$/, '');
    const headers = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
    const encode = (key) => checkKey(key).split('/').map(encodeURIComponent).join('/');
    return {
        kind: 'supabase',
        async put(key, buffer, contentType = 'image/jpeg') {
            const response = await fetchImpl(`${base}/storage/v1/object/${bucket}/${encode(key)}`, {
                method: 'POST',
                headers: { ...headers, 'Content-Type': contentType, 'Cache-Control': 'max-age=31536000', 'x-upsert': 'false' },
                body: buffer,
            });
            if (!response.ok) throw new Error(`Photo storage refused the upload (${response.status}).`);
        },
        async remove(keys) {
            if (!keys.length) return;
            const response = await fetchImpl(`${base}/storage/v1/object/${bucket}`, {
                method: 'DELETE',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify({ prefixes: keys.map(checkKey) }),
            });
            if (!response.ok) throw new Error(`Photo storage refused the delete (${response.status}).`);
        },
        // The bucket is public, so files are served straight from Supabase's CDN.
        url: (key) => `${base}/storage/v1/object/public/${bucket}/${encode(key)}`,
        async usage() {
            return null;
        },
    };
}

export function createPhotoStore(config, { fetchImpl } = {}) {
    if (config.supabaseUrl && config.supabaseServiceKey) {
        return createSupabasePhotoStore({ url: config.supabaseUrl, serviceKey: config.supabaseServiceKey, fetchImpl });
    }
    return createDiskPhotoStore({ dir: config.photoDir });
}
