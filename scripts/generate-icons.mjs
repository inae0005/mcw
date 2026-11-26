import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Rasterize the existing simple terminal mark. No external image/build dependency.
const background = [40, 44, 52], panel = [58, 47, 71], accent = [198, 120, 221];
function distance(x, y, a, b, c, d) {
  const t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2)));
  return Math.hypot(x - a - t * (c - a), y - b - t * (d - b));
}
function color(x, y) {
  if (Math.min(distance(x, y, 53, 65, 84, 96), distance(x, y, 84, 96, 53, 127), distance(x, y, 96, 127, 138, 127)) <= 6) return accent;
  const dx = Math.max(52 - x, 0, x - 140), dy = Math.max(52 - y, 0, y - 140);
  return dx * dx + dy * dy <= 900 ? panel : background;
}
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(name, data) {
  const type = Buffer.from(name); const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length, 0); type.copy(result, 4); data.copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([type, data])), data.length + 8); return result;
}
for (const size of [192, 512]) {
  const pixels = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sum = [0, 0, 0];
    for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
      const sample = color((x + (sx + .5) / 3) * 192 / size, (y + (sy + .5) / 3) * 192 / size);
      for (let k = 0; k < 3; k++) sum[k] += sample[k];
    }
    for (let k = 0; k < 3; k++) pixels[y * (size * 3 + 1) + 1 + x * 3 + k] = Math.round(sum[k] / 9);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  writeFileSync(fileURLToPath(new URL(`../web/icon-${size}.png`, import.meta.url)), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]));
}
console.log('Updated 192px and 512px terminal icons.');
