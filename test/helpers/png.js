'use strict';

// Enough PNG parsing to answer "did this screenshot actually render?"
// without adding an image dependency. A non-empty file proves nothing —
// a blank white page also writes a valid PNG.

const zlib = require('zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readChunks(buffer) {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error('not a PNG: bad signature');
  }
  const chunks = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length; // length + type + data + crc
    if (type === 'IEND') break;
  }
  return chunks;
}

// inspectPng returns the declared dimensions plus a crude but honest
// measure of visual variety: how many distinct byte values appear in the
// decompressed pixel stream. A solid-colour render lands in the low
// tens; a page with text and images lands in the hundreds.
function inspectPng(buffer) {
  const chunks = readChunks(buffer);

  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr) throw new Error('not a PNG: no IHDR');
  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);

  const idat = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
  if (idat.length === 0) throw new Error('PNG has no image data');
  const raw = zlib.inflateSync(idat);

  const seen = new Uint8Array(256);
  for (let i = 0; i < raw.length; i += 1) seen[raw[i]] = 1;
  const distinctBytes = seen.reduce((sum, v) => sum + v, 0);

  return {
    width,
    height,
    distinctBytes,
    rawLength: raw.length,
    compressedLength: idat.length,
  };
}

module.exports = { inspectPng };
