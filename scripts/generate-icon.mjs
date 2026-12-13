// Generates assets/icon.png (128×128) with no dependencies: a blue tile holding
// a stacked memory card with a bookmark ribbon.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const output = resolve(dirname(fileURLToPath(import.meta.url)), "../assets/icon.png");
const size = 128;
const pixels = new Float64Array(size * size * 4);

function roundedBox(px, py, x, y, w, h, r) {
  const dx = Math.abs(px - (x + w / 2)) - (w / 2 - r);
  const dy = Math.abs(py - (y + h / 2)) - (h / 2 - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function paint(distance, color, alpha = 1) {
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const coverage = Math.min(1, Math.max(0, 0.5 - distance(x + 0.5, y + 0.5))) * alpha;
      if (!coverage) continue;
      const index = (y * size + x) * 4;
      const [r, g, b] = typeof color === "function" ? color(x, y) : color;
      const base = pixels[index + 3];
      const out = coverage + base * (1 - coverage);
      for (const [offset, value] of [r, g, b].entries())
        pixels[index + offset] = (value * coverage + pixels[index + offset] * base * (1 - coverage)) / out;
      pixels[index + 3] = out;
    }
}

const mix = (a, b, t) => a.map((value, index) => value + (b[index] - value) * t);
paint((x, y) => roundedBox(x, y, 4, 4, 120, 120, 28), (x, y) =>
  mix([59, 130, 246], [29, 78, 216], (x + y) / (2 * size)),
);
paint((x, y) => roundedBox(x, y, 36, 26, 60, 74, 10), [255, 255, 255], 0.35);
paint((x, y) => roundedBox(x, y, 30, 34, 64, 70, 10), [255, 255, 255]);
for (const [top, width] of [[58, 40], [70, 40], [82, 28]])
  paint((x, y) => roundedBox(x, y, 40, top, width, 5, 2.5), [37, 99, 235], 0.85);
paint((x, y) => {
  const box = roundedBox(x, y, 72, 30, 14, 26, 0);
  const notch = (y - 50 - Math.abs(x - 79) * 0.8) * 0.78;
  return Math.max(box, notch);
}, [249, 115, 22]);

const raw = Buffer.alloc(size * (size * 4 + 1));
for (let y = 0; y < size; y++) {
  raw[y * (size * 4 + 1)] = 0;
  for (let x = 0; x < size * 4; x++)
    raw[y * (size * 4 + 1) + 1 + x] = Math.round(
      x % 4 === 3 ? pixels[y * size * 4 + x] * 255 : pixels[y * size * 4 + x],
    );
}
const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buffer) => {
  let c = 0xffffffff;
  for (const byte of buffer) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, sum]);
};
const header = Buffer.alloc(13);
header.writeUInt32BE(size, 0);
header.writeUInt32BE(size, 4);
header.set([8, 6, 0, 0, 0], 8);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(
  output,
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]),
);
console.log(`Wrote ${output}`);
