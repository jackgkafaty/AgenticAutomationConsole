// Renders the app's brand mark (public/favicon.svg) into the PNG icons PWAs need.
// Run with `npm run icons`. Uses only Node built-ins.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUTPUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const ACCENT = [0x1f, 0x23, 0x28];
const GLYPH = [0xff, 0xff, 0xff];
// Same geometry as favicon.svg (32-unit view box): a prompt chevron and an underscore, stroke width 2.6.
const SEGMENTS = [
  [9, 21.5, 14, 16],
  [14, 16, 9, 10.5],
  [16.5, 21.5, 23, 21.5],
];
const HALF_STROKE = 1.3;
const SUPERSAMPLE = 4;

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, rgba) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distanceToSegment(x, y, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function insideRoundedSquare(x, y, radius) {
  const cx = Math.min(Math.max(x, radius), 32 - radius);
  const cy = Math.min(Math.max(y, radius), 32 - radius);
  return Math.hypot(x - cx, y - cy) <= radius;
}

/** `radius: null` fills the whole square, as maskable and Apple touch icons require. */
function render(size, { radius, glyphScale }) {
  const pixels = Buffer.alloc(size * size * 4);
  const unit = 32 / size;
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let covered = 0;
      let glyph = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const x = (px + (sx + 0.5) / SUPERSAMPLE) * unit;
          const y = (py + (sy + 0.5) / SUPERSAMPLE) * unit;
          if (radius !== null && !insideRoundedSquare(x, y, radius)) continue;
          covered += 1;
          const gx = 16 + (x - 16) / glyphScale;
          const gy = 16 + (y - 16) / glyphScale;
          if (SEGMENTS.some((segment) => distanceToSegment(gx, gy, segment) <= HALF_STROKE)) glyph += 1;
        }
      }
      const mix = covered > 0 ? glyph / covered : 0;
      const offset = (py * size + px) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        pixels[offset + channel] = Math.round(ACCENT[channel] * (1 - mix) + GLYPH[channel] * mix);
      }
      pixels[offset + 3] = Math.round((covered / samples) * 255);
    }
  }
  return encodePng(size, pixels);
}

const ICONS = [
  { file: 'icon-192.png', size: 192, radius: 8, glyphScale: 1 },
  { file: 'icon-512.png', size: 512, radius: 8, glyphScale: 1 },
  // Maskable icons fill the square; platforms crop them, so the mark stays inside the central safe zone.
  { file: 'maskable-512.png', size: 512, radius: null, glyphScale: 0.85 },
  // iOS rounds the corners itself and shows transparency as black.
  { file: 'apple-touch-icon.png', size: 180, radius: null, glyphScale: 0.9 },
];

mkdirSync(OUTPUT, { recursive: true });
for (const icon of ICONS) {
  writeFileSync(join(OUTPUT, icon.file), render(icon.size, icon));
  console.log(`Wrote public/icons/${icon.file} (${icon.size}×${icon.size})`);
}
