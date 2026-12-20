// Draws the toolbar icon (a "V" on a rounded green square) as PNGs, no dependencies.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;

  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }

  return c >>> 0;
});

const crc32 = (buf) => {
  let c = 0xffffffff;

  for (const b of buf) {
    c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  }

  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type, data) => {
  const len = Buffer.alloc(4);

  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);

  crc.writeUInt32BE(crc32(td));

  return Buffer.concat([len, td, crc]);
};

function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);

  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const ihdr = Buffer.alloc(13);

  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const distToSegment = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));

  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

function draw(size) {
  const out = Buffer.alloc(size * size * 4);
  const ss = 4; // supersampling
  const bg = [47, 111, 62];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cover = 0;
      let white = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          // Rounded square.
          const r = 0.2;
          const cx = Math.min(Math.max(u, r), 1 - r);
          const cy = Math.min(Math.max(v, r), 1 - r);

          if (Math.hypot(u - cx, v - cy) > r) {
            continue;
          }

          cover++;
          // The "V": two strokes meeting at the bottom.
          const w = size <= 16 ? 0.1 : 0.085;
          const d = Math.min(distToSegment(u, v, 0.27, 0.24, 0.5, 0.76), distToSegment(u, v, 0.73, 0.24, 0.5, 0.76));

          if (d < w) {
            white++;
          }
        }
      }

      const i = (y * size + x) * 4;
      const n = ss * ss;
      const a = cover / n;
      const wf = cover ? white / cover : 0;

      out[i] = Math.round(bg[0] + (255 - bg[0]) * wf);
      out[i + 1] = Math.round(bg[1] + (255 - bg[1]) * wf);
      out[i + 2] = Math.round(bg[2] + (255 - bg[2]) * wf);
      out[i + 3] = Math.round(a * 255);
    }
  }

  return out;
}

mkdirSync('icons', { recursive: true });

for (const size of [16, 32, 48, 128]) {
  writeFileSync(`icons/icon${size}.png`, png(size, draw(size)));
}

console.log('icons written');
