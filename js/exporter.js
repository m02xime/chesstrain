// Rendu d'une position sur un canvas (image PNG, images du GIF animé).
const ROLE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const THEME_COLORS = {
  brown: ['#f0d9b5', '#b58863'], green: ['#eeeed2', '#769656'], blue: ['#dee3e6', '#8ca2ad'],
  grey: ['#c9c9c9', '#8b8b8b'], purple: ['#e9e4f2', '#8f7bb0'],
};

const imgCache = new Map();
function loadImage(src) {
  if (!imgCache.has(src)) {
    imgCache.set(src, new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Image illisible'));
      im.src = src;
    }));
  }
  return imgCache.get(src);
}

// Images des pièces : on reprend celles de la feuille de style (cburnett)
let pieceImgs = null;
export async function pieceImages() {
  if (pieceImgs) return pieceImgs;
  const wrap = document.createElement('div');
  wrap.className = 'cg-wrap';
  wrap.style.cssText = 'position:absolute;left:-9999px;width:80px;height:80px';
  document.body.appendChild(wrap);
  const out = {};
  for (const color of ['white', 'black']) for (const [k, role] of Object.entries(ROLE)) {
    const p = document.createElement('piece');
    p.className = `${role} ${color}`;
    wrap.appendChild(p);
    const bg = getComputedStyle(p).backgroundImage;
    const m = /url\(["']?(.*?)["']?\)$/.exec(bg);
    if (m) out[(color === 'white' ? 'w' : 'b') + k] = await loadImage(m[1]);
  }
  wrap.remove();
  pieceImgs = out;
  return out;
}

export function svgImage(svg) {
  return loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
}

function sqXY(sq, orientation, s) {
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  const x = orientation === 'white' ? f : 7 - f;
  const y = orientation === 'white' ? 7 - r : r;
  return [x * s, y * s];
}

function drawArrow(ctx, from, to, color, s, orientation, opacity = 0.85, width = 0.17) {
  const [x1, y1] = sqXY(from, orientation, s).map(v => v + s / 2);
  const [x2, y2] = sqXY(to, orientation, s).map(v => v + s / 2);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const lw = s * width, head = s * 0.42, hw = s * 0.42;
  const len = Math.hypot(x2 - x1, y2 - y1) - s * 0.12;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(x1, y1);
  ctx.rotate(ang);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -lw / 2);
  ctx.lineTo(len - head, -lw / 2);
  ctx.lineTo(len - head, -hw / 2);
  ctx.lineTo(len, 0);
  ctx.lineTo(len - head, hw / 2);
  ctx.lineTo(len - head, lw / 2);
  ctx.lineTo(0, lw / 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// opts : { fen, orientation, theme, lastMove:[from,to], lastColor, arrows:[{orig,dest,color,opacity}], circles:[{orig,color}],
//          badge:{ square, image }, coords:true, caption:'', size }
export async function drawPosition(ctx, opts) {
  const size = opts.size;
  const s = size / 8;
  const [light, dark] = THEME_COLORS[opts.theme] || THEME_COLORS.brown;
  const imgs = await pieceImages();
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    ctx.fillStyle = (x + y) % 2 ? dark : light;
    ctx.fillRect(x * s, y * s, s, s);
  }
  if (opts.lastMove) {
    ctx.fillStyle = opts.lastColor || 'rgba(155,199,0,.41)';
    for (const sq of opts.lastMove) { const [x, y] = sqXY(sq, opts.orientation, s); ctx.fillRect(x, y, s, s); }
  }
  if (opts.coords !== false) {
    ctx.font = `600 ${Math.round(s * 0.2)}px Arial, sans-serif`;
    for (let i = 0; i < 8; i++) {
      const file = opts.orientation === 'white' ? 'abcdefgh'[i] : 'hgfedcba'[i];
      const rank = opts.orientation === 'white' ? 8 - i : i + 1;
      ctx.fillStyle = (i + 7) % 2 ? light : dark;
      ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
      ctx.fillText(file, i * s + s - 3, size - 2);
      ctx.fillStyle = i % 2 ? light : dark;
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(String(rank), 3, i * s + 2);
    }
  }
  for (const c of opts.circles || []) {
    const [x, y] = sqXY(c.orig, opts.orientation, s);
    ctx.save(); ctx.globalAlpha = 0.85; ctx.strokeStyle = c.color; ctx.lineWidth = s * 0.08;
    ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s * 0.44, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  const rows = opts.fen.split(' ')[0].split('/');
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const sq = 'abcdefgh'[f] + (8 - r);
      const [x, y] = sqXY(sq, opts.orientation, s);
      const key = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toLowerCase();
      if (imgs[key]) ctx.drawImage(imgs[key], x, y, s, s);
      f++;
    }
  });
  for (const a of opts.arrows || []) drawArrow(ctx, a.orig, a.dest, a.color, s, opts.orientation, a.opacity ?? 0.85, a.width ?? 0.17);
  if (opts.badge && opts.badge.image) {
    const [x, y] = sqXY(opts.badge.square, opts.orientation, s);
    const bs = s * 0.45;
    ctx.drawImage(opts.badge.image, Math.min(size - bs, x + s - bs * 0.75), Math.max(0, y - bs * 0.25), bs, bs);
  }
}

export async function renderCanvas(opts) {
  const size = opts.size;
  const band = opts.caption ? Math.round(size * 0.075) : 0;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size + band;
  const ctx = cv.getContext('2d');
  await drawPosition(ctx, opts);
  if (band) {
    ctx.fillStyle = '#262522';
    ctx.fillRect(0, size, size, band);
    ctx.fillStyle = '#e8e6e1';
    ctx.font = `600 ${Math.round(band * 0.46)}px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.caption, size / 2, size + band / 2, size - 16);
  }
  return cv;
}
