// png-squeeze-01-run-20261127: lossless PNG re-encoder.
//
// Reads each /input/<id>/image.png (a 1280x720 RGBA screenshot) and writes the
// smallest lossless PNG it can to /output/<id>/image.png. Node 22, standard
// library only, fully deterministic: no clock, no randomness, no environment
// input besides the input/output directories. Everything below is written by
// hand for this entry.
//
// How it beats the house baseline (fixed Paeth, RGBA, zlib level 9):
//   - it drops channels the image does not use: a palette when at most 256
//     colours, grey when every pixel is grey, RGB when fully opaque, and a
//     tRNS key when the only non-opaque pixels share one fully transparent
//     value;
//   - it screens several forms (two palette orders) and several filter
//     choices (four fixed filters, a minimum-sum heuristic and a
//     fewest-distinct-pairs heuristic) by zlib level 6, and writes the winner
//     with zlib level 9.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---- CRC-32 (PNG's, ISO 3309) -------------------------------------------
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes, start, end) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// ---- PNG reading ----------------------------------------------------------
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(left, up, upLeft) {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) return left;
  if (pb <= pc) return up;
  return upLeft;
}

// Decode a bit-depth-8, non-interlaced PNG into { width, height, rgba }.
function decodePng(bytes) {
  if (bytes.length < 8 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 ||
      bytes[3] !== 71 || bytes[4] !== 13 || bytes[5] !== 10 || bytes[6] !== 26 || bytes[7] !== 10) {
    throw new Error('not a PNG');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let bitDepth = 0;
  let palette = null;
  let trns = null;
  const idat = [];
  while (pos + 8 <= bytes.length) {
    const len = bytes[pos] * 16777216 + bytes[pos + 1] * 65536 + bytes[pos + 2] * 256 + bytes[pos + 3];
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data[0] * 16777216 + data[1] * 65536 + data[2] * 256 + data[3];
      height = data[4] * 16777216 + data[5] * 65536 + data[6] * 256 + data[7];
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) {
        throw new Error('unsupported IHDR');
      }
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (!(colorType in CHANNELS)) throw new Error('unsupported colour type ' + colorType);
  const channels = CHANNELS[colorType];
  const total = idat.reduce((a, c) => a + c.length, 0);
  const compressed = new Uint8Array(total);
  let at = 0;
  for (const chunk of idat) {
    compressed.set(chunk, at);
    at += chunk.length;
  }
  const raw = inflateSync(compressed);
  const stride = width * channels;
  if (raw.length !== (stride + 1) * height) throw new Error('unexpected inflated size');
  const samples = new Uint8Array(stride * height);
  let prevStart = -1;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? samples[outStart + x - channels] : 0;
      const up = prevStart >= 0 ? samples[prevStart + x] : 0;
      const upLeft = prevStart >= 0 && x >= channels ? samples[prevStart + x - channels] : 0;
      let v = raw[rowStart + x];
      if (filter === 1) v = (v + left) & 0xff;
      else if (filter === 2) v = (v + up) & 0xff;
      else if (filter === 3) v = (v + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) v = (v + paeth(left, up, upLeft)) & 0xff;
      else if (filter !== 0) throw new Error('bad filter ' + filter);
      samples[outStart + x] = v;
    }
    prevStart = outStart;
  }
  const rgba = new Uint8Array(width * height * 4);
  if (colorType === 6) {
    rgba.set(samples);
  } else if (colorType === 2) {
    for (let i = 0, j = 0; i < samples.length; i += 3, j += 4) {
      rgba[j] = samples[i];
      rgba[j + 1] = samples[i + 1];
      rgba[j + 2] = samples[i + 2];
      rgba[j + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0, j = 0; i < samples.length; i++, j += 4) {
      rgba[j] = samples[i];
      rgba[j + 1] = samples[i];
      rgba[j + 2] = samples[i];
      rgba[j + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0, j = 0; i < samples.length; i += 2, j += 4) {
      rgba[j] = samples[i];
      rgba[j + 1] = samples[i];
      rgba[j + 2] = samples[i];
      rgba[j + 3] = samples[i + 1];
    }
  } else if (colorType === 3) {
    if (!palette) throw new Error('palette image without PLTE');
    for (let i = 0, j = 0; i < samples.length; i++, j += 4) {
      const idx = samples[i] * 3;
      rgba[j] = palette[idx];
      rgba[j + 1] = palette[idx + 1];
      rgba[j + 2] = palette[idx + 2];
      rgba[j + 3] = trns && idx / 3 < trns.length ? trns[idx / 3] : 255;
    }
  }
  return { width, height, rgba };
}

// ---- Analysis -------------------------------------------------------------
// One pass: grey, opaque, distinct colours with counts (kept only while at
// most 256), and the single fully transparent value a tRNS key could name.
function analyze(rgba) {
  let grey = true;
  let opaque = true;
  const colors = new Map();
  let many = false;
  let transValue = -1;
  let transMixed = false;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];
    if (r !== g || g !== b) grey = false;
    if (a !== 255) opaque = false;
    if (a === 0) {
      const v = (r << 16) | (g << 8) | b;
      if (transValue === -1) transValue = v;
      else if (transValue !== v) transMixed = true;
    } else if (a !== 255) {
      transMixed = true;
    }
    if (!many) {
      const key = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
      const k = colors.get(key);
      if (k === undefined) {
        if (colors.size === 256) many = true;
        else colors.set(key, 1);
      } else {
        colors.set(key, k + 1);
      }
    }
  }
  // A tRNS key names one fully transparent value no opaque pixel uses.
  let tKey = null;
  if (transValue !== -1 && !transMixed) {
    let conflict = false;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] !== 255) continue;
      if (((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]) === transValue) {
        conflict = true;
        break;
      }
    }
    if (!conflict) tKey = transValue;
  }
  return { grey, opaque, colors: many ? null : colors, tKey };
}

// ---- Forms ----------------------------------------------------------------
// A form is one way to hold the pixels: { colorType, bpp, samples, plte, trns }.
function samplesOf(rgba, ct) {
  const n = rgba.length >>> 2;
  if (ct === 6) return rgba;
  const ch = ct === 0 ? 1 : ct === 4 ? 2 : 3;
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    if (ct === 0) out[s] = rgba[d];
    else if (ct === 4) {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 3];
    } else {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 1];
      out[s + 2] = rgba[d + 2];
    }
  }
  return out;
}

function luminanceOf(key) {
  return 299 * ((key >>> 24) & 0xff) + 587 * ((key >>> 16) & 0xff) + 114 * ((key >>> 8) & 0xff);
}

// Palette form: transparent entries first (by alpha), then by count or by
// luminance. Returns { colorType: 3, bpp: 1, samples, plte, trns }.
function paletteForm(rgba, colors, order) {
  const entries = [...colors.entries()].map(([word, count]) => ({ word, count }));
  entries.sort((x, y) => {
    const ax = x.word & 0xff;
    const ay = y.word & 0xff;
    const tx = ax === 255 ? 1 : 0;
    const ty = ay === 255 ? 1 : 0;
    if (tx !== ty) return tx - ty;
    if (tx === 0 && ax !== ay) return ax - ay;
    if (order === 'luminance') return luminanceOf(x.word) - luminanceOf(y.word) || x.word - y.word;
    return y.count - x.count || x.word - y.word;
  });
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  const alphas = new Uint8Array(entries.length);
  let lastNonOpaque = -1;
  entries.forEach((c, i) => {
    plte[i * 3] = (c.word >>> 24) & 0xff;
    plte[i * 3 + 1] = (c.word >>> 16) & 0xff;
    plte[i * 3 + 2] = (c.word >>> 8) & 0xff;
    alphas[i] = c.word & 0xff;
    if (alphas[i] !== 255) lastNonOpaque = i;
  });
  const trns = lastNonOpaque >= 0 ? alphas.subarray(0, lastNonOpaque + 1) : null;
  const n = rgba.length >>> 2;
  const indices = new Uint8Array(n);
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    const key = ((rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3]) >>> 0;
    indices[i] = index.get(key);
  }
  return { colorType: 3, bpp: 1, samples: indices, plte, trns };
}

// The channel form: grey / grey+alpha / RGB / RGBA, with a tRNS key when the
// image has exactly one fully transparent value and everything else opaque.
function channelForm(rgba, grey, opaque, tKey) {
  let ct;
  let trns = null;
  if (grey) {
    ct = opaque || tKey !== null ? 0 : 4;
    if (tKey !== null) trns = Uint8Array.of(0, (tKey >>> 16) & 0xff);
  } else {
    ct = opaque || tKey !== null ? 2 : 6;
    if (tKey !== null) {
      trns = Uint8Array.of(0, (tKey >>> 16) & 0xff, 0, (tKey >>> 8) & 0xff, 0, tKey & 0xff);
    }
  }
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  return { colorType: ct, bpp, samples: samplesOf(rgba, ct), plte: null, trns };
}

function formsOf(rgba) {
  const { grey, opaque, colors, tKey } = analyze(rgba);
  const forms = [];
  if (colors !== null) {
    forms.push(paletteForm(rgba, colors, 'count'));
    forms.push(paletteForm(rgba, colors, 'luminance'));
    if (!grey) return forms;
  }
  forms.push(channelForm(rgba, grey, opaque, tKey));
  return forms;
}

// ---- Filtering ------------------------------------------------------------
// The five filtered bytes of one sample position, for the five filter types.
function filteredByte(t, raw, left, up, upLeft) {
  if (t === 0) return raw;
  if (t === 1) return (raw - left) & 0xff;
  if (t === 2) return (raw - up) & 0xff;
  if (t === 3) return (raw - ((left + up) >> 1)) & 0xff;
  return (raw - paeth(left, up, upLeft)) & 0xff;
}

// Pair-counting state shared across rows: one stamp per (row, filter) run.
const PAIR_SEEN = new Uint32Array(65536);
let pairStamp = 0;

// Pick one row's filter: 'minsum' counts the sum of absolute signed bytes,
// 'pairs' the distinct neighbouring byte pairs; the lowest type wins a tie.
function chooseFilter(row, prev, bpp, mode) {
  const n = row.length;
  const cost = [0, 0, 0, 0, 0];
  if (mode === 'pairs') {
    const stamps = [++pairStamp, ++pairStamp, ++pairStamp, ++pairStamp, ++pairStamp];
    const prevByte = [-1, -1, -1, -1, -1];
    for (let x = 0; x < n; x++) {
      const raw = row[x];
      const left = x >= bpp ? row[x - bpp] : 0;
      const up = prev ? prev[x] : 0;
      const upLeft = prev && x >= bpp ? prev[x - bpp] : 0;
      for (let t = 0; t < 5; t++) {
        const v = filteredByte(t, raw, left, up, upLeft);
        if (prevByte[t] >= 0) {
          const pair = (prevByte[t] << 8) | v;
          if (PAIR_SEEN[pair] !== stamps[t]) {
            PAIR_SEEN[pair] = stamps[t];
            cost[t]++;
          }
        }
        prevByte[t] = v;
      }
    }
  } else {
    for (let x = 0; x < n; x++) {
      const raw = row[x];
      const left = x >= bpp ? row[x - bpp] : 0;
      const up = prev ? prev[x] : 0;
      const upLeft = prev && x >= bpp ? prev[x - bpp] : 0;
      for (let t = 0; t < 5; t++) {
        let v = filteredByte(t, raw, left, up, upLeft);
        if (v > 127) v -= 256;
        cost[t] += v < 0 ? -v : v;
      }
    }
  }
  let best = 0;
  for (let t = 1; t < 5; t++) if (cost[t] < cost[best]) best = t;
  return best;
}

function writeRow(row, prev, bpp, type, out, outPos) {
  out[outPos] = type;
  const start = outPos + 1;
  if (type === 0) {
    out.set(row, start);
    return;
  }
  for (let x = 0; x < row.length; x++) {
    const left = x >= bpp ? row[x - bpp] : 0;
    const up = prev ? prev[x] : 0;
    const upLeft = prev && x >= bpp ? prev[x - bpp] : 0;
    out[start + x] = filteredByte(type, row[x], left, up, upLeft);
  }
}

// Filter a whole image's samples by one choice: a fixed filter 0-4, or
// 'minsum' / 'pairs' per row.
function filterImage(samples, width, height, bpp, choice) {
  if (choice === 'brute') return filterImageBrute(samples, width, height, bpp);
  const stride = width * bpp;
  const out = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const type = typeof choice === 'number' ? choice : chooseFilter(row, prev, bpp, choice);
    writeRow(row, prev, bpp, type, out, y * (stride + 1));
  }
  return out;
}

// Brute-force per-row filter choice: each of the five filters is weighed by
// a level 4 deflate of the row against the 32 KiB written before it, and the
// smallest is kept. This is the one screen the level 6 pass cannot guess.
function filterImageBrute(samples, width, height, bpp) {
  const stride = width * bpp;
  const out = new Uint8Array((stride + 1) * height);
  const trials = [];
  for (let t = 0; t < 5; t++) trials.push(new Uint8Array(stride + 1));
  for (let y = 0; y < height; y++) {
    const row = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const at = y * (stride + 1);
    const before = out.subarray(Math.max(0, at - 32768), at);
    let best = 0;
    let bestLen = Infinity;
    for (let t = 0; t < 5; t++) {
      writeRow(row, prev, bpp, t, trials[t], 0);
      const opts = before.length === 0
        ? { level: 4, memLevel: 9 }
        : { level: 4, memLevel: 9, dictionary: before };
      const len = deflateSync(trials[t], opts).length;
      if (len < bestLen) { bestLen = len; best = t; }
    }
    out.set(trials[best], at);
  }
  return out;
}

// ---- Screening and encoding -----------------------------------------------
const SCREEN = { level: 6, memLevel: 8 };
const FINAL = { level: 9, memLevel: 9 };
const PALETTE_FILTERS = [0, 'minsum', 'pairs', 'brute'];
const CHANNEL_FILTERS = [0, 1, 2, 4, 'minsum', 'pairs', 'brute'];

function chunkOverhead(form) {
  return (form.plte === null ? 0 : 12 + form.plte.length) +
    (form.trns === null ? 0 : 12 + form.trns.length);
}

// Screen every form and filter choice at level 6; the winner is written with
// a level 9 stream. First on a tie, so the run is deterministic.
function encodePng(rgba, width, height) {
  let best = null;
  for (const form of formsOf(rgba)) {
    const choices = form.colorType === 3 ? PALETTE_FILTERS : CHANNEL_FILTERS;
    const overhead = chunkOverhead(form);
    for (const choice of choices) {
      const filtered = filterImage(form.samples, width, height, form.bpp, choice);
      const zlib = deflateSync(filtered, SCREEN);
      const bytes = zlib.length + overhead;
      if (best === null || bytes < best.bytes) {
        best = { form, filtered, bytes };
      }
    }
  }
  const compressed = deflateSync(best.filtered, FINAL);
  return pngOf(width, height, best.form, new Uint8Array(compressed));
}

// ---- PNG writing ----------------------------------------------------------
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  out[0] = (data.length >>> 24) & 0xff;
  out[1] = (data.length >>> 16) & 0xff;
  out[2] = (data.length >>> 8) & 0xff;
  out[3] = data.length & 0xff;
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = crc32(out, 4, 8 + data.length);
  out[8 + data.length] = (crc >>> 24) & 0xff;
  out[9 + data.length] = (crc >>> 16) & 0xff;
  out[10 + data.length] = (crc >>> 8) & 0xff;
  out[11 + data.length] = crc & 0xff;
  return out;
}

function ihdr(width, height, colorType) {
  const data = new Uint8Array(13);
  data[0] = (width >>> 24) & 0xff;
  data[1] = (width >>> 16) & 0xff;
  data[2] = (width >>> 8) & 0xff;
  data[3] = width & 0xff;
  data[4] = (height >>> 24) & 0xff;
  data[5] = (height >>> 16) & 0xff;
  data[6] = (height >>> 8) & 0xff;
  data[7] = height & 0xff;
  data[8] = 8;
  data[9] = colorType;
  return chunk('IHDR', data);
}

function pngOf(width, height, form, idat) {
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ihdr(width, height, form.colorType)];
  if (form.plte) parts.push(chunk('PLTE', form.plte));
  if (form.trns) parts.push(chunk('tRNS', form.trns));
  parts.push(chunk('IDAT', idat));
  parts.push(chunk('IEND', new Uint8Array(0)));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---- Entry point ----------------------------------------------------------
for (const id of readdirSync(INPUT_DIR).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(INPUT_DIR, id, 'image.png'))));
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'image.png'), encodePng(image.rgba, image.width, image.height));
}
