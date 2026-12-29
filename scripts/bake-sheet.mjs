// Contact sheet of baked textures (no browser): every surface, tiled 2x2 so seams would show.
//   node scripts/bake-sheet.mjs out.png [season|all] [size] [channel: albedo|normal|height|rough|ao]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { bakeSurface, SURFACES, MAIN_SEASONS } from '../src/index.js';

const [out = 'test/out/bake-sheet.png', seasonArg = 'summer', sizeArg = '128', channel = 'albedo'] = process.argv.slice(2);
const size = +sizeArg;
const seasons = seasonArg === 'all' ? MAIN_SEASONS : [seasonArg];
const cell = size * 2, pad = 4;
const cols = SURFACES.length, rows = seasons.length;
const W = cols * (cell + pad) + pad, Hh = rows * (cell + pad) + pad;
const img = Buffer.alloc(W * Hh * 3, 24);
const t0 = performance.now();
seasons.forEach((season, ri) => SURFACES.forEach((s, ci) => {
  const b = bakeSurface(s.key, { season, size });
  for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
    const p = ((y % size) * size + (x % size)) * 4;
    let rgb;
    if (channel === 'normal') rgb = [b.normalRough[p], b.normalRough[p + 1], 255];
    else if (channel === 'height') rgb = [b.albedoHeight[p + 3], b.albedoHeight[p + 3], b.albedoHeight[p + 3]];
    else if (channel === 'rough') rgb = [b.normalRough[p + 2], b.normalRough[p + 2], b.normalRough[p + 2]];
    else if (channel === 'ao') rgb = [b.normalRough[p + 3], b.normalRough[p + 3], b.normalRough[p + 3]];
    else rgb = [b.albedoHeight[p], b.albedoHeight[p + 1], b.albedoHeight[p + 2]];
    const o = ((pad + ri * (cell + pad) + y) * W + pad + ci * (cell + pad) + x) * 3;
    img[o] = rgb[0]; img[o + 1] = rgb[1]; img[o + 2] = rgb[2];
  }
  console.log(season.padEnd(7), s.key.padEnd(15), b.averageHex, 'rough', b.roughness.toFixed(2));
}));
console.log('baked in', ((performance.now() - t0) / 1000).toFixed(1), 's');
fs.writeFileSync(out, png(W, Hh, img));
// also in parts of 6 surfaces (easier to look at)
const per = 6;
for (let k = 0; k * per < cols; k++) {
  const c0 = k * per, c1 = Math.min(cols, c0 + per), w = (c1 - c0) * (cell + pad) + pad;
  const part = Buffer.alloc(w * Hh * 3);
  for (let y = 0; y < Hh; y++) img.copy(part, y * w * 3, (y * W + c0 * (cell + pad)) * 3, (y * W + c0 * (cell + pad) + w) * 3);
  fs.writeFileSync(out.replace(/\.png$/, `-${k}.png`), png(w, Hh, part));
}

function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
