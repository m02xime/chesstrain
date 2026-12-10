// Encodeur GIF89a animé minimal (palette globale de 256 couleurs, compression LZW).

// Palette par popularité (couleurs ramenées sur 15 bits), à partir d'un échantillon des images
export function buildPalette(frames, step = 3) {
  const cnt = new Uint32Array(32768), r = new Float64Array(32768), g = new Float64Array(32768), b = new Float64Array(32768);
  for (const f of frames) {
    const d = f.data;
    for (let i = 0; i < d.length; i += 4 * step) {
      const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
      cnt[k]++; r[k] += d[i]; g[k] += d[i + 1]; b[k] += d[i + 2];
    }
  }
  const keys = [];
  for (let k = 0; k < 32768; k++) if (cnt[k]) keys.push(k);
  keys.sort((x, y) => cnt[y] - cnt[x]);
  const pal = [];
  for (const k of keys.slice(0, 256)) pal.push([Math.round(r[k] / cnt[k]), Math.round(g[k] / cnt[k]), Math.round(b[k] / cnt[k])]);
  while (pal.length < 256) pal.push([0, 0, 0]);
  return pal;
}

function indexer(pal) {
  const cache = new Int16Array(32768).fill(-1);
  return (R, G, B) => {
    const k = ((R >> 3) << 10) | ((G >> 3) << 5) | (B >> 3);
    let v = cache[k];
    if (v >= 0) return v;
    let best = 0, bd = Infinity;
    for (let i = 0; i < pal.length; i++) {
      const p = pal[i];
      const dr = p[0] - R, dg = p[1] - G, db = p[2] - B;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bd) { bd = d; best = i; }
    }
    cache[k] = best;
    return best;
  };
}

function lzw(indices, minCodeSize) {
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let codeSize = minCodeSize + 1, next = eoi + 1;
  let dict = new Map();
  const out = [];
  let acc = 0, bits = 0;
  const emit = code => {
    acc |= code << bits;
    bits += codeSize;
    while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const v = dict.get(key);
    if (v !== undefined) { prefix = v; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      dict = new Map();
      codeSize = minCodeSize + 1;
      next = eoi + 1;
    } else {
      if (next >= (1 << codeSize)) codeSize++;
      dict.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.push(acc & 255);
  return out;
}

// frames : [{ imageData, delay (centièmes de seconde) }]
export async function encodeGif(frames, width, height, { loop = 0, onProgress = () => {} } = {}) {
  const pal = buildPalette(frames.map(f => f.imageData));
  const idx = indexer(pal);
  const bytes = [];
  const w16 = v => bytes.push(v & 255, (v >> 8) & 255);
  const str = s => { for (const c of s) bytes.push(c.charCodeAt(0)); };
  str('GIF89a');
  w16(width); w16(height);
  bytes.push(0xF7, 0, 0);
  for (const [r, g, b] of pal) bytes.push(r, g, b);
  // Boucle infinie (extension NETSCAPE2.0)
  bytes.push(0x21, 0xFF, 0x0B); str('NETSCAPE2.0'); bytes.push(3, 1); w16(loop); bytes.push(0);
  for (let fi = 0; fi < frames.length; fi++) {
    const f = frames[fi];
    if (fi % 4 === 3) { onProgress(fi / frames.length); await new Promise(r => setTimeout(r, 0)); }
    bytes.push(0x21, 0xF9, 4, 0); w16(Math.max(2, Math.round(f.delay))); bytes.push(0, 0);
    bytes.push(0x2C); w16(0); w16(0); w16(width); w16(height); bytes.push(0);
    const d = f.imageData.data;
    const ind = new Uint8Array(width * height);
    for (let p = 0, i = 0; p < ind.length; p++, i += 4) ind[p] = idx(d[i], d[i + 1], d[i + 2]);
    bytes.push(8);
    const data = lzw(ind, 8);
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.slice(i, i + 255);
      bytes.push(chunk.length);
      for (const c of chunk) bytes.push(c);
    }
    bytes.push(0);
  }
  bytes.push(0x3B);
  return new Uint8Array(bytes);
}
