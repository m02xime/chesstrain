// Chesstrain — contrôleur principal de l'interface.
import { Chessground } from '../vendor/chessground/chessground.min.js';
import {
  Chess, GameTree, parsePgn, splitPgnGames, parsePgnHeaders, looksLikeFen, treeFromFen, exportPgn, NAG_TEXT,
} from './tree.js';
import { Engine, canUseThreads, defaultThreads, ENGINE_FLAVORS } from './engine.js';
import {
  CLS, CLS_ORDER, classifyNode, reviewGame, summarize, formatScore, whiteWinChance, nodeScore, uciToSan, clsNag,
  terminalScore, moveData, winChanceFor,
} from './review.js';
import { openingInfo, loadOpenings } from './openings.js';
import { explainNode, nullMoveFen, materialSwing, PIECE_NAME } from './explain.js';
import { timeSpent, formatDuration } from './timeuse.js';
import { miniBoardHtml } from './miniboard.js';
import { listGames, getGame, putGame, deleteGame, findByKey, gameKey } from './library.js';
import { fetchLichess, fetchChessCom } from './online.js';
import { renderCanvas, svgImage } from './exporter.js';
import { encodeGif } from './gif.js';
import { computeStats, statsHtml, parseNames, guessPlayer, myColor } from './stats.js';
import { addPuzzlesFromRecord, removePuzzlesOf, puzzleCounts, nextPuzzle, gradePuzzle, formatDue, BOX_INTERVAL } from './training.js';

// =====================================================================  Paramètres
const DEFAULTS = {
  engineOn: true, multipv: 3, liveDepth: 22, reviewDepth: 14,
  flavor: canUseThreads() ? 'lite-mt' : 'lite-single', threads: defaultThreads(), hash: 64,
  showEngineArrows: true, showBestArrow: true, showClsIcons: true, showCoords: true,
  figurines: true, theme: 'brown', sound: true, animation: true, speed: 1200, autoReview: true,
  verifyCritical: true, showRefuteArrow: true, hoverPreview: true, myName: '', batchDepth: 12,
  playLevel: '1600', playColor: 'turn', playShowEval: false, guessSide: 'w', onlineSrc: 'lichess', onlineUser: '',
};
const settings = { ...DEFAULTS, ...safeJson(localStorage.getItem('chesstrain.settings'), {}) };
if (settings.flavor !== 'lite-single' && !canUseThreads()) settings.flavor = 'lite-single';
const saveSettings = () => localStorage.setItem('chesstrain.settings', JSON.stringify(settings));

function safeJson(s, def) { try { return s ? JSON.parse(s) : def; } catch { return def; } }

// =====================================================================  État
let tree = new GameTree();
let cur = tree.root;
let orientation = 'white';
let cg = null;
let engine = null;
let enginePromise = null;
let live = null;              // { node, depth, lines, nps, done }
let liveToken = 0;
let review = { running: false, cancel: false, done: 0, total: 0 };
let demo = null;              // démonstration d'une ligne
let autoplay = null;          // lecture automatique
let movesDirty = true;
let nodeIndex = new Map();
let pendingPromotion = null;
let threatMode = false;       // affiche la menace adverse (coup nul)
let batch = { running: false, cancel: false, done: 0, total: 0, label: '' }; // analyse par lot
let special = null;           // mode d'entraînement (exercice, partie contre le moteur, devine le coup)
let currentLibId = null;      // identifiant de la partie courante dans la bibliothèque

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// =====================================================================  Icônes
function glyph(type) {
  const W = '#fff';
  switch (type) {
    case 'best': {
      const pts = [];
      for (let k = 0; k < 10; k++) {
        const a = (-90 + k * 36) * Math.PI / 180, r = k % 2 ? 5.8 : 13.5;
        pts.push((24 + r * Math.cos(a)).toFixed(1) + ',' + (25 + r * Math.sin(a)).toFixed(1));
      }
      return `<polygon points="${pts.join(' ')}" fill="${W}"/>`;
    }
    case 'excellent':
      return `<path d="M13.5 22.5h5v13h-5z M20.5 35.5h10.6c1.3 0 2.4-.9 2.7-2.2l1.8-8.2c.3-1.6-.9-3.1-2.5-3.1h-5.6l1-5.1c.3-1.5-.8-3-2.4-3h-.4l-5.2 8.4z" fill="${W}"/>`;
    case 'good':
      return `<path d="M14 24.5l7 7 13.5-14" stroke="${W}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 'book':
      return `<path d="M12.5 15.5h8.5c1.8 0 2.7 1.1 2.7 2.6v16.4c-.3-1.3-1.3-2.1-2.7-2.1h-8.5z M35.5 15.5H27c-1.8 0-2.7 1.1-2.7 2.6v16.4c.3-1.3 1.3-2.1 2.7-2.1h8.5z" fill="${W}"/>`;
    case 'forced':
      return `<path d="M13 24h20 M26 17l7 7-7 7" stroke="${W}" stroke-width="4.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 'miss':
      return `<path d="M16.5 16.5l15 15 M31.5 16.5l-15 15" stroke="${W}" stroke-width="5" stroke-linecap="round"/>`;
    default: {
      const sym = CLS[type].symbol;
      const fs = sym.length > 1 ? 21 : 27;
      return `<text x="24" y="${sym.length > 1 ? 31.5 : 33.5}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="${fs}" fill="${W}" letter-spacing="-1">${esc(sym)}</text>`;
    }
  }
}
function iconCore(type) {
  return `<circle cx="24" cy="25.5" r="22" fill="rgba(0,0,0,.35)"/><circle cx="24" cy="24" r="22" fill="${CLS[type].color}"/>${glyph(type)}`;
}
function iconSvg(type, size = 18) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 48 48" aria-label="${esc(CLS[type].label)}">${iconCore(type)}</svg>`;
}
const boardBadge = type => `<g transform="translate(64 -12) scale(.9)">${iconCore(type)}</g>`;

const FIG = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞' };
function sanHtml(san) {
  if (!san) return '';
  if (!settings.figurines) return esc(san);
  let s = esc(san).replace(/=([QRBN])/, (_, p) => '=<span class="fig">' + FIG[p] + '︎</span>');
  s = s.replace(/^([KQRBN])/, (_, p) => '<span class="fig">' + FIG[p] + '︎</span>');
  return s;
}
const moveNum = n => n.moveNumber + (n.color === 'w' ? '.' : '…');
const moveLabel = n => `${moveNum(n)} ${sanHtml(n.san)}`;

// =====================================================================  Utilitaires UI
let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', err);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), err ? 5000 : 2600);
}

function throttleRaf(fn) {
  let queued = false;
  return () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fn(); }); };
}
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

let actx = null;
function playSound(node) {
  if (!settings.sound || !node) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime;
    const capture = !!node.captured;
    const check = /[+#]/.test(node.san || '');
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = 'triangle';
    const f0 = check ? 420 : capture ? 190 : 270;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.5, t + 0.09);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(capture ? 0.45 : 0.28, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    o.connect(g).connect(actx.destination);
    o.start(t);
    o.stop(t + 0.14);
  } catch { /* son indisponible */ }
}

async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg || 'Copié dans le presse-papiers'); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(msg || 'Copié'); } catch { toast('Copie impossible', true); }
    ta.remove();
  }
}
function download(name, text) {
  downloadBlob(name, new Blob([text], { type: 'application/x-chess-pgn' }));
}
function downloadBlob(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// =====================================================================  Échiquier
function destsOf(chess) {
  const m = new Map();
  for (const mv of chess.moves({ verbose: true })) {
    if (!m.has(mv.from)) m.set(mv.from, []);
    m.get(mv.from).push(mv.to);
  }
  return m;
}

function initBoard() {
  cg = Chessground($('#board'), {
    fen: cur.fen,
    orientation,
    coordinates: true,
    animation: { enabled: settings.animation, duration: 180 },
    movable: { free: false, color: 'white', showDests: true, rookCastle: false, events: { after: onUserMove } },
    premovable: { enabled: false },
    draggable: { showGhost: true },
    highlight: { lastMove: true, check: true },
    drawable: {
      enabled: true, visible: true, defaultSnapToValidMove: true,
      brushes: {
        best: { key: 'best', color: '#5fb446', opacity: 0.9, lineWidth: 11 },
        engine: { key: 'eng', color: '#3a7bd5', opacity: 0.8, lineWidth: 11 },
        engine2: { key: 'eng2', color: '#3a7bd5', opacity: 0.42, lineWidth: 8 },
        demo: { key: 'demo', color: '#f59e0b', opacity: 0.9, lineWidth: 11 },
        refute: { key: 'refute', color: '#e0453a', opacity: 0.85, lineWidth: 10 },
        threat: { key: 'threat', color: '#d6332a', opacity: 0.8, lineWidth: 11 },
        threat2: { key: 'threat2', color: '#d6332a', opacity: 0.4, lineWidth: 8 },
      },
      onChange: shapes => { if (!demo) { cur.shapes = shapes; saveLocalSoon(); } },
    },
  });
}

function renderBoard() {
  if (!demo && special && special.board) { renderSpecialBoard(); return; }
  const inDemo = !!demo;
  const fen = inDemo ? demo.fens[demo.idx] : cur.fen;
  const chess = new Chess(fen);
  const turn = chess.turn() === 'w' ? 'white' : 'black';
  let lastMove;
  const custom = new Map();
  if (inDemo) {
    if (demo.idx > 0) { const m = demo.moves[demo.idx - 1]; lastMove = [m.from, m.to]; }
    else if (demo.base.from) lastMove = [demo.base.from, demo.base.to];
  } else if (cur.from) {
    lastMove = [cur.from, cur.to];
    if (cur.cls && settings.showClsIcons && !hideCls()) {
      custom.set(cur.from, 'cls-' + cur.cls.type);
      custom.set(cur.to, 'cls-' + cur.cls.type);
    }
  }
  cg.set({
    fen,
    orientation,
    turnColor: turn,
    lastMove,
    check: chess.inCheck() ? turn : false,
    animation: { enabled: settings.animation },
    movable: { color: inDemo || !userCanMove(turn) ? undefined : turn, dests: inDemo || !userCanMove(turn) ? new Map() : destsOf(chess) },
    highlight: { custom },
  });
  cg.setShapes(inDemo ? [] : (cur.shapes || []));
  renderShapes();
  $('#board-wrap').classList.toggle('demo', inDemo);
  $('#demo-flag').classList.toggle('hidden', !inDemo);
}

const SHOW_BEST_FOR = new Set(['excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder']);
const SHOW_REFUTE_FOR = new Set(['inaccuracy', 'mistake', 'blunder']);
// Réponse adverse qui punit le coup joué (flèche rouge)
function refutationOf(node) {
  if (!node.cls || !SHOW_REFUTE_FOR.has(node.cls.type)) return null;
  const l = node.analysis && node.analysis.lines[0];
  return l && l.pv && l.pv[0] ? l : null;
}
function renderShapes() {
  const s = [];
  if (!demo && special && special.board) { cg.setAutoShapes(special.shapes || []); return; }
  const engineHidden = !!(special && special.hideEngine);
  if (demo) {
    const nxt = demo.moves[demo.idx];
    if (nxt) s.push({ orig: nxt.from, dest: nxt.to, brush: 'demo' });
  } else {
    if (cur.cls && settings.showClsIcons && cur.to && !hideCls()) s.push({ orig: cur.to, customSvg: { html: boardBadge(cur.cls.type) } });
    if (cur.cls && settings.showBestArrow && !hideCls() && !cur.cls.isBest && cur.cls.bestUci && SHOW_BEST_FOR.has(cur.cls.type)) {
      s.push({ orig: cur.cls.bestUci.slice(0, 2), dest: cur.cls.bestUci.slice(2, 4), brush: 'best' });
    }
    if (special && special.kind === 'guess' && special.feedback && special.feedback.node === cur && special.feedback.guessArrow) {
      const [o, d] = special.feedback.guessArrow;
      s.push({ orig: o, dest: d, brush: 'demo' });
    }
    const ref = settings.showRefuteArrow && !threatMode && !engineHidden ? refutationOf(cur) : null;
    if (ref) s.push({ orig: ref.pv[0].slice(0, 2), dest: ref.pv[0].slice(2, 4), brush: 'refute' });
    if (engineHidden) { /* rien */ } else if (threatMode && settings.engineOn) {
      threatLines().slice(0, 2).forEach((l, i) => {
        if (l.pv && l.pv[0]) s.push({ orig: l.pv[0].slice(0, 2), dest: l.pv[0].slice(2, 4), brush: i === 0 ? 'threat' : 'threat2' });
      });
    } else if (settings.engineOn && settings.showEngineArrows && !review.running && !batch.running) {
      const lines = displayLines();
      lines.slice(0, Math.min(settings.multipv, 3)).forEach((l, i) => {
        if (l.pv && l.pv[0] && !(ref && ref.pv[0] === l.pv[0])) s.push({ orig: l.pv[0].slice(0, 2), dest: l.pv[0].slice(2, 4), brush: i === 0 ? 'engine' : 'engine2' });
      });
    }
  }
  cg.setAutoShapes(s);
}

function onUserMove(orig, dest) {
  if (demo) return;
  const chess = new Chess(special && special.board ? special.fen : cur.fen);
  const p = chess.get(orig);
  if (p && p.type === 'p' && (dest[1] === '8' || dest[1] === '1')) {
    askPromotion(orig, dest, p.color);
    return;
  }
  playUserMove({ from: orig, to: dest });
}

function playUserMove(mv) {
  stopAutoplay();
  if (special && special.board) { puzzleMove(mv); return; }
  if (special && special.kind === 'guess') { guessMove(mv); return; }
  const child = tree.addMove(cur, mv);
  if (!child) { renderBoard(); return; }
  if (!nodeIndex.has(child.id)) movesDirty = true;
  playSound(child);
  goTo(child, { sound: false });
  saveLocalSoon();
  if (special && special.kind === 'play') afterUserPlay();
}
// Le joueur peut-il bouger les pièces de ce camp ?
function userCanMove(turnColor) {
  if (!special) return true;
  if (special.kind === 'play') return !special.over && !special.thinking && turnColor[0] === special.userColor;
  if (special.kind === 'guess') return !!special.awaiting && !special.checking;
  return true;
}
const navLocked = () => !!(special && special.lockNav && !demo);
// En partie contre le moteur sans évaluation, on ne dévoile pas la qualité des coups
const hideCls = () => !!(special && special.kind === 'play' && special.hideEngine);

function askPromotion(orig, dest, color) {
  const box = $('#promo');
  const col = color === 'w' ? 'white' : 'black';
  box.innerHTML = `<div class="promo-box cg-wrap">${['queen', 'rook', 'bishop', 'knight']
    .map(r => `<piece class="${r} ${col}" data-role="${r}" title="${{ queen: 'Dame', rook: 'Tour', bishop: 'Fou', knight: 'Cavalier' }[r]}"></piece>`).join('')}</div>`;
  box.classList.remove('hidden');
  pendingPromotion = { orig, dest };
}
$('#promo').addEventListener('click', e => {
  const r = e.target.closest('piece');
  const p = pendingPromotion;
  $('#promo').classList.add('hidden');
  pendingPromotion = null;
  if (!r || !p) { renderBoard(); return; }
  const promo = { queen: 'q', rook: 'r', bishop: 'b', knight: 'n' }[r.dataset.role];
  playUserMove({ from: p.orig, to: p.dest, promotion: promo });
});

function flip() {
  orientation = orientation === 'white' ? 'black' : 'white';
  cg.set({ orientation });
  renderPlayers();
  renderEvalBar();
}

// =====================================================================  Navigation
function goTo(node, { sound = true, fromAutoplay = false } = {}) {
  if (!node) return;
  if (!fromAutoplay) stopAutoplay();
  if (pendingPromotion) { $('#promo').classList.add('hidden'); pendingPromotion = null; }
  const forward = node.parent === cur;
  cur = node;
  if (sound && forward) playSound(node);
  renderAll();
  startLive();
}
function next() { if (demo) return demoGo(demo.idx + 1); if (navLocked()) return; if (cur.children[0]) goTo(cur.children[0]); }
function prev() { if (demo) return demoGo(demo.idx - 1); if (navLocked()) return; if (cur.parent) goTo(cur.parent); }
function first() { if (demo) return demoGo(0); if (navLocked()) return; goTo(tree.root); }
function last() { if (demo) return demoGo(demo.moves.length); if (navLocked()) return; goTo(cur.mainlineEnd()); }

// Lecture automatique de la ligne courante
function toggleAutoplay() {
  if (demo) { demo.playing ? pauseDemo() : playDemo(); return; }
  if (navLocked()) return;
  if (autoplay) { stopAutoplay(); return; }
  let path = null;
  if (!cur.children[0]) {
    if (cur === tree.root) { toast('Aucun coup à rejouer'); return; }
    path = cur.path();
    goTo(path[0]);
  }
  autoplay = { path, idx: 1, timer: null };
  $('#btn-play').classList.add('playing');
  const step = () => {
    if (!autoplay) return;
    let nxt = null;
    if (autoplay.path && autoplay.idx < autoplay.path.length) nxt = autoplay.path[autoplay.idx++];
    else { autoplay.path = null; nxt = cur.children[0]; }
    if (!nxt) { stopAutoplay(); return; }
    goTo(nxt, { fromAutoplay: true });
    autoplay.timer = setTimeout(step, settings.speed);
  };
  autoplay.timer = setTimeout(step, path ? Math.min(600, settings.speed) : 150);
}
function stopAutoplay() {
  if (!autoplay) return;
  clearTimeout(autoplay.timer);
  autoplay = null;
  $('#btn-play').classList.remove('playing');
}

// =====================================================================  Démonstration d'une ligne
function startDemo(baseNode, pv, label) {
  if (!pv || !pv.length) return;
  stopAutoplay();
  const chess = new Chess(baseNode.fen);
  const moves = [];
  const fens = [baseNode.fen];
  for (const uci of pv) {
    try {
      const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      moves.push({ from: m.from, to: m.to, san: m.san, color: m.color, captured: m.captured, promotion: m.promotion });
      fens.push(chess.fen());
    } catch { break; }
  }
  if (!moves.length) return;
  if (demo) clearTimeout(demo.timer);
  demo = { base: baseNode, moves, fens, idx: 0, label, playing: true, timer: null, noTree: !baseNode.children };
  if (engine) engine.stop();
  renderAll();
  renderEngine();
  scheduleDemo(700);
}
function scheduleDemo(delay) {
  if (!demo) return;
  clearTimeout(demo.timer);
  if (!demo.playing) return;
  if (demo.idx >= demo.moves.length) { demo.playing = false; renderDemo(); return; }
  demo.timer = setTimeout(() => {
    if (!demo) return;
    demo.idx++;
    playSound(demo.moves[demo.idx - 1]);
    renderBoard();
    renderDemo();
    scheduleDemo(settings.speed);
  }, delay ?? settings.speed);
}
function demoGo(i) {
  if (!demo) return;
  const idx = Math.max(0, Math.min(demo.moves.length, i));
  if (idx === demo.idx) return;
  if (idx === demo.idx + 1) playSound(demo.moves[idx - 1]);
  demo.idx = idx;
  demo.playing = false;
  clearTimeout(demo.timer);
  renderBoard();
  renderDemo();
}
function playDemo() {
  if (!demo) return;
  if (demo.idx >= demo.moves.length) { demo.idx = 0; renderBoard(); }
  demo.playing = true;
  renderDemo();
  scheduleDemo(demo.idx === 0 ? 500 : 250);
}
function pauseDemo() { if (!demo) return; demo.playing = false; clearTimeout(demo.timer); renderDemo(); }
function exitDemo() {
  if (!demo) return;
  clearTimeout(demo.timer);
  demo = null;
  if (special && special.board) cg.set({ animation: { enabled: false } });
  renderAll();
  startLive();
}
function demoToTree() {
  if (!demo || demo.noTree) return;
  const upto = demo.idx || demo.moves.length;
  let n = demo.base;
  for (const m of demo.moves.slice(0, upto)) {
    const c = tree.addMove(n, { from: m.from, to: m.to, promotion: m.promotion });
    if (!c) break;
    n = c;
  }
  clearTimeout(demo.timer);
  demo = null;
  movesDirty = true;
  goTo(n);
  saveLocalSoon();
  toast('Ligne ajoutée comme variante');
}

function renderDemo() {
  const p = $('#demo-panel');
  if (!demo) { p.classList.add('hidden'); p.innerHTML = ''; return; }
  p.classList.remove('hidden');
  let line = '';
  demo.moves.forEach((m, k) => {
    const ply = demo.base.ply + k + 1;
    const num = Math.floor((ply + 1) / 2);
    if (m.color === 'w') line += `<span class="num">${num}.</span>`;
    else if (k === 0) line += `<span class="num">${num}…</span>`;
    const cls = k === demo.idx - 1 ? 'active' : k >= demo.idx ? 'future' : '';
    line += `<span class="dm ${cls}" data-k="${k + 1}">${sanHtml(m.san)}</span> `;
  });
  p.innerHTML = `
    <div class="demo-title">▶ ${esc(demo.label)}<span class="grow"></span><span class="muted">${demo.idx} / ${demo.moves.length}</span></div>
    <div class="demo-line"><span class="dm ${demo.idx === 0 ? 'active' : ''}" data-k="0" title="Position de départ">⌂</span> ${line}</div>
    <div class="demo-actions">
      <button class="btn" data-d="first" title="Début">⏮</button>
      <button class="btn" data-d="prev" title="Précédent (←)">◀</button>
      <button class="btn demo-btn" data-d="play">${demo.playing ? '⏸ Pause' : '▶ Lecture'}</button>
      <button class="btn" data-d="next" title="Suivant (→)">▶</button>
      <button class="btn" data-d="last" title="Fin">⏭</button>
      <span class="grow"></span>
      ${demo.noTree ? '' : `<button class="btn" data-d="add" title="Garder cette ligne dans l'arbre des variantes">＋ Variante</button>`}
      <button class="btn" data-d="exit" title="Quitter la démonstration (Échap)">✕ Quitter</button>
    </div>`;
}
$('#demo-panel').addEventListener('click', e => {
  const d = e.target.closest('[data-d]');
  const k = e.target.closest('[data-k]');
  if (k) { demoGo(+k.dataset.k); return; }
  if (!d) return;
  ({
    first: () => demoGo(0), prev: () => demoGo(demo.idx - 1), next: () => demoGo(demo.idx + 1),
    last: () => demoGo(demo.moves.length), play: () => (demo.playing ? pauseDemo() : playDemo()),
    add: demoToTree, exit: exitDemo,
  })[d.dataset.d]?.();
});

// =====================================================================  Moteur (analyse en direct)
const FALLBACK = { 'full-mt': 'lite-mt', 'lite-mt': 'lite-single' };
const FLAVOR_SHORT = { 'full-mt': 'complet', 'lite-mt': 'lite multi-thread', 'lite-single': 'lite 1 thread' };
function getEngine() {
  if (!enginePromise) {
    const make = flavor => new Engine({ flavor, threads: settings.threads, hash: settings.hash });
    const start = flavor => {
      engine = make(flavor);
      renderEngine();
      return engine.init().catch(err => {
        const next = FALLBACK[flavor];
        if (!next) throw err;
        console.warn(`Moteur ${flavor} indisponible, repli sur ${next}`, err);
        engine.terminate();
        return start(next);
      });
    };
    enginePromise = start(settings.flavor)
      .then(e => {
        renderEngineName();
        renderEngine();
        if (e.flavor !== settings.flavor && !sessionStorage.getItem('chesstrain.fallback')) sessionStorage.setItem('chesstrain.fallback', '1'), toast(`Stockfish ${FLAVOR_SHORT[settings.flavor]} indisponible dans ce navigateur : version ${FLAVOR_SHORT[e.flavor]} utilisée`, true);
        return e;
      });
    enginePromise.catch(err => {
      toast('Moteur indisponible : ' + err.message, true);
      $('#engine-status').textContent = 'moteur indisponible';
    });
  }
  return enginePromise;
}
function renderEngineName() {
  if (!engine) return;
  const mt = ENGINE_FLAVORS[engine.flavor].threads;
  $('#engine-name').textContent = (engine.name || 'Stockfish').replace(/\s+by.*$/i, '') + (mt ? ` · ${engine.threads} threads` : '');
}
function restartEngine() {
  if (review.running) { toast('Paramètres appliqués après la revue'); return; }
  if (engine) engine.terminate();
  engine = null;
  enginePromise = null;
  startLive();
}

function legalCount(fen) { return new Chess(fen).moves().length; }

function startLive() {
  const node = cur;
  const token = ++liveToken;
  live = { node, depth: 0, lines: [], done: false, threat: false };
  if (node.terminal === undefined) node.terminal = terminalScore(node.fen);
  if (!settings.engineOn || review.running || batch.running || demo || node.terminal || (special && special.hideEngine)) {
    if (engine && !review.running && !batch.running) engine.stop();
    live.done = true;
    renderEngine();
    renderEvalBar();
    return;
  }
  if (threatMode) { startThreat(node, token); return; }
  const target = settings.liveDepth || 0;
  const wantLines = Math.min(Math.max(2, settings.multipv), legalCount(node.fen));
  if (target && node.analysis && node.analysis.depth >= target && node.analysis.lines.length >= wantLines) {
    live.done = true;
    if (engine) engine.stop();
    renderEngine();
    return;
  }
  renderEngine();
  getEngine().then(eng => {
    if (token !== liveToken) return;
    eng.analyze({
      fen: tree.startFen, moves: node.uciPath(), turn: node.turn,
      depth: target || undefined, infinite: !target, multipv: Math.max(2, settings.multipv),
      onUpdate: res => { if (token === liveToken) onLive(node, res, false); },
    }).then(res => { if (res && token === liveToken) onLive(node, res, true); });
  }).catch(() => {});
}

// Mode menace : on analyse la position où l'adversaire rejouerait (coup nul)
function startThreat(node, token) {
  const tfen = nullMoveFen(node.fen);
  live.threat = true;
  live.tfen = tfen;
  if (!tfen) { live.done = true; if (engine) engine.stop(); renderEngine(); renderShapes(); return; }
  renderEngine();
  getEngine().then(eng => {
    if (token !== liveToken) return;
    eng.analyze({
      fen: tfen, moves: [], turn: tfen.split(' ')[1], depth: Math.min(settings.liveDepth || 20, 20),
      multipv: Math.max(2, settings.multipv),
      onUpdate: res => { if (token === liveToken) onThreat(node, res, false); },
    }).then(res => { if (res && token === liveToken) onThreat(node, res, true); });
  }).catch(() => {});
}
function onThreat(node, res, final) {
  if (node !== cur || !live || live.node !== node || !live.threat) return;
  live.depth = res.depth;
  live.lines = res.lines;
  live.nps = res.nps;
  if (final) live.done = true;
  engineRender();
}
function threatLines() { return live && live.threat && live.node === cur ? live.lines : []; }
function toggleThreat(on = !threatMode) {
  threatMode = on;
  $('#btn-threat').classList.toggle('on', threatMode);
  if (threatMode && !settings.engineOn) toggleEngine(true);
  else { startLive(); renderEngine(); renderShapes(); }
}
// Résumé en clair de la menace
function threatSummary(l, tfen) {
  const who = tfen.split(' ')[1];
  if (l.score.type === 'mate' && l.score.value !== 0 && (who === 'w') === (l.score.value > 0)) return `Menace de mat en ${Math.abs(l.score.value)} !`;
  const sw = materialSwing(tfen, l.pv, who);
  const san = uciToSan(tfen, l.pv[0]);
  if (sw.delta >= 2 && sw.wonBiggest) return `Menace ${sanHtml(san)}, qui gagnerait ${PIECE_NAME[sw.wonBiggest]}.`;
  const now = cur.analysis && cur.analysis.lines[0];
  if (now) {
    const gain = winChanceFor(l.score, who) - winChanceFor(now.score, who);
    if (gain < 0.08) return 'Pas de menace sérieuse : le coup adverse le plus fort ne change presque rien.';
  }
  return `Idée adverse : ${sanHtml(san)}.`;
}

function onLive(node, res, final) {
  if (node !== cur || !live || live.node !== node) return;
  const stored = node.analysis;
  live.nps = res.nps;
  if (final) live.done = true;
  if (!stored || res.depth >= stored.depth) {
    live.depth = res.depth;
    live.lines = res.lines;
    if (res.lines.length && res.depth >= 8 &&
        (!stored || res.depth > stored.depth || res.lines.length >= stored.lines.length)) {
      const changed = !stored || stored.depth !== res.depth || final;
      node.analysis = { depth: res.depth, lines: res.lines.map(l => ({ score: l.score, pv: l.pv.slice(0, 16), depth: l.depth })) };
      if (changed) reclassifySoon(node);
    }
  }
  engineRender();
}

function displayLines() {
  if (live && live.node === cur && live.lines.length && !live.threat) return live.lines;
  return cur.analysis ? cur.analysis.lines : [];
}
function displayDepth() {
  if (live && live.node === cur && live.lines.length && !live.threat) return live.depth;
  return cur.analysis ? cur.analysis.depth : 0;
}

const engineRender = throttleRaf(() => { renderEngine(); renderEvalBar(); renderShapes(); });

function pvHtml(node, pv, max = 14, plain = false) {
  const chess = new Chess(node.fen);
  let out = '';
  let ply = node.ply;
  for (let k = 0; k < Math.min(pv.length, max); k++) {
    let m;
    try { m = chess.move({ from: pv[k].slice(0, 2), to: pv[k].slice(2, 4), promotion: pv[k][4] }); } catch { break; }
    ply++;
    const num = Math.floor((ply + 1) / 2);
    if (!plain) {
      if (m.color === 'w') out += `<span class="num">${num}.</span>`;
      else if (k === 0) out += `<span class="num">${num}…</span>`;
    }
    out += `<span class="pvm" data-k="${k}">${sanHtml(m.san)}</span> `;
  }
  return out;
}

function renderEngine() {
  const box = $('.engine-box');
  box.classList.toggle('engine-off', !settings.engineOn);
  $('#engine-toggle').checked = settings.engineOn;
  $('#mpv-val').textContent = settings.multipv;
  const linesEl = $('#engine-lines');
  const evalEl = $('#engine-eval');
  const status = $('#engine-status');
  const term = cur.terminal === undefined ? (cur.terminal = terminalScore(cur.fen)) : cur.terminal;

  if (term) {
    evalEl.textContent = formatScore(term);
    status.textContent = term.type === 'mate' ? 'échec et mat' : 'partie nulle';
    linesEl.innerHTML = '';
    return;
  }
  const lines = displayLines();
  const depth = displayDepth();
  evalEl.textContent = lines[0] ? formatScore(lines[0].score) : (settings.engineOn ? '…' : '–');
  if (!settings.engineOn) status.textContent = 'moteur coupé (E)';
  else if (review.running) status.textContent = 'revue en cours…';
  else if (batch.running) status.textContent = 'analyse par lot en cours…';
  else if (demo) status.textContent = 'en pause (démonstration)';
  else if (special && special.hideEngine) status.textContent = 'masqué pendant l\'exercice';
  else if (threatMode) {
    const knps = live && live.nps ? ` · ${(live.nps / 1000).toFixed(0)} kn/s` : '';
    status.textContent = live && live.depth ? `menace · prof. ${live.depth}${knps}${live.done ? ' ✓' : ''}` : 'menace · calcul…';
  } else if (engine && !engine.ready && !(live && live.done)) status.textContent = engine.flavor === 'full-mt' ? 'chargement du moteur complet (≈ 95 Mo)…' : 'chargement du moteur…';
  else {
    const knps = live && live.nps ? ` · ${(live.nps / 1000).toFixed(0)} kn/s` : '';
    status.textContent = depth ? `prof. ${depth}${settings.liveDepth ? '/' + settings.liveDepth : ''}${knps}${live && live.done ? ' ✓' : ''}` : 'calcul…';
  }
  if (!settings.engineOn || demo || (special && special.hideEngine)) { linesEl.innerHTML = ''; return; }
  if (threatMode) {
    const tl = threatLines();
    if (live && live.threat && !live.tfen) { linesEl.innerHTML = `<div class="threat-note">Le camp au trait est en échec : pas de menace à calculer, il faut parer l'échec.</div>`; return; }
    if (!tl.length) { linesEl.innerHTML = `<div class="threat-note">Calcul de la menace adverse…</div>`; return; }
    let th = `<div class="threat-note">⚠ ${threatSummary(tl[0], live.tfen)}</div>`;
    tl.slice(0, Math.min(settings.multipv, 3)).forEach((l, i) => {
      th += `<div class="pv threat" data-i="${i}"><span class="pv-eval threat">${i === 0 ? 'Menace' : 'Idée ' + (i + 1)}</span>
        <span class="pv-moves">${pvHtml({ fen: live.tfen, ply: cur.ply }, l.pv, 8, true)}</span><span class="pv-score muted">${formatScore(l.score)}</span></div>`;
    });
    linesEl.innerHTML = th;
    return;
  }
  const n = Math.min(settings.multipv, Math.max(lines.length, 1));
  let html = '';
  for (let i = 0; i < n; i++) {
    const l = lines[i];
    if (!l) { html += `<div class="pv"><span class="pv-eval">…</span><span class="pv-moves muted">calcul en cours…</span></div>`; continue; }
    const neg = whiteWinChance(l.score) < 0.5;
    html += `<div class="pv" data-i="${i}"><span class="pv-eval ${neg ? 'neg' : ''}">${formatScore(l.score)}</span>
      <span class="pv-moves">${pvHtml(cur, l.pv)}</span>
      <button class="pv-demo" data-demo="${i}" title="Démontrer cette ligne automatiquement">▶ Démo</button></div>`;
  }
  linesEl.innerHTML = html;
}

$('#engine-lines').addEventListener('click', e => {
  if (threatMode) return;
  const lines = displayLines();
  const d = e.target.closest('[data-demo]');
  if (d) {
    const l = lines[+d.dataset.demo];
    if (l) startDemo(cur, l.pv, `Ligne du moteur ${formatScore(l.score)}`);
    return;
  }
  const m = e.target.closest('.pvm');
  if (m) {
    const l = lines[+m.closest('.pv').dataset.i];
    if (!l) return;
    let n = cur;
    for (const uci of l.pv.slice(0, +m.dataset.k + 1)) {
      const c = tree.addMove(n, { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if (!c) break;
      n = c;
    }
    movesDirty = true;
    goTo(n);
    saveLocalSoon();
  }
});

// =====================================================================  Classification
const reclassifyQueue = new Set();
const reclassifySoon = node => { reclassifyQueue.add(node); doReclassify(); };
const doReclassify = debounce(() => {
  const std = tree.isStandardStart;
  let changed = false;
  for (const node of reclassifyQueue) {
    for (const n of [node, ...node.children]) {
      if (!n.parent) continue;
      const c = classifyNode(n, { standardStart: std });
      if (!c) continue;
      if (!n.cls || n.cls.type !== c.type) changed = true;
      n.cls = c;
    }
  }
  reclassifyQueue.clear();
  if (changed) { movesDirty = true; renderMoves(); }
  renderCoach();
  renderShapes();
  renderBoardHighlights();
  renderGraphs();
  renderPlayers();
  if (isTab('review')) renderReview();
  saveLocalSoon();
}, 200);

function renderBoardHighlights() {
  if (demo || !cur.from) return;
  const custom = new Map();
  if (cur.cls && settings.showClsIcons && !hideCls()) { custom.set(cur.from, 'cls-' + cur.cls.type); custom.set(cur.to, 'cls-' + cur.cls.type); }
  cg.set({ highlight: { custom } });
}

function reclassifyAll() {
  const std = tree.isStandardStart;
  for (const n of tree.allNodes()) if (n.parent) n.cls = classifyNode(n, { standardStart: std });
  movesDirty = true;
}

// =====================================================================  Revue complète
async function startReview() {
  if (batch.running) { toast('Analyse par lot en cours : attendez la fin ou interrompez-la'); return; }
  if (special) exitSpecial();
  if (review.running) {
    if (!review.cancel) { toast('Revue déjà en cours…'); return; }
    await review.promise; // une revue annulée (ex. nouvel import) se termine d'abord
    if (review.running) return;
  }
  let finish;
  const promise = new Promise(r => { finish = r; });
  try { await runReview(promise); } finally { finish(); }
}

async function runReview(promise) {
  const main = tree.mainline();
  if (main.length < 2) { toast('Aucun coup à analyser'); return; }
  stopAutoplay();
  if (demo) { clearTimeout(demo.timer); demo = null; }
  let eng;
  try { eng = await getEngine(); } catch { return; }
  review = { running: true, cancel: false, done: 0, total: main.length, phase: 'analyse', promise };
  const reviewedTree = tree;
  liveToken++;
  eng.stop();
  selectTab('review');
  renderAll();
  const progressRender = throttleRaf(() => {
    renderReviewProgress();
    renderGraphs();
    if (movesDirty) renderMoves();
    if (cur.cls) { renderCoach(); renderShapes(); renderBoardHighlights(); }
  });
  let ok = false;
  try {
    ok = await reviewGame(eng, reviewedTree, {
      depth: settings.reviewDepth,
      verify: settings.verifyCritical,
      onProgress: (i, total, n, phase) => { review.done = i; review.total = total; review.phase = phase; movesDirty = true; progressRender(); },
      isCancelled: () => review.cancel || tree !== reviewedTree,
    });
  } catch (e) {
    console.error(e);
    toast('Erreur pendant la revue : ' + e.message, true);
  }
  review.running = false;
  reclassifyAll();
  renderAll();
  renderReview();
  saveLocalSoon();
  if (ok) {
    saveCurrentToLibrary({ reviewed: true });
    toast('Revue terminée ✓');
    const b = $('#review-badge');
    b.textContent = '✓';
    b.classList.remove('hidden');
  } else if (review.cancel) toast('Revue interrompue');
  startLive();
}

function renderReviewProgress() {
  const bar = $('#review-progress');
  if (!bar) { renderReview(); return; }
  const pct = review.total ? Math.round(100 * review.done / review.total) : 0;
  bar.style.width = pct + '%';
  const t = $('#review-progress-text');
  if (t) t.textContent = reviewProgressText();
}
function reviewProgressText() {
  if (review.phase === 'verify') return `Vérification des moments critiques : ${review.done} / ${review.total} (prof. ${Math.min(settings.reviewDepth + 4, 26)})`;
  return `Analyse des positions : ${review.done} / ${review.total} (prof. ${settings.reviewDepth})`;
}

function playerName(color) {
  const h = tree.headers;
  const v = color === 'w' ? h.White : h.Black;
  return v && v !== '?' ? v : color === 'w' ? 'Blancs' : 'Noirs';
}

function renderReview() {
  const c = $('#review-content');
  const main = tree.mainline();
  if (main.length < 2) {
    c.innerHTML = `<div class="review-start"><div style="font-size:40px">📊</div><p>Importez une partie (PGN) ou jouez des coups, puis lancez la revue pour obtenir la classification de chaque coup, la précision des joueurs et le graphique d'évaluation.</p><button class="btn primary" data-act="import">Importer une partie</button></div>`;
    return;
  }
  if (review.running) {
    const pct = review.total ? Math.round(100 * review.done / review.total) : 0;
    c.innerHTML = `<div class="review-start">
      <div style="font-size:34px">⚙️</div>
      <p id="review-progress-text">${reviewProgressText()}</p>
      <div class="progress"><div id="review-progress" style="width:${pct}%"></div></div>
      <button class="btn" data-act="cancel-review">Interrompre</button></div>
      <div class="graph-box big" id="graph-big"></div>`;
    renderGraphs();
    return;
  }
  const sum = summarize(tree);
  const analyzed = sum.w.analyzed + sum.b.analyzed;
  const totalMoves = main.length - 1;
  const depthOpts = [10, 12, 14, 16, 18, 20].map(d => `<option value="${d}" ${d === settings.reviewDepth ? 'selected' : ''}>${d}</option>`).join('');
  let html = `<div class="review-actions">
      <button class="btn primary" data-act="start-review">${analyzed ? '↻ Relancer la revue' : '⚡ Lancer la revue complète'}</button>
      <label class="check">Profondeur <select id="review-depth">${depthOpts}</select></label>
      <span class="muted">${analyzed}/${totalMoves} coups classés</span>
    </div>`;
  if (!analyzed) {
    html += `<div class="review-start"><p>Stockfish va analyser chaque position de la ligne principale (${totalMoves} coups) puis classer les coups : <b>Brillant</b>, <b>Très bon</b>, <b>Meilleur</b>, <b>Excellent</b>, <b>Bon</b>, <b>Théorique</b>, <b>Imprécision</b>, <b>Erreur</b>, <b>Manqué</b>, <b>Gaffe</b>.</p></div>`;
    c.innerHTML = html;
    return;
  }
  const accTxt = a => (a == null ? '–' : a.toFixed(1));
  html += `<div class="acc-cards">
      <div class="acc-card w"><div class="who">♔ ${esc(playerName('w'))}</div><div class="val">${accTxt(sum.w.accuracy)}</div><div class="lbl">Précision</div></div>
      <div class="acc-card b"><div class="who">♚ ${esc(playerName('b'))}</div><div class="val">${accTxt(sum.b.accuracy)}</div><div class="lbl">Précision</div></div>
    </div>
    <div class="graph-box big" id="graph-big"></div>
    <table class="cls-table"><tr><th></th><th>Blancs</th><th>Noirs</th></tr>`;
  for (const t of CLS_ORDER) {
    const w = sum.w.counts[t], b = sum.b.counts[t];
    html += `<tr><td class="lbl">${iconSvg(t, 22)}<span style="color:${CLS[t].color}">${CLS[t].label}</span></td>
      <td class="cnt ${w ? '' : 'zero'}" data-jump="${t}" data-color="w" title="Aller au prochain coup « ${CLS[t].label} » des Blancs">${w}</td>
      <td class="cnt ${b ? '' : 'zero'}" data-jump="${t}" data-color="b" title="Aller au prochain coup « ${CLS[t].label} » des Noirs">${b}</td></tr>`;
  }
  html += `</table>`;
  if (timeMap().size) html += `<h3 class="sec">Temps de réflexion</h3><div class="time-box" id="time-box"></div>`;
  const key = main.filter(n => n.cls && ['brilliant', 'great', 'miss', 'blunder', 'mistake'].includes(n.cls.type));
  if (key.length) {
    html += `<h3 class="sec">Moments clés</h3><div class="key-moments">`;
    for (const n of key) {
      const why = explainNode(n, sanHtml);
      html += `<div class="km" data-id="${n.id}">${iconSvg(n.cls.type, 22)}<span class="km-text"><b>${moveLabel(n)}</b> ${CLS[n.cls.type].phrase}${why ? `<span class="km-why">${why}</span>` : ''}</span>
        ${!n.cls.isBest && n.cls.bestSan ? `<span class="km-best">meilleur : <b>${sanHtml(n.cls.bestSan)}</b></span>` : ''}</div>`;
    }
    html += `</div>`;
  }
  c.innerHTML = html;
  renderGraphs();
}

$('#review-content').addEventListener('click', e => {
  const a = e.target.closest('[data-act]');
  if (a) {
    if (a.dataset.act === 'start-review') startReview();
    if (a.dataset.act === 'cancel-review') { review.cancel = true; engine && engine.stop(); }
    if (a.dataset.act === 'import') openImport();
    return;
  }
  const j = e.target.closest('[data-jump]');
  if (j && !j.classList.contains('zero')) {
    const list = tree.mainline().filter(n => n.cls && n.cls.type === j.dataset.jump && n.color === j.dataset.color);
    const nxt = list.find(n => n.ply > cur.ply) || list[0];
    if (nxt) goTo(nxt);
    return;
  }
  const km = e.target.closest('.km');
  if (km) goTo(tree.findById(+km.dataset.id));
});
$('#review-content').addEventListener('change', e => {
  if (e.target.id === 'review-depth') { settings.reviewDepth = +e.target.value; saveSettings(); }
});

// =====================================================================  Rendu général
function renderAll() {
  renderBoard();
  renderMoves();
  renderCoach();
  renderEngine();
  renderEvalBar();
  renderPlayers();
  renderOpening();
  renderDemo();
  renderGraphs();
  renderTools();
  if (isTab('info')) renderInfo();
  if (isTab('review') && !review.running) renderReview();
  if (isTab('train')) renderTrain();
}

function evalChip(score) {
  if (!score) return '';
  const neg = whiteWinChance(score) < 0.5;
  return `<span class="coach-eval ${neg ? 'neg' : ''}">${formatScore(score)}</span>`;
}

function renderCoach() {
  const c = $('#coach');
  if (demo) { c.classList.add('hidden'); return; }
  c.classList.remove('hidden');
  let html = '';
  if (special) {
    const label = { puzzle: '🧩 Exercice en cours', play: '🤖 Partie contre Stockfish en cours', guess: '🎯 « Devine le coup » en cours' }[special.kind];
    c.innerHTML = `<div class="coach-main"><div class="coach-text">${label} — <a href="#" data-act="train-tab">voir l'onglet Entraînement</a> · <a href="#" data-act="quit-special">quitter</a></div></div>`;
    return;
  }
  if (cur.isRoot) {
    const msg = tree.root.children.length
      ? 'Position de départ. Utilisez <b>→</b>, la molette ou cliquez sur un coup. <b>Espace</b> = lecture automatique.'
      : 'Jouez des coups sur l\'échiquier (glisser ou cliquer) ou <a href="#" data-act="import">importez une partie</a> PGN / FEN.';
    html = `<div class="coach-main"><div class="coach-text" style="font-size:13.5px">${msg}</div></div>`;
  } else if (cur.cls) {
    const t = cur.cls.type;
    const score = nodeScore(cur);
    html = `<div class="coach-main">${iconSvg(t, 34)}<div class="coach-text"><b>${moveLabel(cur)}</b> ${CLS[t].phrase}${cur.cls.partial ? '' : ` <span class="muted" style="font-size:12px">(prof. ${cur.cls.depth})</span>`}${timeChip(cur)}</div>${evalChip(score)}</div>`;
    const why = explainNode(cur, sanHtml);
    if (why) html += `<div class="coach-explain">${why}</div>`;
    const ref = refutationOf(cur);
    if (ref) html += `<div class="coach-refute"><span class="refute-dot"></span>Réfutation : <b>${sanHtml(uciToSan(cur.fen, ref.pv[0]))}</b>
      <button class="btn" data-act="demo-refute" title="Voir comment l'adversaire punit ce coup">▶ Voir la punition</button></div>`;
    if (t === 'best' && !cur.cls.isBest && cur.cls.bestSan) {
      html += `<div class="coach-best">Le moteur proposait aussi <b>${sanHtml(cur.cls.bestSan)}</b> ${evalChip(cur.cls.bestScore)}, de force équivalente.</div>`;
    } else if (!cur.cls.isBest && cur.cls.bestUci && t !== 'book' && t !== 'forced' && cur.cls.bestSan) {
      const lead = t === 'miss' ? 'Il fallait jouer' : 'Le meilleur coup était';
      html += `<div class="coach-best">${lead} <b>${sanHtml(cur.cls.bestSan)}</b> ${evalChip(cur.cls.bestScore)}
        <button class="btn demo-btn" data-act="demo-best" title="Voir la meilleure ligne jouée automatiquement">▶ Démontrer la meilleure ligne</button>
        <button class="btn" data-act="retry" title="Revenir à la position précédente pour chercher le bon coup">↶ Réessayer</button></div>`;
    } else if (t === 'brilliant') {
      html += `<div class="coach-best">Un sacrifice qui fonctionne. <button class="btn demo-btn" data-act="demo-cont">▶ Démontrer la suite</button></div>`;
    } else if (t === 'great') {
      html += `<div class="coach-best">C'était le seul bon coup de la position. <button class="btn demo-btn" data-act="demo-cont">▶ Démontrer la suite</button></div>`;
    }
  } else {
    const score = nodeScore(cur);
    const why = settings.engineOn ? 'analyse en cours…' : 'activez le moteur ou lancez la revue pour classer ce coup';
    html = `<div class="coach-main"><div class="coach-text"><b>${moveLabel(cur)}</b> <span class="muted" style="font-size:13px">${why}</span>${timeChip(cur)}</div>${evalChip(score)}</div>`;
  }
  if (cur.comment) html += `<div class="coach-comment">💬 ${esc(cur.comment)}</div>`;
  c.innerHTML = html;
}
$('#coach').addEventListener('click', e => {
  const a = e.target.closest('[data-act]');
  if (!a) return;
  e.preventDefault();
  const act = a.dataset.act;
  if (act === 'import') openImport();
  if (act === 'train-tab') selectTab('train');
  if (act === 'quit-special') exitSpecial();
  if (act === 'demo-best' && cur.cls && cur.parent) {
    const pv = cur.parent.analysis && cur.parent.analysis.lines[0] && cur.parent.analysis.lines[0].pv[0] === cur.cls.bestUci
      ? cur.parent.analysis.lines[0].pv : cur.cls.bestPv;
    startDemo(cur.parent, pv, `Meilleure ligne au lieu de ${cur.san}`);
  }
  if (act === 'demo-refute') {
    const ref = refutationOf(cur);
    if (ref) startDemo(cur, ref.pv, `Punition de ${cur.san}`);
  }
  if (act === 'demo-cont') {
    const l = cur.analysis && cur.analysis.lines[0];
    if (l) startDemo(cur, l.pv, `Suite après ${cur.san}`);
    else toast('Analyse de la suite pas encore disponible');
  }
  if (act === 'retry' && cur.parent) {
    const color = cur.color === 'w' ? 'Blancs' : 'Noirs';
    goTo(cur.parent);
    toast(`À vous : trouvez un meilleur coup pour les ${color}`);
  }
});

let timeCache = { tree: null, map: new Map(), count: -1 };
function timeMap() {
  const count = tree.mainline().length;
  if (timeCache.tree !== tree || timeCache.count !== count) timeCache = { tree, map: timeSpent(tree), count };
  return timeCache.map;
}
function timeChip(n) {
  const t = timeMap().get(n.id);
  return t == null ? '' : ` <span class="time-chip" title="Temps de réflexion">⏱ ${formatDuration(t)}</span>`;
}

function renderEvalBar() {
  const bar = $('#evalbar');
  if (special && (special.hideEngine || special.board)) {
    bar.querySelector('.evalbar-fill').style.height = '50%';
    bar.querySelector('.evalbar-text').textContent = '?';
    bar.classList.remove('black-better');
    bar.classList.toggle('flipped', orientation === 'black');
    bar.style.opacity = 0.4;
    return;
  }
  const lines = displayLines();
  const term = cur.terminal === undefined ? (cur.terminal = terminalScore(cur.fen)) : cur.terminal;
  const score = term || (lines[0] ? lines[0].score : nodeScore(cur));
  const wc = score ? whiteWinChance(score) : 0.5;
  bar.querySelector('.evalbar-fill').style.height = (wc * 100).toFixed(1) + '%';
  let txt = '';
  if (score) {
    if (score.type === 'mate') txt = score.value === 0 ? (score.mated === 'w' ? '0-1' : '1-0') : 'M' + Math.abs(score.value);
    else txt = score.draw ? '½' : Math.abs(score.value / 100).toFixed(1);
  }
  bar.querySelector('.evalbar-text').textContent = txt;
  bar.classList.toggle('black-better', wc < 0.5);
  bar.classList.toggle('flipped', orientation === 'black');
  bar.style.opacity = settings.engineOn || score ? 1 : 0.4;
}

function material(fen) {
  const v = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let w = 0, b = 0;
  for (const ch of fen.split(' ')[0]) {
    const lower = ch.toLowerCase();
    if (!(lower in v)) continue;
    if (ch === lower) b += v[lower]; else w += v[lower];
  }
  return { w, b };
}

function renderPlayers() {
  const sum = summarize(tree);
  const board = !demo && special && special.board;
  const fen = demo ? demo.fens[demo.idx] : board ? special.fen : cur.fen;
  const mat = material(fen);
  const turn = fen.split(' ')[1];
  const path = cur.path();
  const one = (el, color) => {
    const h = tree.headers;
    const elo = color === 'w' ? h.WhiteElo : h.BlackElo;
    const diff = color === 'w' ? mat.w - mat.b : mat.b - mat.w;
    let clock = null;
    if (!board) for (const n of path) if (n.color === color && n.clock) clock = n.clock;
    const st = sum[color];
    const acc = !board && !special && st.analyzed >= Math.max(1, st.moves * 0.8) ? st.accuracy : null;
    el.classList.toggle('to-move', turn === color);
    const nm = board ? (color === 'w' ? 'Blancs' : 'Noirs') : special && special.kind === 'play' ? (color === special.userColor ? 'Vous' : `Stockfish (${special.level.label})`) : playerName(color);
    el.innerHTML = `<span class="swatch ${color}"></span><span class="name">${esc(nm)}</span>
      ${elo && elo !== '?' && !board && !(special && special.kind === 'play') ? `<span class="elo">(${esc(elo)})</span>` : ''}
      ${diff > 0 ? `<span class="material">+${diff}</span>` : ''}
      ${acc != null ? `<span class="acc" title="Précision">${acc.toFixed(1)} %</span>` : ''}
      ${clock ? `<span class="clock">${esc(clock.replace(/^0:/, ''))}</span>` : ''}`;
  };
  const top = orientation === 'white' ? 'b' : 'w';
  one($('#player-top'), top);
  one($('#player-bottom'), top === 'w' ? 'b' : 'w');
}

function currentOpening() {
  if (!tree.isStandardStart) return null;
  return openingInfo(cur.isRoot ? tree.mainline().slice(0, 40) : cur.path());
}
function renderOpening() {
  const el = $('#opening-name');
  if (special && special.board) { el.innerHTML = `🧩 Exercice · <b>${esc(special.puzzle.game)}</b>`; el.title = ''; return; }
  const info = currentOpening();
  const eco = (info && info.eco) || tree.headers.ECO;
  const txt = (info && info.name) || tree.headers.Opening;
  el.innerHTML = txt ? `📖 ${eco ? esc(eco) + ' · ' : ''}<b>${esc(txt)}</b>` : '';
  el.title = info && info.en ? info.en : '';
}

function renderTools() {
  $('#btn-promote').disabled = cur.isRoot || cur.isMainline;
  $('#btn-delete').disabled = cur.isRoot;
  $('#btn-comment').disabled = false;
}

// =====================================================================  Liste des coups
const SHOW_ICON = new Set(['brilliant', 'great', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder']);
function nodeTitle(n) {
  const parts = [];
  if (n.cls) parts.push(CLS[n.cls.type].label);
  const s = nodeScore(n);
  if (s) parts.push(formatScore(s));
  return parts.join(' · ');
}
function nagsHtml(n) {
  return n.nags.filter(x => NAG_TEXT[x]).map(x => `<span class="nag">${NAG_TEXT[x]}</span>`).join('');
}

function renderMoves() {
  const box = $('#moves');
  if (!movesDirty) { highlightActiveMove(); return; }
  movesDirty = false;
  nodeIndex = new Map();
  const frag = document.createDocumentFragment();
  const main = tree.mainline();
  if (main.length === 1) {
    box.innerHTML = `<div class="moves-empty">Aucun coup pour l'instant.<br>Jouez sur l'échiquier ou <b>importez</b> une partie (PGN ou FEN).</div>`;
    if (tree.root.comment) box.insertAdjacentHTML('afterbegin', `<div class="cmt">${esc(tree.root.comment)}</div>`);
    return;
  }
  if (tree.root.comment) {
    const d = document.createElement('div');
    d.className = 'cmt';
    d.textContent = tree.root.comment;
    frag.appendChild(d);
  }
  let row = null;
  const newRow = (num, blackFirst) => {
    row = document.createElement('div');
    row.className = 'mv-row';
    row.innerHTML = `<span class="mv-num">${num}.</span>${blackFirst ? '<span class="mv empty">…</span>' : ''}`;
    frag.appendChild(row);
  };
  const limit = special && special.hideFuture ? cur.ply : Infinity;
  for (let i = 1; i < main.length; i++) {
    const n = main[i];
    if (n.ply > limit) break;
    if (n.color === 'w' || !row) newRow(n.moveNumber, n.color === 'b');
    const cell = document.createElement('span');
    cell.className = 'mv';
    cell.dataset.id = n.id;
    cell.title = nodeTitle(n);
    const showIcon = n.cls && SHOW_ICON.has(n.cls.type);
    cell.innerHTML = `${showIcon ? iconSvg(n.cls.type, 17) : ''}<span>${sanHtml(n.san)}${nagsHtml(n)}</span>`;
    if (n.cls && !showIcon && (n.cls.type === 'best')) cell.style.color = '#d8e8c8';
    row.appendChild(cell);
    nodeIndex.set(n.id, n);
    const alts = limit === Infinity ? n.parent.children.slice(1) : [];
    if (n.comment || alts.length) {
      if (n.color === 'w') row.insertAdjacentHTML('beforeend', '<span class="mv empty"></span>');
      if (n.comment) {
        const d = document.createElement('div');
        d.className = 'cmt';
        d.textContent = n.comment;
        frag.appendChild(d);
      }
      if (alts.length) {
        const vb = document.createElement('div');
        vb.className = 'vars';
        for (const alt of alts) {
          const line = document.createElement('div');
          line.className = 'var-line';
          inlineLine(line, alt, true);
          vb.appendChild(line);
        }
        frag.appendChild(vb);
      }
      row = null;
    }
  }
  const res = tree.headers.Result;
  if (res && res !== '*' && limit === Infinity) {
    const d = document.createElement('div');
    d.className = 'mv-result';
    d.textContent = res.replace('1/2-1/2', '½-½');
    frag.appendChild(d);
  }
  box.innerHTML = '';
  box.appendChild(frag);
  highlightActiveMove();
}

function inlineLine(container, start, forceNum) {
  let n = start;
  let force = forceNum;
  while (n) {
    if (n.color === 'w') container.insertAdjacentHTML('beforeend', `<span class="vnum">${n.moveNumber}.</span>`);
    else if (force) container.insertAdjacentHTML('beforeend', `<span class="vnum">${n.moveNumber}…</span>`);
    const s = document.createElement('span');
    s.className = 'vm';
    s.dataset.id = n.id;
    s.title = nodeTitle(n);
    const showIcon = n.cls && SHOW_ICON.has(n.cls.type);
    s.innerHTML = `${showIcon ? iconSvg(n.cls.type, 14) + ' ' : ''}${sanHtml(n.san)}${nagsHtml(n)}`;
    container.appendChild(s);
    container.appendChild(document.createTextNode(' '));
    nodeIndex.set(n.id, n);
    force = false;
    if (n.comment) {
      const c = document.createElement('span');
      c.className = 'cmt-inline';
      c.textContent = n.comment;
      container.appendChild(c);
      force = true;
    }
    const parent = n.parent;
    if (n !== start && parent.children[0] === n && parent.children.length > 1) {
      for (const alt of parent.children.slice(1)) {
        const sp = document.createElement('span');
        sp.className = 'var-nested';
        sp.appendChild(document.createTextNode('('));
        inlineLine(sp, alt, true);
        sp.appendChild(document.createTextNode(') '));
        container.appendChild(sp);
      }
      force = true;
    }
    n = n.children[0];
  }
}

function highlightActiveMove() {
  const box = $('#moves');
  box.querySelectorAll('.active').forEach(e => e.classList.remove('active'));
  const el = box.querySelector(`[data-id="${cur.id}"]`);
  if (el) {
    el.classList.add('active');
    const br = box.getBoundingClientRect(), er = el.getBoundingClientRect();
    if (er.top < br.top + 10 || er.bottom > br.bottom - 10) box.scrollTop += er.top - br.top - box.clientHeight / 2 + er.height / 2;
  } else if (cur.isRoot) box.scrollTop = 0;
}

$('#moves').addEventListener('click', e => {
  const t = e.target.closest('[data-id]');
  if (!t) return;
  const n = nodeIndex.get(+t.dataset.id) || tree.findById(+t.dataset.id);
  if (navLocked()) { toast('Navigation bloquée pendant l\'exercice (Échap pour quitter)'); return; }
  if (n) { if (demo) { clearTimeout(demo.timer); demo = null; } goTo(n); }
});

// Outils de la liste
$('#btn-promote').addEventListener('click', () => {
  if (tree.promote(cur)) { movesDirty = true; renderAll(); saveLocalSoon(); toast('Variante promue'); }
});
$('#btn-delete').addEventListener('click', () => {
  if (cur.isRoot) return;
  const count = (function cnt(n) { return 1 + n.children.reduce((a, c) => a + cnt(c), 0); })(cur);
  if (count > 6 && !confirm(`Supprimer ce coup et les ${count - 1} coups qui suivent ?`)) return;
  const p = tree.remove(cur);
  movesDirty = true;
  goTo(p);
  saveLocalSoon();
});
$('#btn-comment').addEventListener('click', () => {
  selectTab('info');
  setTimeout(() => $('#comment-input').focus(), 50);
});
$('#btn-review-quick').addEventListener('click', () => startReview());

// =====================================================================  Graphique d'évaluation
const NOTABLE = new Set(['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder']);
function renderGraph(box, big) {
  if (!box) return;
  if (special && special.hideFuture) { box.innerHTML = '<div class="graph-empty">Graphique masqué pendant « Devine le coup »</div>'; box._graph = null; return; }
  const main = tree.mainline();
  const w = box.clientWidth, h = box.clientHeight;
  if (!w || !h) return;
  const vals = main.map(n => { const s = nodeScore(n); return s ? whiteWinChance(s) : null; });
  const known = vals.filter(v => v !== null).length;
  if (main.length < 2 || known < 2) {
    box.innerHTML = `<div class="graph-empty">${main.length < 2 ? 'Graphique d\'évaluation' : 'Le graphique apparaît au fil de l\'analyse (revue complète recommandée)'}</div>`;
    return;
  }
  let last = 0.5;
  const filled = vals.map(v => (v === null ? last : (last = v)));
  const pad = 2;
  const H = h - pad * 2;
  const step = w / (main.length - 1);
  const X = i => i * step;
  const Y = v => pad + H * (1 - v);
  let d = `M0,${h} `;
  filled.forEach((v, i) => { d += `L${X(i).toFixed(1)},${Y(v).toFixed(1)} `; });
  d += `L${w},${h} Z`;
  let marks = '';
  if (big || w > 200) {
    main.forEach((n, i) => {
      if (n.cls && NOTABLE.has(n.cls.type)) {
        marks += `<circle cx="${X(i).toFixed(1)}" cy="${Y(filled[i]).toFixed(1)}" r="${big ? 4.5 : 3}" fill="${CLS[n.cls.type].color}" stroke="#000" stroke-width="1"/>`;
      }
    });
  }
  const ci = main.indexOf(cur);
  const curLine = ci >= 0 ? `<line x1="${X(ci)}" x2="${X(ci)}" y1="0" y2="${h}" stroke="#4f8fe6" stroke-width="2"/>` : '';
  box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <rect width="${w}" height="${h}" fill="#3b3936"/>
    <path d="${d}" fill="#ece9e2"/>
    <line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="#8a8680" stroke-width="1" stroke-dasharray="3 3"/>
    ${curLine}${marks}</svg><div class="graph-tip hidden"></div>`;
  box._graph = { main, step };
}
function renderGraphs() {
  renderGraph($('#graph-small'), false);
  renderGraph($('#graph-big'), true);
  renderTimeChart($('#time-box'));
}

// Histogramme du temps passé par coup (Blancs au-dessus, Noirs en dessous)
function renderTimeChart(box) {
  if (!box) return;
  const tm = timeMap();
  const main = tree.mainline().slice(1);
  if (!tm.size || !main.length) { box.innerHTML = ''; return; }
  const W = Math.max(200, box.clientWidth || 400), H = 120, mid = H / 2;
  const step = W / main.length;
  const vals = main.map(n => tm.get(n.id) ?? null);
  const max = Math.max(5, ...vals.filter(v => v != null));
  const tot = { w: 0, b: 0 }, cnt = { w: 0, b: 0 };
  let longest = null;
  let bars = '';
  main.forEach((n, i) => {
    const t = vals[i];
    if (t == null) return;
    tot[n.color] += t; cnt[n.color]++;
    if (!longest || t > longest.t) longest = { n, t };
    const h = Math.max(1.5, (t / max) * (mid - 3));
    const x = i * step + step * 0.12, w = Math.max(1, step * 0.76);
    const bad = n.cls && ['mistake', 'blunder', 'miss'].includes(n.cls.type);
    const fill = bad ? CLS[n.cls.type].color : n.color === 'w' ? '#ece9e2' : '#8f8a80';
    const y = n.color === 'w' ? mid - h : mid;
    bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${fill}" rx="1"><title>${moveNum(n)} ${esc(n.san)} · ${formatDuration(t)}${n.cls ? ' · ' + CLS[n.cls.type].label : ''}</title></rect>`;
  });
  const ci = main.indexOf(cur);
  const curLine = ci >= 0 ? `<rect x="${(ci * step).toFixed(1)}" y="0" width="${Math.max(1, step).toFixed(1)}" height="${H}" fill="rgba(79,143,230,.25)"/>` : '';
  const avg = c => (cnt[c] ? formatDuration(tot[c] / cnt[c]) : '–');
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><rect width="${W}" height="${H}" fill="#2b2a27"/>${curLine}
      <line x1="0" x2="${W}" y1="${mid}" y2="${mid}" stroke="#5e5b55"/>${bars}</svg>
    <div class="time-legend"><span>♔ total <b>${formatDuration(tot.w)}</b> · moy. ${avg('w')}</span><span>♚ total <b>${formatDuration(tot.b)}</b> · moy. ${avg('b')}</span>
    ${longest ? `<span>plus longue réflexion : <b>${moveNum(longest.n)} ${sanHtml(longest.n.san)}</b> (${formatDuration(longest.t)})</span>` : ''}
    ${tree.headers.TimeControl ? `<span>cadence ${esc(tree.headers.TimeControl)}</span>` : ''}</div>`;
  box._time = { main, step };
}
$('#review-content').addEventListener('click', e => {
  const svg = e.target.closest('#time-box svg');
  if (!svg) return;
  const box = $('#time-box');
  const r = svg.getBoundingClientRect();
  const i = Math.max(0, Math.min(box._time.main.length - 1, Math.floor((e.clientX - r.left) / (r.width / box._time.main.length))));
  goTo(box._time.main[i]);
});

// =====================================================================  Aperçu de position au survol
const preview = document.createElement('div');
preview.id = 'hover-preview';
preview.className = 'hidden';
document.body.appendChild(preview);
let previewKey = null;
function showPreview(fen, lastMove, caption, e) {
  if (!settings.hoverPreview || (special && special.hideFuture)) return;
  const key = fen + '|' + (caption || '');
  if (key !== previewKey) {
    preview.innerHTML = miniBoardHtml(fen, { size: 200, orientation, lastMove }) + (caption ? `<div class="cap">${caption}</div>` : '');
    previewKey = key;
  }
  preview.classList.remove('hidden');
  movePreview(e);
}
function movePreview(e) {
  const w = 210, h = preview.offsetHeight || 230;
  let x = e.clientX + 18;
  if (x + w > innerWidth - 4) x = e.clientX - w - 18;
  let y = e.clientY - h / 2;
  y = Math.max(4, Math.min(innerHeight - h - 4, y));
  preview.style.left = x + 'px';
  preview.style.top = y + 'px';
}
function hidePreview() { preview.classList.add('hidden'); previewKey = null; }
function pvFenAt(baseFen, pv, k) {
  const chess = new Chess(baseFen);
  let lm = null;
  for (const uci of pv.slice(0, k + 1)) {
    try { const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); lm = [m.from, m.to]; } catch { break; }
  }
  return { fen: chess.fen(), lastMove: lm };
}
// Cible survolée -> { fen, lastMove, caption } ou null
function previewTarget(el) {
  const pvm = el.closest('#engine-lines .pvm');
  if (pvm) {
    const i = +pvm.closest('.pv').dataset.i;
    const l = threatMode ? threatLines()[i] : displayLines()[i];
    if (!l) return null;
    return pvFenAt(threatMode ? live.tfen : cur.fen, l.pv, +pvm.dataset.k);
  }
  const mv = el.closest('#moves [data-id], .km[data-id]');
  if (mv) {
    const n = nodeIndex.get(+mv.dataset.id) || tree.findById(+mv.dataset.id);
    if (!n || n === cur) return null;
    return { fen: n.fen, lastMove: n.from ? [n.from, n.to] : null, caption: n.isRoot ? '' : moveLabel(n) };
  }
  const dm = el.closest('#demo-panel .dm[data-k]');
  if (dm && demo) {
    const k = +dm.dataset.k;
    const m = demo.moves[k - 1];
    return { fen: demo.fens[k], lastMove: m ? [m.from, m.to] : null };
  }
  const pf = el.closest('[data-pfen]');
  if (pf) return { fen: pf.dataset.pfen, lastMove: pf.dataset.plm ? pf.dataset.plm.split(',') : null, caption: pf.dataset.pcap || '' };
  return null;
}
document.addEventListener('mouseover', e => {
  if (!(e.target instanceof Element)) return;
  const t = previewTarget(e.target);
  if (t) showPreview(t.fen, t.lastMove, t.caption, e);
  else if (!e.target.closest('.graph-box')) hidePreview();
});
document.addEventListener('mousemove', e => { if (!preview.classList.contains('hidden')) movePreview(e); });
document.addEventListener('mousedown', hidePreview, true);
function graphEvents(container) {
  container.addEventListener('mousemove', e => {
    const box = e.target.closest('.graph-box');
    if (!box || !box._graph) return;
    const r = box.getBoundingClientRect();
    const i = Math.max(0, Math.min(box._graph.main.length - 1, Math.round((e.clientX - r.left) / box._graph.step)));
    const n = box._graph.main[i];
    const tip = box.querySelector('.graph-tip');
    if (!tip) return;
    tip.classList.remove('hidden');
    tip.style.left = Math.max(40, Math.min(r.width - 40, e.clientX - r.left)) + 'px';
    const s = nodeScore(n);
    tip.innerHTML = (n.isRoot ? 'Départ' : `${moveNum(n)} ${sanHtml(n.san)}`) + (s ? ' · ' + formatScore(s) : '') + (n.cls ? ' · ' + CLS[n.cls.type].label : '');
    if (n !== cur) showPreview(n.fen, n.from ? [n.from, n.to] : null, '', e); else hidePreview();
  });
  container.addEventListener('mouseleave', () => { container.querySelectorAll('.graph-tip').forEach(t => t.classList.add('hidden')); hidePreview(); });
  container.addEventListener('click', e => {
    const box = e.target.closest('.graph-box');
    if (!box || !box._graph) return;
    const r = box.getBoundingClientRect();
    const i = Math.max(0, Math.min(box._graph.main.length - 1, Math.round((e.clientX - r.left) / box._graph.step)));
    if (navLocked()) return;
    if (demo) { clearTimeout(demo.timer); demo = null; }
    goTo(box._graph.main[i]);
  });
}
graphEvents($('#graph-small'));
graphEvents($('#review-content'));
new ResizeObserver(debounce(renderGraphs, 80)).observe($('.side-col'));

// =====================================================================  Onglets
function isTab(name) { return $(`.tab[data-tab="${name}"]`).classList.contains('active'); }
function selectTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
  if (name === 'review') { renderReview(); $('#review-badge').classList.add('hidden'); }
  if (name === 'info') renderInfo();
  if (name === 'analysis') { renderGraphs(); highlightActiveMove(); }
  if (name === 'train') { renderTrain(); $('#train-badge').classList.add('hidden'); }
}
$$('.tab').forEach(t => t.addEventListener('click', () => selectTab(t.dataset.tab)));

// =====================================================================  Onglet Partie & PGN
const HEADER_FIELDS = [
  ['White', 'Blancs'], ['Black', 'Noirs'], ['WhiteElo', 'Elo Blancs'], ['BlackElo', 'Elo Noirs'],
  ['Event', 'Événement'], ['Site', 'Lieu'], ['Date', 'Date'], ['Result', 'Résultat'],
];
function renderInfo() {
  const form = $('#headers-form');
  if (!form.dataset.built || form.dataset.tree !== String(tree.root.id)) {
    form.innerHTML = HEADER_FIELDS.map(([k, l]) => `<div class="field"><label>${l}</label><input data-h="${k}" value="${esc(tree.headers[k] && tree.headers[k] !== '?' ? tree.headers[k] : '')}"></div>`).join('');
    form.dataset.built = '1';
    form.dataset.tree = String(tree.root.id);
  }
  const fenIn = $('#fen-input');
  if (document.activeElement !== fenIn) fenIn.value = cur.fen;
  const ci = $('#comment-input');
  if (document.activeElement !== ci) ci.value = cur.comment || '';
  ci.placeholder = cur.isRoot ? 'Commentaire de la partie…' : `Commentaire pour ${cur.moveNumber}${cur.color === 'w' ? '.' : '…'} ${cur.san}…`;
  $('#pgn-output').value = buildPgn($('#pgn-with-evals').checked);
}
$('#headers-form').addEventListener('input', e => {
  const k = e.target.dataset.h;
  if (!k) return;
  tree.headers[k] = e.target.value;
  renderPlayers();
  $('#pgn-output').value = buildPgn($('#pgn-with-evals').checked);
  saveLocalSoon();
});
$('#comment-input').addEventListener('input', e => {
  cur.comment = e.target.value;
  movesDirty = true;
  renderMovesSoon();
  renderCoach();
  saveLocalSoon();
});
const renderMovesSoon = debounce(() => { renderMoves(); $('#pgn-output').value = buildPgn($('#pgn-with-evals').checked); }, 300);
$('#btn-copy-fen').addEventListener('click', () => copyText(cur.fen, 'FEN copiée'));
$('#btn-load-fen').addEventListener('click', () => {
  const v = $('#fen-input').value.trim();
  try { loadTree(treeFromFen(v)); toast('Position chargée'); }
  catch (e) { toast(e.message, true); }
});
$('#pgn-with-evals').addEventListener('change', () => { $('#pgn-output').value = buildPgn($('#pgn-with-evals').checked); });
$('#btn-copy-pgn').addEventListener('click', () => copyText($('#pgn-output').value, 'PGN copié'));
$('#btn-download-pgn').addEventListener('click', () => download(pgnFileName(), $('#pgn-output').value));

function evalComment(n) {
  const s = n.terminal || (n.analysis && n.analysis.lines[0] && n.analysis.lines[0].score);
  if (!s || n.isRoot) return '';
  if (s.type === 'mate') return s.value === 0 ? '' : `[%eval #${s.value}]`;
  return `[%eval ${(s.value / 100).toFixed(2)}]`;
}
function buildPgn(withEvals) {
  return exportPgn(tree, { clsNag, extraComment: withEvals ? evalComment : null });
}
function pgnFileName() {
  const h = tree.headers;
  const parts = [h.White, h.Black].filter(x => x && x !== '?');
  return (parts.length ? parts.join('_vs_') : 'chesstrain') .replace(/[^\w\-]+/g, '_') + '.pgn';
}

// =====================================================================  Import
const EXAMPLES = {
  opera: `[Event "Partie de l'Opéra"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duc de Brunswick & Comte Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`,
  immortal: `[Event "Partie amicale (L'Immortelle)"]
[Site "Londres ENG"]
[Date "1851.06.21"]
[White "Adolf Anderssen"]
[Black "Lionel Kieseritzky"]
[Result "1-0"]

1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5
8. Nh4 Qg5 9. Nf5 c6 10. g4 Nf6 11. Rg1 cxb5 12. h4 Qg6 13. h5 Qg5 14. Qf3 Ng8
15. Bxf4 Qf6 16. Nc3 Bc5 17. Nd5 Qxb2 18. Bd6 Bxg1 19. e5 Qxa1+ 20. Ke2 Na6
21. Nxg7+ Kd8 22. Qf6+ Nxf6 23. Be7# 1-0`,
};

let importState = { games: [], sel: 0, kind: null };

function openModal(id) { $('#' + id).classList.remove('hidden'); }
function closeModals() { $$('.modal').forEach(m => m.classList.add('hidden')); }
$$('.modal').forEach(m => m.addEventListener('mousedown', e => { if (e.target === m) closeModals(); }));
$$('[data-close]').forEach(b => b.addEventListener('click', closeModals));

function openImport(text) {
  openModal('modal-import');
  if (settings.onlineUser && !$('#online-user').value) $('#online-user').value = settings.onlineUser;
  if (settings.onlineSrc) $('#online-src').value = settings.onlineSrc;
  $('#import-autoreview').checked = settings.autoReview;
  if (typeof text === 'string') $('#import-text').value = text;
  detectImport();
  setTimeout(() => $('#import-text').focus(), 30);
}

function detectImport() {
  const t = $('#import-text').value.trim();
  const out = $('#import-detect');
  const list = $('#import-games');
  const source = importState.source;
  importState = { games: [], sel: 0, kind: null, source };
  list.classList.add('hidden');
  $('#btn-import-all').classList.add('hidden');
  out.className = 'import-detect';
  if (!t) { out.textContent = ''; return; }
  if (looksLikeFen(t)) {
    try { treeFromFen(t); importState.kind = 'fen'; out.textContent = '✓ Format détecté : FEN (position)'; out.classList.add('ok'); }
    catch (e) { out.textContent = '✗ ' + e.message; out.classList.add('err'); }
    return;
  }
  const games = splitPgnGames(t);
  importState.kind = 'pgn';
  importState.games = games;
  if (games.length > 1) {
    out.textContent = `✓ Format détecté : PGN — ${games.length} parties. Choisissez celle à analyser, ou ajoutez-les toutes à la bibliothèque :`;
    out.classList.add('ok');
    list.classList.remove('hidden');
    $('#btn-import-all').classList.remove('hidden');
    list.innerHTML = games.map((g, i) => {
      const h = parsePgnHeaders(g);
      return `<div class="ig ${i === 0 ? 'sel' : ''}" data-g="${i}"><b>${i + 1}.</b> ${esc(h.White || '?')} – ${esc(h.Black || '?')}
        <span class="muted">${esc([h.Event, h.Date].filter(x => x && !/^\?/.test(x)).join(' · '))}</span><span class="r">${esc(h.Result || '')}</span></div>`;
    }).join('');
  } else {
    const h = parsePgnHeaders(t);
    const who = h.White || h.Black ? ` — ${h.White || '?'} vs ${h.Black || '?'}` : '';
    out.textContent = `✓ Format détecté : PGN${who}`;
    out.classList.add('ok');
  }
}
$('#import-text').addEventListener('input', debounce(() => { importState.source = null; detectImport(); }, 200));
$('#import-games').addEventListener('click', e => {
  const g = e.target.closest('[data-g]');
  if (!g) return;
  importState.sel = +g.dataset.g;
  $$('#import-games .ig').forEach(x => x.classList.toggle('sel', x === g));
});
$('#import-games').addEventListener('dblclick', e => { if (e.target.closest('[data-g]')) doImport(); });

async function doImport() {
  const t = $('#import-text').value.trim();
  const out = $('#import-detect');
  if (!t) { out.textContent = 'Collez un PGN ou une FEN.'; out.className = 'import-detect err'; return; }
  try {
    let newTree;
    if (looksLikeFen(t)) newTree = treeFromFen(t);
    else {
      const games = importState.games.length ? importState.games : splitPgnGames(t);
      const src = games[importState.sel] || games[0];
      const { tree: pt, errors, truncated } = parsePgn(src);
      if (pt.root.children.length === 0 && errors.length) throw new Error(errors[0]);
      if (pt.root.children.length === 0 && !Object.keys(pt.headers).length) throw new Error('Aucun coup reconnu : ce texte ne ressemble ni à un PGN ni à une FEN.');
      newTree = pt;
      if (errors.length) toast((truncated ? 'Partie tronquée : ' : 'Avertissement : ') + errors[0], true);
    }
    settings.autoReview = $('#import-autoreview').checked;
    saveSettings();
    closeModals();
    // Partie déjà connue : on récupère ses analyses
    let libId = null;
    let known = null;
    if (newTree.mainline().length > 1) {
      try {
        known = await findByKey(keyOf(newTree));
        if (known) { applyAnalyses(newTree, known.analyses); reclassifyTree(newTree); libId = known.id; }
      } catch (e) { console.warn(e); }
    }
    loadTree(newTree, { libId });
    if (newTree.mainline().length > 1) await saveCurrentToLibrary({ source: importState.source || 'import', reviewed: known ? known.reviewed : false });
    if (settings.autoReview && newTree.mainline().length > 1 && !(known && known.reviewed)) startReview();
    else toast(known ? 'Partie déjà dans la bibliothèque : analyses restaurées' : 'Partie importée');
  } catch (e) {
    out.textContent = '✗ ' + e.message;
    out.className = 'import-detect err';
  }
}
$('#btn-do-import').addEventListener('click', doImport);
$('#import-text').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) doImport(); });
$$('[data-example]').forEach(b => b.addEventListener('click', () => { $('#import-text').value = EXAMPLES[b.dataset.example]; detectImport(); }));
$('#btn-file').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (f) { $('#import-text').value = await f.text(); detectImport(); }
  e.target.value = '';
});

// Glisser-déposer un fichier n'importe où
let dragDepth = 0;
window.addEventListener('dragenter', e => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  dragDepth++;
  if ($('#modal-import').classList.contains('hidden')) openImport();
  $('#dropzone').classList.add('over');
});
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropzone').classList.remove('over'); } });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  $('#dropzone').classList.remove('over');
  const f = e.dataTransfer?.files?.[0];
  if (f) { openImport(await f.text()); }
  else {
    const txt = e.dataTransfer?.getData('text/plain');
    if (txt) openImport(txt);
  }
});
// Coller directement (Ctrl+V) hors champ de saisie
window.addEventListener('paste', e => {
  if (e.target.closest && e.target.closest('input, textarea')) return;
  const txt = e.clipboardData?.getData('text/plain');
  if (txt && txt.trim()) { e.preventDefault(); openImport(txt); }
});

function loadTree(t, { libId = null } = {}) {
  stopAutoplay();
  if (special) exitSpecial({ silent: true });
  currentLibId = libId;
  if (demo) { clearTimeout(demo.timer); demo = null; }
  if (review.running) { review.cancel = true; if (engine) engine.stop(); }
  tree = t;
  cur = tree.root;
  movesDirty = true;
  if (engine) engine.newGame();
  $('#review-badge').classList.add('hidden');
  selectTab('analysis');
  renderAll();
  startLive();
  saveLocalSoon();
}

// =====================================================================  Export
function openExport() {
  $('#export-text').value = buildPgn($('#export-evals').checked);
  openModal('modal-export');
}
$('#export-evals').addEventListener('change', () => { $('#export-text').value = buildPgn($('#export-evals').checked); });
$('#btn-export-copy').addEventListener('click', () => copyText($('#export-text').value, 'PGN copié'));
$('#btn-export-download').addEventListener('click', () => download(pgnFileName(), $('#export-text').value));
$('#btn-export-fen').addEventListener('click', () => copyText(cur.fen, 'FEN copiée'));
$('#btn-export-png').addEventListener('click', exportPng);
$('#btn-export-gif').addEventListener('click', exportGif);

// ---------------------------------------------------------------- Images (PNG) et animations (GIF)
const clsIconImage = type => svgImage(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 48 48">${iconCore(type)}</svg>`);
function hexAlpha(hex, a) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : hex;
}
function plainLabel(n) {
  if (!n || n.isRoot) return '';
  const nag = n.cls && CLS[n.cls.type].nag ? NAG_TEXT[CLS[n.cls.type].nag] || '' : '';
  return `${moveNum(n)} ${n.san}${nag}`;
}
function captionFor(n) {
  const h = tree.headers;
  const players = [h.White, h.Black].filter(x => x && x !== '?').join(' – ');
  return [players, plainLabel(n)].filter(Boolean).join(' · ');
}
function imageBaseName() {
  const h = tree.headers;
  const parts = [h.White, h.Black].filter(x => x && x !== '?');
  return (parts.length ? parts.join('_vs_') : 'chesstrain').replace(/[^\w\-]+/g, '_');
}
async function exportPng() {
  try {
    const d = cg.state.drawable;
    const shapes = [...(d.autoShapes || []), ...(d.shapes || [])].filter(sh => sh.brush && d.brushes[sh.brush]);
    const br = sh => d.brushes[sh.brush];
    const arrows = shapes.filter(sh => sh.dest && sh.dest !== sh.orig).map(sh => ({ orig: sh.orig, dest: sh.dest, color: br(sh).color, opacity: br(sh).opacity, width: (br(sh).lineWidth || 10) / 64 }));
    const circles = shapes.filter(sh => !sh.dest || sh.dest === sh.orig).map(sh => ({ orig: sh.orig, color: br(sh).color }));
    const board = !demo && special && special.board;
    const fen = demo ? demo.fens[demo.idx] : board ? special.fen : cur.fen;
    const node = !demo && !board ? cur : null;
    const showCls = node && node.cls && settings.showClsIcons && node.to;
    const cv = await renderCanvas({
      fen, orientation, theme: settings.theme, size: 720, coords: settings.showCoords,
      lastMove: cg.state.lastMove, lastColor: showCls ? hexAlpha(CLS[node.cls.type].color, 0.5) : undefined,
      arrows, circles, badge: showCls ? { square: node.to, image: await clsIconImage(node.cls.type) } : null,
      caption: node ? captionFor(node) : demo ? demo.label : '',
    });
    cv.toBlob(b => { downloadBlob(imageBaseName() + (node && !node.isRoot ? '_' + node.moveNumber + node.color : '') + '.png', b); toast('Image PNG téléchargée'); }, 'image/png');
  } catch (e) { console.error(e); toast('Export PNG impossible : ' + e.message, true); }
}
async function exportGif() {
  const btn = $('#btn-export-gif');
  if (btn.disabled) return;
  let frames;
  if (demo) {
    frames = demo.fens.map((fen, k) => ({ fen, lastMove: k ? [demo.moves[k - 1].from, demo.moves[k - 1].to] : null, caption: k ? `${demo.label} · ${demo.moves[k - 1].san}` : demo.label }));
  } else {
    const path = cur.isRoot || cur.ply < 2 ? tree.mainline() : cur.path();
    frames = path.map(n => ({ fen: n.fen, lastMove: n.from ? [n.from, n.to] : null, caption: captionFor(n) || 'Position de départ', cls: settings.showClsIcons && n.cls ? n.cls.type : null, to: n.to }));
  }
  if (frames.length < 2) { toast('Pas de coups à animer'); return; }
  if (frames.length > 400) frames = frames.slice(0, 400);
  btn.disabled = true;
  const label = btn.textContent;
  try {
    const size = 420;
    const icons = {};
    for (const f of frames) if (f.cls && !icons[f.cls]) icons[f.cls] = await clsIconImage(f.cls);
    const imgs = [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (i % 4 === 0) { btn.textContent = `🎞 Images ${i}/${frames.length}`; await new Promise(r => setTimeout(r, 0)); }
      const cv = await renderCanvas({
        fen: f.fen, orientation, theme: settings.theme, size, coords: settings.showCoords, lastMove: f.lastMove,
        lastColor: f.cls ? hexAlpha(CLS[f.cls].color, 0.5) : undefined,
        badge: f.cls && f.to ? { square: f.to, image: icons[f.cls] } : null, caption: f.caption,
      });
      const delay = i === 0 ? Math.max(100, settings.speed / 10) : i === frames.length - 1 ? 350 : settings.speed / 10;
      imgs.push({ imageData: cv.getContext('2d').getImageData(0, 0, cv.width, cv.height), delay, w: cv.width, h: cv.height });
    }
    const bytes = await encodeGif(imgs, imgs[0].w, imgs[0].h, { onProgress: p => { btn.textContent = `🎞 Encodage ${Math.round(p * 100)} %`; } });
    downloadBlob(imageBaseName() + '.gif', new Blob([bytes], { type: 'image/gif' }));
    toast(`GIF animé téléchargé (${frames.length} images, ${(bytes.length / 1024).toFixed(0)} Ko)`);
  } catch (e) { console.error(e); toast('Export GIF impossible : ' + e.message, true); }
  finally { btn.disabled = false; btn.textContent = label; }
}

// =====================================================================  Paramètres
const SETTINGS_SCHEMA = [
  { h: 'Moteur' },
  { key: 'flavor', label: 'Version de Stockfish', type: 'select', restart: true,
    options: [['lite-mt', 'Stockfish 19 lite — multi-thread' + (canUseThreads() ? '' : ' (indisponible ici)')], ['full-mt', 'Stockfish 19 complet — plus fort, ≈ 95 Mo' + (canUseThreads() ? '' : ' (indisponible ici)')], ['lite-single', 'Stockfish 19 lite — 1 thread']] },
  { key: 'threads', label: 'Threads', hint: 'version multi-thread uniquement', type: 'number', min: 1, max: navigator.hardwareConcurrency || 4, restart: true },
  { key: 'hash', label: 'Mémoire de hachage (Mo)', type: 'select', restart: true, options: [16, 32, 64, 128, 256].map(v => [v, String(v)]) },
  { key: 'liveDepth', label: 'Profondeur de l\'analyse en direct', type: 'select', live: true,
    options: [[14, '14'], [16, '16'], [18, '18'], [20, '20'], [22, '22'], [26, '26'], [30, '30'], [0, '∞ (infinie)']] },
  { key: 'reviewDepth', label: 'Profondeur de la revue de partie', type: 'select',
    options: [[10, '10 — rapide'], [12, '12'], [14, '14 — recommandé'], [16, '16'], [18, '18 — lent'], [20, '20 — très lent']] },
  { key: 'verifyCritical', label: 'Revérifier les moments critiques plus profondément (+4)', hint: 'fautes, coups brillants, changements brusques', type: 'bool' },
  { h: 'Affichage' },
  { key: 'showEngineArrows', label: 'Flèches bleues : meilleurs coups du moteur', type: 'bool' },
  { key: 'showBestArrow', label: 'Flèche verte : meilleur coup quand le coup joué ne l\'était pas', type: 'bool' },
  { key: 'showRefuteArrow', label: 'Flèche rouge : réponse qui punit une faute', type: 'bool' },
  { key: 'hoverPreview', label: 'Aperçu de la position au survol des coups', type: 'bool' },
  { key: 'showClsIcons', label: 'Icônes de classification sur l\'échiquier', type: 'bool' },
  { key: 'showCoords', label: 'Coordonnées', type: 'bool' },
  { key: 'figurines', label: 'Notation avec figurines (♞ au lieu de N)', type: 'bool' },
  { key: 'theme', label: 'Thème de l\'échiquier', type: 'select', options: [['brown', 'Bois'], ['green', 'Vert'], ['blue', 'Bleu'], ['grey', 'Gris'], ['purple', 'Violet']] },
  { key: 'animation', label: 'Animation des pièces', type: 'bool' },
  { key: 'sound', label: 'Sons', type: 'bool' },
  { h: 'Import & statistiques' },
  { key: 'autoReview', label: 'Lancer la revue automatiquement après un import', type: 'bool' },
  { key: 'myName', label: 'Mon pseudo (un ou plusieurs, séparés par des virgules)', hint: 'pour les statistiques et les exercices', type: 'text', placeholder: 'ex. MagnusFan, mon_compte' },
];
function renderSettings() {
  const f = $('#settings-form');
  f.innerHTML = SETTINGS_SCHEMA.map(s => {
    if (s.h) return `<h4>${s.h}</h4>`;
    const v = settings[s.key];
    let input;
    if (s.type === 'bool') input = `<label class="switch"><input type="checkbox" data-k="${s.key}" ${v ? 'checked' : ''}><span></span></label>`;
    else if (s.type === 'number') input = `<input type="number" data-k="${s.key}" min="${s.min}" max="${s.max}" value="${v}" style="width:70px">`;
    else if (s.type === 'text') input = `<input type="text" data-k="${s.key}" value="${esc(v)}" placeholder="${esc(s.placeholder || '')}" style="width:170px">`;
    else input = `<select data-k="${s.key}">${s.options.map(([ov, ol]) => `<option value="${ov}" ${String(ov) === String(v) ? 'selected' : ''} ${s.key === 'flavor' && ov !== 'lite-single' && !canUseThreads() ? 'disabled' : ''}>${ol}</option>`).join('')}</select>`;
    return `<div class="set-row"><label>${s.label}${s.hint ? `<span class="hint">${s.hint}</span>` : ''}</label>${input}</div>`;
  }).join('') + `<h4>Raccourcis</h4><div class="muted" style="font-size:13px;line-height:1.7">
    ← → coup précédent / suivant · ↑ ↓ début / fin · <b>Espace</b> lecture automatique · <b>F</b> retourner · <b>E</b> moteur on/off · <b>T</b> menace adverse · <b>I</b> importer · <b>B</b> bibliothèque · <b>Échap</b> quitter la démo<br>
    Molette sur l'échiquier : naviguer · Clic droit + glisser : dessiner une flèche (Maj = rouge, Alt = bleue, Maj+Alt = jaune) · Ctrl+V : coller un PGN/FEN</div>`;
}
$('#settings-form').addEventListener('change', e => {
  const k = e.target.dataset.k;
  if (!k) return;
  const s = SETTINGS_SCHEMA.find(x => x.key === k);
  if (s.type === 'text') return;
  let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (typeof DEFAULTS[k] === 'number') v = Number(v);
  if (s.type === 'number') v = Math.max(s.min, Math.min(s.max, v || s.min));
  settings[k] = v;
  saveSettings();
  applySettings();
  if (s.restart) restartEngine();
  else if (s.live) startLive();
  movesDirty = true;
  renderAll();
});
$('#settings-form').addEventListener('input', e => {
  const k = e.target.dataset.k;
  const s = k && SETTINGS_SCHEMA.find(x => x.key === k);
  if (!s || s.type !== 'text') return;
  settings[k] = e.target.value.trim();
  saveSettings();
});
function applySettings() {
  document.body.className = document.body.className.replace(/theme-\w+/g, '').trim() + ' theme-' + settings.theme;
  document.body.classList.toggle('no-coords', !settings.showCoords);
  $('#speed').value = String(settings.speed);
  if (![...$('#speed').options].some(o => o.value === String(settings.speed))) $('#speed').value = '1200';
}

// =====================================================================  Sauvegarde locale
function saveLocal() {
  try {
    const analyses = serializeAnalyses(tree);
    const shapes = {};
    for (const n of tree.allNodes()) if (n.shapes && n.shapes.length) shapes[n.uciPath().join(' ')] = n.shapes;
    localStorage.setItem('chesstrain.game', JSON.stringify({
      pgn: exportPgn(tree, { withClassification: false }), analyses, shapes, cur: cur.uciPath().join(' '), orientation, libId: currentLibId,
    }));
    if (currentLibId) saveLibrarySoon();
  } catch (e) { console.warn('Sauvegarde impossible', e); }
}
const saveLocalSoon = debounce(saveLocal, 800);

function restoreLocal() {
  const data = safeJson(localStorage.getItem('chesstrain.game'), null);
  if (!data || !data.pgn) return false;
  try {
    const { tree: t } = parsePgn(data.pgn);
    tree = t;
    applyAnalyses(tree, data.analyses);
    const byPath = new Map(tree.allNodes().map(n => [n.uciPath().join(' '), n]));
    currentLibId = data.libId || null;
    for (const [k, s] of Object.entries(data.shapes || {})) { const n = byPath.get(k); if (n) n.shapes = s; }
    reclassifyAll();
    cur = byPath.get(data.cur || '') || tree.root;
    orientation = data.orientation === 'black' ? 'black' : 'white';
    return true;
  } catch (e) { console.warn('Restauration impossible', e); return false; }
}

// =====================================================================  Entraînement
const sleep = ms => new Promise(r => setTimeout(r, ms));
function enterSpecial(sp) {
  stopAutoplay();
  if (demo) { clearTimeout(demo.timer); demo = null; }
  if (special) exitSpecial({ silent: true });
  if (threatMode) { threatMode = false; $('#btn-threat').classList.remove('on'); }
  sp.prevOrientation = orientation;
  special = sp;
  liveToken++;
  if (engine) engine.stop();
  movesDirty = true;
  selectTab('train');
  renderAll();
  startLive();
}
function exitSpecial({ silent = false } = {}) {
  const sp = special;
  if (!sp) return;
  clearTimeout(sp.timer);
  special = null;
  if (demo) { clearTimeout(demo.timer); demo = null; }
  if (opponent) opponent.stop();
  if (sp.kind === 'puzzle') orientation = sp.prevOrientation;
  movesDirty = true;
  if (!silent) { cg.set({ animation: { enabled: false } }); renderAll(); startLive(); }
}
function renderSpecialBoard() {
  const sp = special;
  const chess = new Chess(sp.fen);
  const turn = chess.turn() === 'w' ? 'white' : 'black';
  const canMove = sp.state === 'solve';
  cg.set({
    fen: sp.fen, orientation, turnColor: turn, lastMove: sp.lastMove || undefined,
    check: chess.inCheck() ? turn : false, animation: { enabled: settings.animation },
    movable: { color: canMove ? turn : undefined, dests: canMove ? destsOf(chess) : new Map() },
    highlight: { custom: new Map() },
  });
  cg.setShapes([]);
  cg.setAutoShapes(sp.shapes || []);
  $('#board-wrap').classList.remove('demo');
  $('#demo-flag').classList.add('hidden');
}

// ---------------------------------------------------------------- Exercices (vos fautes)
function startPuzzles(force = false) {
  const p = nextPuzzle({ force });
  if (!p) { toast(force ? 'Aucun exercice disponible' : 'Rien à réviser pour le moment'); return; }
  enterSpecial({ kind: 'puzzle', board: true, hideEngine: true, lockNav: true, force, solved: 0, done: 0, puzzle: p, fen: p.fen, state: 'solve', shapes: [], msg: '' });
  loadPuzzle(p);
}
function loadPuzzle(p) {
  const sp = special;
  if (demo) { clearTimeout(demo.timer); demo = null; }
  Object.assign(sp, { puzzle: p, fen: p.fen, lastMove: null, state: 'solve', failed: false, shapes: [], msg: '', msgCls: '' });
  orientation = p.color === 'w' ? 'white' : 'black';
  cg.set({ animation: { enabled: false } });
  renderAll();
}
async function puzzleMove(mv) {
  const sp = special;
  const p = sp.puzzle;
  if (sp.state !== 'solve') { renderBoard(); return; }
  const chess = new Chess(sp.fen);
  let m;
  try { m = chess.move(mv); } catch { renderBoard(); return; }
  const uci = m.from + m.to + (m.promotion || '');
  sp.fen = chess.fen();
  sp.lastMove = [m.from, m.to];
  playSound({ captured: m.captured, san: m.san });
  if (p.alts.includes(uci) || p.alts.includes(uci.slice(0, 4))) { puzzleSolved(m.san, uci, true); return; }
  if (uci === p.played) { puzzleWrong(`${m.san} est le coup joué dans la partie… et c'était justement la faute.`); return; }
  // Autre coup : on demande au moteur s'il est aussi bon
  sp.state = 'checking';
  sp.msg = 'Vérification de votre coup par le moteur…';
  sp.msgCls = '';
  renderBoard();
  renderTrain();
  let sc = terminalScore(sp.fen);
  if (!sc) {
    try {
      const eng = await getEngine();
      const res = await eng.analyze({ fen: sp.fen, moves: [], turn: chess.turn(), depth: 14, multipv: 1 });
      sc = res && res.lines[0] && res.lines[0].score;
    } catch { sc = null; }
  }
  if (special !== sp || sp.puzzle !== p) return;
  const ok = sc && p.bestScore && winChanceFor(sc, p.color) >= winChanceFor(p.bestScore, p.color) - 0.03;
  if (ok) puzzleSolved(m.san, uci, false);
  else puzzleWrong(`${m.san} ne suffit pas${sc ? ` (${formatScore(sc)})` : ''}.`);
}
function puzzleSolved(san, uci, exact) {
  const sp = special;
  const p = sp.puzzle;
  sp.state = 'solved';
  sp.done++;
  if (!sp.failed) { gradePuzzle(p.id, true); sp.solved++; }
  sp.msg = exact ? `✓ Bravo ! ${sanHtml(san)} est le meilleur coup.` : `✓ Bien vu : ${sanHtml(san)} est aussi bon que ${sanHtml(p.bestSan || '')}.`;
  if (sp.failed) sp.msg += ' <span class="muted">(réussi après une erreur : l\'exercice reviendra bientôt)</span>';
  sp.msgCls = 'ok';
  sp.shapes = [{ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush: 'best' }];
  renderBoard();
  renderTrain();
}
function puzzleWrong(text) {
  const sp = special;
  const p = sp.puzzle;
  if (!sp.failed) { sp.failed = true; gradePuzzle(p.id, false); }
  sp.state = 'wrong';
  sp.msg = '✗ ' + text + ' Réessayez.';
  sp.msgCls = 'err';
  renderBoard();
  renderTrain();
  sp.timer = setTimeout(() => {
    if (special !== sp || sp.state !== 'wrong') return;
    sp.fen = p.fen;
    sp.lastMove = null;
    sp.state = 'solve';
    renderBoard();
    renderTrain();
  }, 1100);
}
function puzzleHint() {
  const sp = special;
  if (sp.state !== 'solve') return;
  if (!sp.failed) { sp.failed = true; gradePuzzle(sp.puzzle.id, false); }
  sp.shapes = [{ orig: sp.puzzle.best.slice(0, 2), brush: 'best' }];
  sp.msg = 'Indice : la pièce entourée doit bouger.';
  sp.msgCls = '';
  renderBoard();
  renderTrain();
}
function puzzleSolution() {
  const sp = special;
  const p = sp.puzzle;
  if (!sp.failed) { sp.failed = true; gradePuzzle(p.id, false); }
  clearTimeout(sp.timer);
  const chess = new Chess(p.fen);
  try {
    const m = chess.move({ from: p.best.slice(0, 2), to: p.best.slice(2, 4), promotion: p.best[4] });
    sp.fen = chess.fen();
    sp.lastMove = [m.from, m.to];
  } catch { /* position inattendue */ }
  sp.shapes = [{ orig: p.best.slice(0, 2), dest: p.best.slice(2, 4), brush: 'best' }];
  sp.state = 'shown';
  sp.done++;
  sp.msg = `Solution : <b>${sanHtml(p.bestSan || p.best)}</b>. L'exercice reviendra dans 10 minutes.`;
  sp.msgCls = '';
  renderBoard();
  renderTrain();
}
function puzzleNext() {
  const sp = special;
  const p = nextPuzzle({ force: sp.force, exclude: sp.puzzle.id });
  if (!p) {
    exitSpecial();
    toast(`Séance terminée : ${sp.solved} / ${sp.done} réussi(s) du premier coup`);
    return;
  }
  loadPuzzle(p);
}

// ---------------------------------------------------------------- Partie contre Stockfish
let opponent = null;
let opponentPromise = null;
const PLAY_LEVELS = [
  { id: '600', label: 'Débutant (≈ 600)', skill: 0, depth: 1, movetime: 80 },
  { id: '900', label: 'Novice (≈ 900)', skill: 1, depth: 3, movetime: 150 },
  { id: '1200', label: 'Club (≈ 1200)', skill: 4, movetime: 250 },
  { id: '1400', label: 'Elo 1400', elo: 1400 }, { id: '1600', label: 'Elo 1600', elo: 1600 },
  { id: '1800', label: 'Elo 1800', elo: 1800 }, { id: '2000', label: 'Elo 2000', elo: 2000 },
  { id: '2200', label: 'Elo 2200', elo: 2200 }, { id: '2500', label: 'Elo 2500', elo: 2500 },
  { id: '2800', label: 'Elo 2800', elo: 2800 }, { id: 'max', label: 'Pleine puissance', movetime: 1500 },
];
function getOpponent() {
  if (!opponentPromise) {
    opponent = new Engine({ flavor: 'lite-single', threads: 1, hash: 16 });
    opponentPromise = opponent.init();
    opponentPromise.catch(() => { opponentPromise = null; });
  }
  return opponentPromise;
}
async function startPlay() {
  if (review.running || batch.running) { toast('Attendez la fin de l\'analyse en cours'); return; }
  if (cur.terminal === undefined) cur.terminal = terminalScore(cur.fen);
  if (cur.terminal) { toast('La partie est terminée dans cette position'); return; }
  const level = PLAY_LEVELS.find(l => l.id === settings.playLevel) || PLAY_LEVELS[4];
  const userColor = settings.playColor === 'turn' ? cur.turn : settings.playColor;
  let eng;
  try { eng = await getOpponent(); } catch (e) { toast('Moteur adversaire indisponible : ' + e.message, true); return; }
  eng.setOption('UCI_LimitStrength', level.elo ? 'true' : 'false');
  if (level.elo) eng.setOption('UCI_Elo', level.elo);
  eng.setOption('Skill Level', level.skill ?? 20);
  eng.newGame();
  enterSpecial({ kind: 'play', board: false, hideEngine: !settings.playShowEval, lockNav: true, userColor, level, start: cur, over: null, thinking: false });
  orientation = userColor === 'w' ? 'white' : 'black';
  renderAll();
  if (cur.turn !== userColor) engineMove();
}
function gameOverText(node) {
  const chess = new Chess(node.fen);
  if (chess.isCheckmate()) return chess.turn() === special.userColor ? 'Échec et mat : Stockfish gagne.' : 'Échec et mat : vous gagnez ! 🎉';
  if (chess.isStalemate()) return 'Pat : partie nulle.';
  if (chess.isInsufficientMaterial()) return 'Matériel insuffisant : partie nulle.';
  if (+node.fen.split(' ')[4] >= 100) return 'Règle des 50 coups : partie nulle.';
  const key = node.fen.split(' ').slice(0, 4).join(' ');
  let reps = 0;
  for (const n of node.path()) if (n.fen.split(' ').slice(0, 4).join(' ') === key) reps++;
  if (reps >= 3) return 'Triple répétition : partie nulle.';
  return null;
}
function checkGameOver() {
  const sp = special;
  if (!sp || sp.kind !== 'play') return true;
  const t = gameOverText(cur);
  if (t) { sp.over = t; toast(t); renderBoard(); renderTrain(); return true; }
  return false;
}
function afterUserPlay() {
  if (!checkGameOver()) engineMove();
}
async function engineMove() {
  const sp = special;
  if (!sp || sp.kind !== 'play' || sp.over) return;
  const node = cur;
  sp.thinking = true;
  renderBoard();
  renderTrain();
  const t0 = performance.now();
  let res = null;
  try {
    const eng = await getOpponent();
    const lvl = sp.level;
    res = await eng.analyze({
      fen: tree.startFen, moves: node.uciPath(), turn: node.turn, multipv: 1,
      depth: lvl.depth, movetime: lvl.depth ? undefined : (lvl.movetime || 500),
    });
  } catch (e) { console.error(e); }
  const wait = 350 - (performance.now() - t0);
  if (wait > 0) await sleep(wait);
  if (special !== sp || cur !== node) return;
  sp.thinking = false;
  const uci = res && res.bestmove && res.bestmove !== '(none)' ? res.bestmove : res && res.lines[0] && res.lines[0].pv[0];
  if (!uci) { checkGameOver(); renderTrain(); return; }
  const child = tree.addMove(node, { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (!child) { renderTrain(); return; }
  movesDirty = true;
  goTo(child);
  saveLocalSoon();
  checkGameOver();
  renderTrain();
}
function playTakeback() {
  const sp = special;
  if (!sp || sp.kind !== 'play') return;
  if (opponent) opponent.stop();
  sp.thinking = false;
  sp.over = null;
  const starts = new Set(sp.start.path());
  let n = cur;
  // revenir au dernier moment où c'était à vous, avant votre dernier coup
  if (n !== sp.start && !starts.has(n)) n = n.parent;
  while (n && n !== sp.start && n.turn !== sp.userColor) n = n.parent;
  if (!n) n = sp.start;
  goTo(n);
  renderTrain();
  if (cur.turn !== sp.userColor) engineMove();
}

// ---------------------------------------------------------------- Devine le coup
function startGuess() {
  if (!cur.children[0]) { toast('Aucun coup à deviner après cette position : chargez une partie et placez-vous avant la suite'); return; }
  const side = settings.guessSide || 'w';
  enterSpecial({ kind: 'guess', board: false, hideEngine: true, lockNav: true, hideFuture: true, side, score: 0, max: 0, count: 0, exact: 0, feedback: null, history: [], awaiting: null, checking: false, done: false });
  if (side !== 'both') orientation = side === 'w' ? 'white' : 'black';
  advanceGuess();
}
function advanceGuess() {
  const sp = special;
  if (!sp || sp.kind !== 'guess') return;
  const nxt = cur.children[0];
  if (!nxt) { sp.done = true; sp.awaiting = null; movesDirty = true; renderAll(); return; }
  if (sp.side !== 'both' && nxt.color !== sp.side) {
    sp.awaiting = null;
    renderTrain();
    sp.timer = setTimeout(() => { if (special !== sp) return; movesDirty = true; goTo(nxt); advanceGuess(); }, Math.min(900, settings.speed));
    return;
  }
  sp.awaiting = nxt;
  movesDirty = true;
  renderBoard();
  renderTrain();
}
async function guessMove(mv) {
  const sp = special;
  const target = sp.awaiting;
  if (!target || sp.checking) { renderBoard(); return; }
  const chess = new Chess(cur.fen);
  let m;
  try { m = chess.move(mv); } catch { renderBoard(); return; }
  const uci = m.from + m.to + (m.promotion || '');
  sp.count++;
  sp.max += 3;
  let pts = 0, text;
  if (uci === target.uci) {
    pts = 3; sp.exact++;
    text = `✓ Exact ! ${sanHtml(m.san)} est le coup de la partie.`;
  } else {
    sp.checking = true;
    sp.feedback = { text: `Vous proposez ${sanHtml(m.san)} : vérification par le moteur…`, pts: null };
    renderBoard();
    renderTrain();
    let gs = terminalScore(chess.fen()), ts = nodeScore(target);
    try {
      const eng = await getEngine();
      if (!gs) { const r = await eng.analyze({ fen: chess.fen(), moves: [], turn: chess.turn(), depth: 12, multipv: 1 }); gs = r && r.lines[0] && r.lines[0].score; }
      if (!ts) { const r = await eng.analyze({ fen: target.fen, moves: [], turn: target.turn, depth: 12, multipv: 1 }); ts = r && r.lines[0] && r.lines[0].score; }
    } catch { /* moteur indisponible */ }
    if (special !== sp) return;
    sp.checking = false;
    const wG = winChanceFor(gs, m.color), wT = winChanceFor(ts, m.color);
    const tSan = sanHtml(target.san);
    if (gs && ts && wG >= wT + 0.05) { pts = 3; text = `★ ${sanHtml(m.san)} est même meilleur que le coup de la partie (${tSan}) !`; }
    else if (gs && ts && wG >= wT - 0.03) { pts = 2; text = `✓ ${sanHtml(m.san)} vaut le coup de la partie, ${tSan}.`; }
    else if (gs && ts && wG >= wT - 0.10) { pts = 1; text = `≈ ${sanHtml(m.san)} est jouable ; la partie a continué par ${tSan}.`; }
    else { text = `✗ ${sanHtml(m.san)} est moins bon${gs ? ` (${formatScore(gs)})` : ''} ; la partie a continué par ${tSan}${ts ? ` (${formatScore(ts)})` : ''}.`; }
  }
  sp.score += pts;
  sp.history.unshift({ label: moveLabel(target), guess: m.san, pts });
  sp.feedback = { text, pts, node: target, guessArrow: uci !== target.uci ? [m.from, m.to] : null };
  sp.awaiting = null;
  movesDirty = true;
  goTo(target);
  sp.timer = setTimeout(advanceGuess, 700);
}
function guessSkip() {
  const sp = special;
  if (!sp || !sp.awaiting || sp.checking) return;
  const target = sp.awaiting;
  sp.history.unshift({ label: moveLabel(target), guess: null, pts: 0 });
  sp.feedback = { text: `Coup révélé : ${moveLabel(target)}.`, pts: null, node: target };
  sp.awaiting = null;
  movesDirty = true;
  goTo(target);
  sp.timer = setTimeout(advanceGuess, 500);
}

// ---------------------------------------------------------------- Onglet Entraînement
function renderTrain() {
  const c = $('#train-content');
  if (!c) return;
  if (special && special.kind === 'puzzle') { c.innerHTML = puzzlePanel(); return; }
  if (special && special.kind === 'play') { c.innerHTML = playPanel(); return; }
  if (special && special.kind === 'guess') { c.innerHTML = guessPanel(); return; }
  const pc = puzzleCounts();
  const names = parseNames(settings.myName);
  const boxLbl = ['à revoir', '1 j', '3 j', '7 j', '16 j', '35 j'];
  const maxBox = Math.max(1, ...pc.boxes);
  const boxes = pc.boxes.map((v, i) => `<div class="box-col" title="Boîte ${i} : ${v} exercice(s)"><span class="box-bar"><span style="height:${(100 * v / maxBox).toFixed(0)}%"></span></span><b>${v}</b><small>${boxLbl[i]}</small></div>`).join('');
  const guessDefault = settings.guessSide || 'w';
  c.innerHTML = `
    <div class="train-card">
      <h3>🧩 Exercices tirés de vos erreurs</h3>
      <p class="muted">Chaque erreur, gaffe ou coup manqué de vos parties analysées devient un exercice : retrouvez le bon coup. Un exercice réussi revient de plus en plus tard (répétition espacée), un exercice raté revient vite.</p>
      ${pc.total ? `<div class="train-stats"><b>${pc.total}</b> exercice${pc.total > 1 ? 's' : ''} · <b>${pc.due}</b> à réviser maintenant${!pc.due && pc.nextDue ? ` · prochain ${formatDue(pc.nextDue)}` : ''}</div><div class="boxes">${boxes}</div>`
        : `<p class="muted"><b>Aucun exercice pour l'instant.</b> Lancez la revue d'une partie, ou analysez des parties de la bibliothèque.${names.length ? '' : ' Astuce : renseignez votre pseudo (⚙ Paramètres) pour ne garder que vos propres erreurs.'}</p>`}
      <div class="row wrap"><button class="btn primary" data-tr="puzzles" ${pc.due ? '' : 'disabled'}>▶ Commencer (${pc.due})</button>
        <button class="btn" data-tr="puzzles-force" ${pc.total ? '' : 'disabled'}>S'entraîner quand même</button></div>
    </div>
    <div class="train-card">
      <h3>🤖 Jouer contre Stockfish</h3>
      <p class="muted">À partir de la position affichée. Vos coups et ceux du moteur sont ajoutés comme variante, pour être analysés ensuite.</p>
      <div class="row wrap">
        <label class="check">Niveau <select id="play-level">${PLAY_LEVELS.map(l => `<option value="${l.id}" ${l.id === (settings.playLevel || '1600') ? 'selected' : ''}>${l.label}</option>`).join('')}</select></label>
        <label class="check">Je joue <select id="play-color"><option value="turn">le camp au trait</option><option value="w" ${settings.playColor === 'w' ? 'selected' : ''}>les Blancs</option><option value="b" ${settings.playColor === 'b' ? 'selected' : ''}>les Noirs</option></select></label>
        <label class="check"><input type="checkbox" id="play-eval" ${settings.playShowEval ? 'checked' : ''}> voir l'évaluation</label>
      </div>
      <div class="row"><button class="btn primary" data-tr="play">▶ Jouer</button></div>
    </div>
    <div class="train-card">
      <h3>🎯 Devine le coup</h3>
      <p class="muted">Rejouez la partie chargée à partir de la position actuelle en devinant les coups. 3 points pour le coup de la partie (ou mieux), 2 s'il est aussi bon, 1 s'il est jouable. La suite, le graphique et le moteur sont masqués.</p>
      <div class="row wrap"><label class="check">Deviner les coups des <select id="guess-side"><option value="w" ${guessDefault === 'w' ? 'selected' : ''}>Blancs</option><option value="b" ${guessDefault === 'b' ? 'selected' : ''}>Noirs</option><option value="both" ${guessDefault === 'both' ? 'selected' : ''}>deux camps</option></select></label>
        <button class="btn primary" data-tr="guess" ${cur.children[0] ? '' : 'disabled'}>▶ Commencer</button></div>
      ${cur.children[0] ? '' : '<p class="muted" style="font-size:12.5px">Chargez une partie et revenez au début (↑) pour jouer.</p>'}
    </div>`;
}
function puzzlePanel() {
  const sp = special;
  const p = sp.puzzle;
  const pc = puzzleCounts();
  const who = p.color === 'w' ? 'Blancs' : 'Noirs';
  const num = Math.floor((p.ply + 1) / 2) + (p.color === 'w' ? '.' : '…');
  const solving = sp.state === 'solve' || sp.state === 'wrong' || sp.state === 'checking';
  return `<div class="train-card active">
    <h3>🧩 Exercice <span class="muted">· boîte ${p.box}/5</span></h3>
    <div class="tr-prompt">${solving ? `Trouvez le meilleur coup pour les <b>${who}</b>.` : 'Exercice terminé.'}</div>
    ${sp.msg ? `<div class="tr-msg ${sp.msgCls}">${sp.msg}</div>` : ''}
    <div class="tr-meta">Tiré de <b>${esc(p.game)}</b>${p.date ? ' · ' + esc(p.date.replace(/\.\?\?/g, '')) : ''} — dans la partie : ${iconSvg(p.type, 16)} <b>${num} ${sanHtml(p.san)}</b> (${CLS[p.type].label.toLowerCase()})</div>
    <div class="row wrap">
      ${solving ? `<button class="btn" data-tr="hint" ${sp.state !== 'solve' ? 'disabled' : ''}>💡 Indice</button><button class="btn" data-tr="solution">Voir la solution</button>`
        : `<button class="btn primary" data-tr="next">Suivant ▶</button><button class="btn demo-btn" data-tr="pz-demo">▶ Démontrer la suite</button>`}
      <span class="grow"></span>
      <button class="btn" data-tr="open-game" title="Ouvrir la partie d'origine à ce coup">Ouvrir la partie</button>
      <button class="btn" data-tr="quit">Quitter</button>
    </div>
    <div class="muted" style="font-size:12.5px">Séance : ${sp.solved} réussi(s) du premier coup sur ${sp.done} · ${pc.due} à réviser</div>
  </div>`;
}
function playPanel() {
  const sp = special;
  const yourTurn = cur.turn === sp.userColor;
  const msg = sp.over ? `<b>${sp.over}</b>` : sp.thinking ? 'Stockfish réfléchit…' : yourTurn ? `À vous de jouer (${sp.userColor === 'w' ? 'Blancs' : 'Noirs'}).` : '…';
  return `<div class="train-card active">
    <h3>🤖 Partie contre Stockfish <span class="muted">· ${esc(sp.level.label)}</span></h3>
    <div class="tr-msg ${sp.over ? 'ok' : ''}">${msg}</div>
    <div class="row wrap">
      <button class="btn" data-tr="takeback">↶ Reprendre mon coup</button>
      <button class="btn" data-tr="flip">⇅ Retourner</button>
      <span class="grow"></span>
      <button class="btn primary" data-tr="play-analyse" title="Quitter le jeu et analyser les coups avec le moteur">Analyser la partie</button>
      <button class="btn" data-tr="quit">Quitter</button>
    </div>
    <p class="muted" style="font-size:12.5px">Les coups sont enregistrés comme variante à partir de la position de départ. « Analyser la partie » rend la main au moteur d'analyse.</p>
  </div>`;
}
function guessPanel() {
  const sp = special;
  const who = sp.awaiting ? (sp.awaiting.color === 'w' ? 'Blancs' : 'Noirs') : '';
  const pct = sp.max ? Math.round(100 * sp.score / sp.max) : 0;
  let msg = '';
  if (sp.done) msg = `<b>Fin de la partie !</b> Score final : ${sp.score} / ${sp.max} (${pct} %), ${sp.exact} coup(s) exact(s) sur ${sp.count}.`;
  else if (sp.checking) msg = 'Vérification…';
  else if (sp.awaiting) msg = `Quel coup ont joué les <b>${who}</b> ? Jouez-le sur l'échiquier.`;
  else msg = 'L\'adversaire joue…';
  const fb = sp.feedback ? `<div class="tr-feedback ${sp.feedback.pts == null ? '' : 'pts' + sp.feedback.pts}">${sp.feedback.text}${sp.feedback.pts != null ? ` <b>+${sp.feedback.pts}</b>` : ''}</div>` : '';
  const hist = sp.history.slice(0, 12).map(h => `<div class="gh"><span>${h.label}</span><span class="muted">${h.guess ? 'vous : ' + sanHtml(h.guess) : 'passé'}</span><b class="pts${h.pts}">+${h.pts}</b></div>`).join('');
  return `<div class="train-card active">
    <h3>🎯 Devine le coup <span class="muted">· ${{ w: 'Blancs', b: 'Noirs', both: 'deux camps' }[sp.side]}</span></h3>
    <div class="guess-score"><b>${sp.score}</b> / ${sp.max} points <span class="muted">· ${sp.count} coup(s) · ${pct} %</span></div>
    <div class="tr-msg">${msg}</div>
    ${fb}
    <div class="row wrap">
      ${sp.done ? '' : `<button class="btn" data-tr="skip" ${sp.awaiting && !sp.checking ? '' : 'disabled'}>Passer (révéler le coup)</button>`}
      <span class="grow"></span><button class="btn" data-tr="quit">${sp.done ? 'Terminer' : 'Quitter'}</button>
    </div>
    ${hist ? `<div class="guess-hist">${hist}</div>` : ''}
  </div>`;
}
$('#train-content').addEventListener('click', e => {
  const b = e.target.closest('[data-tr]');
  if (!b || b.disabled) return;
  const a = b.dataset.tr;
  if (a === 'puzzles') startPuzzles(false);
  else if (a === 'puzzles-force') startPuzzles(true);
  else if (a === 'hint') puzzleHint();
  else if (a === 'solution') puzzleSolution();
  else if (a === 'next') puzzleNext();
  else if (a === 'pz-demo') { const p = special.puzzle; startDemo({ fen: p.fen, ply: p.ply - 1, from: null }, p.pv, 'Suite de la solution'); }
  else if (a === 'open-game') { const p = special.puzzle; exitSpecial({ silent: true }); openFromLibrary(p.recId, p.ply); }
  else if (a === 'quit') exitSpecial();
  else if (a === 'play') startPlay();
  else if (a === 'takeback') playTakeback();
  else if (a === 'flip') flip();
  else if (a === 'play-analyse') { exitSpecial(); selectTab('analysis'); if (!settings.engineOn) toggleEngine(true); }
  else if (a === 'guess') startGuess();
  else if (a === 'skip') guessSkip();
});
$('#train-content').addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'play-level') settings.playLevel = t.value;
  else if (t.id === 'play-color') settings.playColor = t.value;
  else if (t.id === 'play-eval') settings.playShowEval = t.checked;
  else if (t.id === 'guess-side') settings.guessSide = t.value;
  else return;
  saveSettings();
});

// =====================================================================  Bibliothèque (IndexedDB)
function serializeAnalyses(t) {
  const out = {};
  for (const n of t.allNodes()) {
    if (n.analysis && n.analysis.lines.length) {
      out[n.uciPath().join(' ')] = { d: n.analysis.depth, l: n.analysis.lines.slice(0, 3).map(l => ({ s: l.score, p: l.pv.slice(0, 12) })) };
    }
  }
  return out;
}
function applyAnalyses(t, analyses) {
  if (!analyses) return;
  const byPath = new Map(t.allNodes().map(n => [n.uciPath().join(' '), n]));
  for (const [k, a] of Object.entries(analyses)) {
    const n = byPath.get(k);
    if (n && (!n.analysis || n.analysis.depth < a.d)) n.analysis = { depth: a.d, lines: a.l.map(l => ({ score: l.s, pv: l.p })) };
  }
}
function reclassifyTree(t) {
  const std = t.isStandardStart;
  for (const n of t.allNodes()) if (n.parent) n.cls = classifyNode(n, { standardStart: std });
}
const keyOf = t => gameKey(t.headers, t.mainline().slice(1).map(n => n.san));

function libraryRecord(t, base, reviewed) {
  const main = t.mainline();
  const sum = summarize(t);
  const info = t.isStandardStart ? openingInfo(main.slice(0, 40)) : null;
  const opening = info ? { eco: info.eco || t.headers.ECO || '', name: info.name } : t.headers.Opening ? { eco: t.headers.ECO || '', name: t.headers.Opening } : null;
  return {
    ...base,
    key: keyOf(t),
    headers: { ...t.headers },
    pgn: exportPgn(t, { withClassification: false }),
    analyses: serializeAnalyses(t),
    reviewed: !!reviewed,
    summary: reviewed ? { w: { accuracy: sum.w.accuracy, counts: sum.w.counts }, b: { accuracy: sum.b.accuracy, counts: sum.b.counts } } : null,
    moveData: reviewed ? moveData(t) : null,
    opening,
    plies: main.length - 1,
    fen: main[main.length - 1].fen,
  };
}
function treeFromRecord(rec) {
  const { tree: t } = parsePgn(rec.pgn);
  applyAnalyses(t, rec.analyses);
  reclassifyTree(t);
  return t;
}
async function saveCurrentToLibrary({ reviewed, source } = {}) {
  if (tree.mainline().length < 2) return null;
  try {
    let base = currentLibId ? await getGame(currentLibId) : null;
    if (!base) base = await findByKey(keyOf(tree));
    const rec = libraryRecord(tree, base || { source: source || 'import' }, reviewed ?? (base ? base.reviewed : false));
    currentLibId = await putGame(rec);
    if (rec.reviewed) syncPuzzles(rec);
    return currentLibId;
  } catch (e) { console.warn('Bibliothèque indisponible', e); return null; }
}
const saveLibrarySoon = debounce(() => { if (currentLibId && !review.running) saveCurrentToLibrary(); }, 2500);
function syncPuzzles(rec) {
  const added = addPuzzlesFromRecord(rec, parseNames(settings.myName));
  if (added) {
    const b = $('#train-badge');
    b.textContent = '+' + added;
    b.classList.remove('hidden');
    if (isTab('train')) renderTrain();
  }
  return added;
}

let lib = { records: [], sel: new Set(), search: '', filter: 'all' };
async function openLibrary() {
  openModal('modal-library');
  $('#lib-depth').innerHTML = [8, 10, 12, 14, 16, 18].map(d => `<option value="${d}" ${d === settings.batchDepth ? 'selected' : ''}>${d}</option>`).join('');
  await refreshLibrary();
  setTimeout(() => $('#lib-search').focus(), 30);
}
async function refreshLibrary() {
  try { lib.records = await listGames(); } catch (e) { toast('Bibliothèque indisponible : ' + e.message, true); lib.records = []; }
  const ids = new Set(lib.records.map(r => r.id));
  for (const id of [...lib.sel]) if (!ids.has(id)) lib.sel.delete(id);
  renderLibrary();
}
function libFiltered() {
  const q = lib.search.trim().toLowerCase();
  const names = parseNames(settings.myName);
  return lib.records.filter(r => {
    if (lib.filter === 'reviewed' && !r.reviewed) return false;
    if (lib.filter === 'todo' && r.reviewed) return false;
    if (lib.filter === 'mine' && !myColor(r, names)) return false;
    if (!q) return true;
    const h = r.headers;
    return [h.White, h.Black, h.Event, h.Site, h.Date, h.ECO, r.opening && r.opening.name, h.Opening].some(x => x && String(x).toLowerCase().includes(q));
  }).sort((a, b) => {
    const da = (a.headers.Date || '').replace(/\?/g, '0'), db = (b.headers.Date || '').replace(/\?/g, '0');
    return da === db ? b.addedAt - a.addedAt : da < db ? 1 : -1;
  });
}
const SRC_LABEL = { lichess: 'lichess', chesscom: 'chess.com', import: '' };
function renderLibrary() {
  const list = $('#lib-list');
  const recs = libFiltered();
  const names = parseNames(settings.myName);
  $('#lib-count').textContent = `${recs.length} / ${lib.records.length} partie${lib.records.length > 1 ? 's' : ''} · ${lib.records.filter(r => r.reviewed).length} analysée${lib.records.filter(r => r.reviewed).length > 1 ? 's' : ''}`;
  $('#lib-all').checked = recs.length > 0 && recs.every(r => lib.sel.has(r.id));
  if (!lib.records.length) {
    list.innerHTML = `<div class="lib-empty">La bibliothèque est vide.<br>Chaque partie importée (PGN, lichess, chess.com) y est enregistrée automatiquement, avec ses analyses.<br><br><button class="btn" data-lib="add-current">＋ Ajouter la partie actuelle</button></div>`;
    renderBatchUi();
    return;
  }
  const res = r => ({ '1-0': '1-0', '0-1': '0-1', '1/2-1/2': '½-½' }[r] || '*');
  let html = `<div class="lib-row head"><span></span><span>Joueurs</span><span>Résultat</span><span>Date</span><span>Ouverture</span><span>Précision ♔ / ♚</span><span>Coups</span><span style="text-align:right"><button class="btn" data-lib="add-current" title="Enregistrer la partie affichée">＋ Partie actuelle</button></span></div>`;
  for (const r of recs) {
    const h = r.headers;
    const mc = myColor(r, names);
    const pw = `<span class="${mc === 'w' ? 'me' : ''}">${esc(h.White || '?')}</span>${h.WhiteElo && h.WhiteElo !== '?' ? ` <span class="muted">${esc(h.WhiteElo)}</span>` : ''}`;
    const pb = `<span class="${mc === 'b' ? 'me' : ''}">${esc(h.Black || '?')}</span>${h.BlackElo && h.BlackElo !== '?' ? ` <span class="muted">${esc(h.BlackElo)}</span>` : ''}`;
    const acc = r.reviewed && r.summary ? `<span class="badge-ok">✓</span> ${r.summary.w.accuracy != null ? r.summary.w.accuracy.toFixed(1) : '–'} / ${r.summary.b.accuracy != null ? r.summary.b.accuracy.toFixed(1) : '–'}` : '<span class="muted">non analysée</span>';
    const op = r.opening ? `${r.opening.eco ? esc(r.opening.eco) + ' · ' : ''}${esc(r.opening.name)}` : '';
    html += `<div class="lib-row ${r.id === currentLibId ? 'current' : ''}" data-id="${r.id}">
      <input type="checkbox" data-sel ${lib.sel.has(r.id) ? 'checked' : ''}>
      <span class="players" ${r.fen ? `data-pfen="${esc(r.fen)}" data-pcap="Position finale"` : ''}>${pw} – ${pb}${SRC_LABEL[r.source] ? `<span class="src-tag">${SRC_LABEL[r.source]}</span>` : ''}</span>
      <span class="res">${res(h.Result)}</span><span class="muted">${esc((h.Date || '').replace(/\.\?\?/g, ''))}</span>
      <span class="op" title="${op.replace(/<[^>]+>/g, '')}">${op}</span><span class="acc2">${acc}</span><span class="muted">${Math.ceil((r.plies || 0) / 2)}</span>
      <span class="acts"><button class="btn" data-lib="open">Ouvrir</button><button class="btn" data-lib="del" title="Supprimer">✕</button></span></div>`;
  }
  list.innerHTML = html;
  renderBatchUi();
}
$('#lib-search').addEventListener('input', debounce(e => { lib.search = e.target.value; renderLibrary(); }, 150));
$('#lib-filter').addEventListener('change', e => { lib.filter = e.target.value; renderLibrary(); });
$('#lib-depth').addEventListener('change', e => { settings.batchDepth = +e.target.value; saveSettings(); });
$('#lib-all').addEventListener('change', e => {
  for (const r of libFiltered()) { if (e.target.checked) lib.sel.add(r.id); else lib.sel.delete(r.id); }
  renderLibrary();
});
$('#lib-list').addEventListener('change', e => {
  if (!e.target.matches('[data-sel]')) return;
  const id = +e.target.closest('[data-id]').dataset.id;
  if (e.target.checked) lib.sel.add(id); else lib.sel.delete(id);
  $('#lib-all').checked = libFiltered().every(r => lib.sel.has(r.id));
});
$('#lib-list').addEventListener('click', async e => {
  const b = e.target.closest('[data-lib]');
  const row = e.target.closest('.lib-row[data-id]');
  if (b && b.dataset.lib === 'add-current') {
    if (tree.mainline().length < 2) { toast('La partie actuelle ne contient aucun coup'); return; }
    await saveCurrentToLibrary({ source: 'import' });
    toast('Partie enregistrée dans la bibliothèque');
    refreshLibrary();
    return;
  }
  if (!row) return;
  const id = +row.dataset.id;
  if (b && b.dataset.lib === 'del') {
    const r = lib.records.find(x => x.id === id);
    if (!confirm(`Supprimer « ${r.headers.White} – ${r.headers.Black} » de la bibliothèque ?`)) return;
    await deleteGame(id);
    removePuzzlesOf(r.key);
    if (id === currentLibId) currentLibId = null;
    refreshLibrary();
    return;
  }
  if (b && b.dataset.lib === 'open') openFromLibrary(id);
});
$('#lib-list').addEventListener('dblclick', e => {
  const row = e.target.closest('.lib-row[data-id]');
  if (row && !e.target.closest('input, button')) openFromLibrary(+row.dataset.id);
});
async function openFromLibrary(id, ply = 0) {
  const rec = await getGame(id);
  if (!rec) { toast('Partie introuvable', true); return; }
  let t;
  try { t = treeFromRecord(rec); } catch (e) { toast('Partie illisible : ' + e.message, true); return; }
  closeModals();
  loadTree(t, { libId: id });
  if (ply) {
    const n = t.mainline()[ply];
    if (n) goTo(n);
  }
  if (rec.reviewed) { const b = $('#review-badge'); b.textContent = '✓'; b.classList.remove('hidden'); }
}
$('#btn-lib-delete').addEventListener('click', async () => {
  const ids = [...lib.sel];
  if (!ids.length) { toast('Sélectionnez des parties'); return; }
  if (!confirm(`Supprimer ${ids.length} partie${ids.length > 1 ? 's' : ''} de la bibliothèque ?`)) return;
  for (const id of ids) {
    const r = lib.records.find(x => x.id === id);
    await deleteGame(id);
    if (r) removePuzzlesOf(r.key);
    if (id === currentLibId) currentLibId = null;
  }
  lib.sel.clear();
  refreshLibrary();
});
$('#btn-lib-export').addEventListener('click', async () => {
  const ids = lib.sel.size ? [...lib.sel] : libFiltered().map(r => r.id);
  if (!ids.length) return;
  const parts = [];
  for (const id of ids) {
    const r = lib.records.find(x => x.id === id);
    if (!r) continue;
    try { parts.push(r.reviewed ? exportPgn(treeFromRecord(r), { clsNag }) : r.pgn); } catch { parts.push(r.pgn); }
  }
  download(`chesstrain_${parts.length}_parties.pgn`, parts.join('\n\n'));
});

// ---------------------------------------------------------------- Import en ligne
$('#btn-online').addEventListener('click', fetchOnline);
$('#online-user').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fetchOnline(); } });
async function fetchOnline() {
  const src = $('#online-src').value;
  const user = $('#online-user').value.trim();
  const max = +$('#online-max').value;
  const st = $('#online-status');
  st.className = 'muted';
  if (!user) { st.textContent = 'Indiquez un pseudo'; st.className = 'err'; return; }
  settings.onlineSrc = src;
  settings.onlineUser = user;
  saveSettings();
  st.textContent = 'Téléchargement…';
  $('#btn-online').disabled = true;
  try {
    const text = src === 'lichess'
      ? await fetchLichess(user, max)
      : await fetchChessCom(user, max, undefined, m => { st.textContent = `Lecture des archives ${m}…`; });
    $('#import-text').value = text;
    importState.source = src;
    detectImport();
    const names = parseNames(settings.myName);
    if (!names.includes(user.toLowerCase())) {
      settings.myName = [...String(settings.myName || '').split(',').map(x => x.trim()).filter(Boolean), user].join(', ');
      saveSettings();
    }
    st.textContent = `${importState.games.length || 1} partie(s) récupérée(s) — « ${user} » est retenu comme votre pseudo`;
  } catch (e) {
    st.textContent = e.name === 'TypeError' ? 'Connexion impossible (hors ligne ou site bloqué)' : e.message;
    st.className = 'err';
  } finally { $('#btn-online').disabled = false; }
}
$('#btn-import-all').addEventListener('click', importAllToLibrary);
async function importAllToLibrary() {
  const games = importState.games;
  if (!games.length) return;
  const btn = $('#btn-import-all');
  btn.disabled = true;
  let added = 0, dup = 0, bad = 0;
  try {
    for (let i = 0; i < games.length; i++) {
      btn.textContent = `📚 Ajout… ${i + 1}/${games.length}`;
      let t;
      try { t = parsePgn(games[i]).tree; } catch { bad++; continue; }
      if (t.root.children.length === 0) { bad++; continue; }
      if (await findByKey(keyOf(t))) { dup++; continue; }
      await putGame(libraryRecord(t, { source: importState.source || 'import' }, false));
      added++;
      if (i % 10 === 9) await new Promise(r => setTimeout(r, 0));
    }
  } finally {
    btn.disabled = false;
    btn.textContent = '📚 Tout ajouter à la bibliothèque';
  }
  toast(`${added} partie(s) ajoutée(s)${dup ? ` · ${dup} déjà présente(s)` : ''}${bad ? ` · ${bad} illisible(s)` : ''}`);
  closeModals();
  openLibrary();
}

// ---------------------------------------------------------------- Analyse par lot
$('#btn-lib-analyze').addEventListener('click', () => {
  const ids = lib.sel.size ? [...lib.sel] : [];
  if (!ids.length) { toast('Sélectionnez les parties à analyser (cases à cocher)'); return; }
  const todo = ids.filter(id => { const r = lib.records.find(x => x.id === id); return r && !r.reviewed; });
  const list = todo.length ? todo : ids;
  runBatch(list);
});
async function runBatch(ids) {
  if (batch.running) { toast('Une analyse par lot est déjà en cours'); return; }
  if (review.running) { toast('Attendez la fin de la revue en cours'); return; }
  let eng;
  try { eng = await getEngine(); } catch { return; }
  if (special) exitSpecial({ silent: true });
  stopAutoplay();
  if (demo) { clearTimeout(demo.timer); demo = null; renderAll(); }
  batch = { running: true, cancel: false, done: 0, total: ids.length, cur: 0, curTotal: 0, phase: 'analyse', label: '' };
  liveToken++;
  eng.stop();
  renderEngine();
  renderShapes();
  renderBatchUi();
  let done = 0;
  for (const id of ids) {
    if (batch.cancel) break;
    const rec = await getGame(id);
    if (!rec) continue;
    let t;
    try { t = treeFromRecord(rec); } catch { continue; }
    batch.label = `${rec.headers.White || '?'} – ${rec.headers.Black || '?'}`;
    batch.cur = 0;
    batch.curTotal = t.mainline().length;
    renderBatchUi();
    let ok = false;
    try {
      ok = await reviewGame(eng, t, {
        depth: settings.batchDepth, verify: settings.verifyCritical,
        onProgress: (i, total, n, phase) => { batch.cur = i; batch.curTotal = total; batch.phase = phase; renderBatchSoon(); },
        isCancelled: () => batch.cancel,
      });
    } catch (e) { console.error(e); }
    if (!ok) break;
    const nrec = libraryRecord(t, rec, true);
    await putGame(nrec);
    syncPuzzles(nrec);
    done++;
    batch.done = done;
    if (id === currentLibId) { applyAnalyses(tree, nrec.analyses); reclassifyAll(); renderAll(); }
    if (!$('#modal-library').classList.contains('hidden')) refreshLibrary();
  }
  const cancelled = batch.cancel;
  batch = { running: false, cancel: false, done: 0, total: 0, label: '' };
  renderBatchUi();
  if (!$('#modal-library').classList.contains('hidden')) refreshLibrary();
  toast(cancelled ? `Analyse par lot interrompue (${done} partie(s) analysée(s))` : `Analyse par lot terminée : ${done} partie(s) ✓`);
  startLive();
}
const renderBatchSoon = throttleRaf(() => renderBatchUi());
function renderBatchUi() {
  const pill = $('#batch-pill');
  const box = $('#lib-batch');
  if (!batch.running) { pill.classList.add('hidden'); box.classList.add('hidden'); return; }
  const frac = batch.total ? (batch.done + (batch.curTotal ? batch.cur / batch.curTotal : 0)) / batch.total : 0;
  const pct = Math.round(100 * frac);
  pill.classList.remove('hidden');
  pill.title = 'Analyse par lot : cliquez pour ouvrir la bibliothèque';
  pill.innerHTML = `⚙ Lot ${batch.done + 1}/${batch.total} <span class="bp-bar"><span style="width:${pct}%"></span></span> ${pct} %`;
  box.classList.remove('hidden');
  box.innerHTML = `<span>⚙ Partie ${Math.min(batch.done + 1, batch.total)} / ${batch.total} : <b>${esc(batch.label)}</b> — ${batch.phase === 'verify' ? 'vérification' : 'analyse'} ${batch.cur}/${batch.curTotal}</span>
    <div class="progress"><div style="width:${pct}%"></div></div><button class="btn" id="btn-batch-cancel">Interrompre</button>`;
}
$('#lib-batch').addEventListener('click', e => { if (e.target.id === 'btn-batch-cancel') { batch.cancel = true; if (engine) engine.stop(); } });
$('#batch-pill').addEventListener('click', openLibrary);

// ---------------------------------------------------------------- Statistiques
let statsRecords = [];
async function openStats() {
  openModal('modal-stats');
  $('#stats-content').innerHTML = '<div class="stats-empty">Chargement…</div>';
  try { statsRecords = await listGames(); } catch (e) { statsRecords = []; }
  $('#stats-names').value = settings.myName || '';
  renderStats();
}
function renderStats() {
  let names = parseNames($('#stats-names').value);
  const hint = $('#stats-hint');
  hint.textContent = '';
  if (!statsRecords.length) {
    $('#stats-content').innerHTML = '<div class="stats-empty">La bibliothèque est vide : importez des parties (PGN, lichess ou chess.com) pour obtenir des statistiques.</div>';
    return;
  }
  if (!names.length) {
    const g = guessPlayer(statsRecords);
    if (g) { names = [g.toLowerCase()]; hint.textContent = `joueur le plus fréquent : ${g} — saisissez votre pseudo pour le mémoriser`; }
    else { $('#stats-content').innerHTML = '<div class="stats-empty">Indiquez votre pseudo (tel qu\'il apparaît dans les PGN) pour calculer vos statistiques.</div>'; return; }
  }
  const st = computeStats(statsRecords, names);
  const notReviewed = statsRecords.filter(r => myColor(r, names) && !r.reviewed).length;
  if (notReviewed) hint.textContent += (hint.textContent ? ' · ' : '') + `${notReviewed} partie(s) non analysée(s) : utilisez « Analyser la sélection » dans la bibliothèque`;
  $('#stats-content').innerHTML = statsHtml(st, { esc, iconSvg });
}
$('#stats-names').addEventListener('input', debounce(e => {
  settings.myName = e.target.value.trim();
  saveSettings();
  renderStats();
}, 300));
$('#stats-content').addEventListener('click', e => {
  const o = e.target.closest('[data-open]');
  if (o) openFromLibrary(+o.dataset.open, o.dataset.ply ? +o.dataset.ply : 0);
});

// =====================================================================  Événements globaux
$('#btn-import').addEventListener('click', () => openImport());
$('#btn-new').addEventListener('click', () => {
  if (tree.root.children.length && !confirm('Commencer une nouvelle analyse ? La partie actuelle sera remplacée.')) return;
  loadTree(new GameTree());
});
$('#btn-export').addEventListener('click', openExport);
$('#btn-library').addEventListener('click', openLibrary);
$('#btn-stats').addEventListener('click', openStats);
$('#btn-settings').addEventListener('click', () => { renderSettings(); openModal('modal-settings'); });
$('#btn-flip').addEventListener('click', flip);
$('#btn-play').addEventListener('click', toggleAutoplay);
$$('[data-nav]').forEach(b => b.addEventListener('click', () => ({ first, prev, next, last })[b.dataset.nav]()));
$('#speed').addEventListener('change', e => { settings.speed = +e.target.value; saveSettings(); });
$('#engine-toggle').addEventListener('change', e => toggleEngine(e.target.checked));
$('#mpv-minus').addEventListener('click', () => setMultiPv(settings.multipv - 1));
$('#mpv-plus').addEventListener('click', () => setMultiPv(settings.multipv + 1));
$('#btn-threat').addEventListener('click', () => toggleThreat());

function toggleEngine(on) {
  settings.engineOn = on;
  saveSettings();
  if (!on && engine && !review.running) engine.stop();
  startLive();
  renderAll();
}
function setMultiPv(v) {
  const nv = Math.max(1, Math.min(5, v));
  if (nv === settings.multipv) return;
  settings.multipv = nv;
  saveSettings();
  startLive();
  renderEngine();
  renderShapes();
}

document.addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const modalOpen = $$('.modal').some(m => !m.classList.contains('hidden'));
  if (modalOpen) { if (e.key === 'Escape') closeModals(); return; }
  switch (e.key) {
    case 'ArrowLeft': prev(); break;
    case 'ArrowRight': next(); break;
    case 'ArrowUp': case 'Home': first(); break;
    case 'ArrowDown': case 'End': last(); break;
    case ' ': toggleAutoplay(); break;
    case 'f': case 'F': flip(); break;
    case 'e': case 'E': toggleEngine(!settings.engineOn); break;
    case 't': case 'T': toggleThreat(); break;
    case 'i': case 'I': openImport(); break;
    case 'b': case 'B': openLibrary(); break;
    case 'Escape':
      if (pendingPromotion) { $('#promo').classList.add('hidden'); pendingPromotion = null; renderBoard(); }
      else if (demo) exitDemo();
      else if (autoplay) stopAutoplay();
      else if (special) exitSpecial();
      break;
    default: return;
  }
  e.preventDefault();
});

let wheelLock = 0;
$('#board-wrap').addEventListener('wheel', e => {
  e.preventDefault();
  const now = performance.now();
  if (now - wheelLock < 70 || Math.abs(e.deltaY) < 4) return;
  wheelLock = now;
  if (e.deltaY > 0) next(); else prev();
}, { passive: false });

// =====================================================================  Démarrage
applySettings();
restoreLocal();
initBoard();
renderAll();
startLive();
getEngine().catch(() => {});
loadOpenings().then(ok => {
  if (!ok) return;
  reclassifyAll();
  renderAll();
});
window.chesstrain = { get tree() { return tree; }, get cur() { return cur; }, get engine() { return engine; }, settings, startReview, goTo };
