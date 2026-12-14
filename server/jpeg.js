/**
 * Minimal JPEG handling for guest uploads, without an image library.
 *
 * `cleanJpeg` checks that a buffer is a baseline/progressive JPEG with sane dimensions and
 * removes metadata segments (EXIF with the GPS position, XMP, comments, ...) so the
 * server never publishes a location, even if a client skipped the cleanup in the browser.
 * It returns the cleaned buffer and the image size, or throws a `JpegError`.
 */
export class JpegError extends Error {}

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

export function cleanJpeg(buffer, { maxSide = 6000 } = {}) {
    if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
        throw new JpegError('Not a JPEG image.');
    }
    const kept = [buffer.subarray(0, 2)];
    let pos = 2;
    let width = 0;
    let height = 0;
    let sawScan = false;

    while (pos < buffer.length) {
        if (buffer[pos] !== 0xff) throw new JpegError('Damaged JPEG image.');
        while (buffer[pos] === 0xff) pos++; // fill bytes
        const marker = buffer[pos++];
        if (marker === undefined) throw new JpegError('Damaged JPEG image.');

        if (marker === 0xd9) break; // EOI
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            kept.push(Buffer.from([0xff, marker]));
            continue; // markers without a length
        }
        if (pos + 2 > buffer.length) throw new JpegError('Damaged JPEG image.');
        const length = buffer.readUInt16BE(pos);
        if (length < 2 || pos + length > buffer.length) throw new JpegError('Damaged JPEG image.');
        const segment = buffer.subarray(pos - 2, pos + length);

        if (SOF.has(marker)) {
            if (length < 8) throw new JpegError('Damaged JPEG image.');
            height = buffer.readUInt16BE(pos + 3);
            width = buffer.readUInt16BE(pos + 5);
        }
        // Keep what is needed to draw the picture. Drop APP1-APP15 (EXIF, XMP, ICC is
        // APP2 and is dropped too, which only affects exotic colour profiles) and comments.
        const droppable = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
        if (!droppable) kept.push(segment);
        pos += length;

        if (marker === 0xda) {
            // Start of scan: the compressed data follows up to the final EOI marker.
            sawScan = true;
            const end = buffer.lastIndexOf(Buffer.from([0xff, 0xd9]));
            if (end < pos) throw new JpegError('Damaged JPEG image.');
            kept.push(buffer.subarray(pos, end), Buffer.from([0xff, 0xd9]));
            pos = buffer.length;
            break;
        }
    }
    if (!sawScan || !width || !height) throw new JpegError('Damaged JPEG image.');
    if (width > maxSide || height > maxSide) throw new JpegError('The image is too large.');
    return { buffer: Buffer.concat(kept), width, height };
}
