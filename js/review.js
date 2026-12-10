// Classification des coups (Manqué → Brillant), précision, revue de partie.
import { Chess } from '../vendor/chessjs/chess.js';
import { isBookPosition } from './openings.js';

export const CLS = {
  brilliant:  { label: 'Brillant',    symbol: '!!', color: '#1baaa6', nag: 3, phrase: 'est un coup brillant' },
  great:      { label: 'Très bon',    symbol: '!',  color: '#5b8baf', nag: 1, phrase: 'est un très bon coup' },
  best:       { label: 'Meilleur',    symbol: '★',  color: '#7fb045', nag: null, phrase: 'est le meilleur coup' },
  excellent:  { label: 'Excellent',   symbol: '👍', color: '#94bb49', nag: null, phrase: 'est un excellent coup' },
  good:       { label: 'Bon',         symbol: '✓',  color: '#8aa88a', nag: null, phrase: 'est un bon coup' },
  book:       { label: 'Théorique',   symbol: '📖', color: '#a88865', nag: null, phrase: 'est un coup théorique' },
  forced:     { label: 'Forcé',       symbol: '→',  color: '#8aa88a', nag: null, phrase: 'est le seul coup légal' },
  inaccuracy: { label: 'Imprécision', symbol: '?!', color: '#f2be3b', nag: 6, phrase: 'est une imprécision' },
  mistake:    { label: 'Erreur',      symbol: '?',  color: '#f59a3e', nag: 2, phrase: 'est une erreur' },
  miss:       { label: 'Manqué',      symbol: '✕',  color: '#ee6b6b', nag: 2, phrase: 'est une occasion manquée' },
  blunder:    { label: 'Gaffe',       symbol: '??', color: '#e0392b', nag: 4, phrase: 'est une gaffe' },
};
// Ordre d'affichage (du meilleur au pire)
export const CLS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

export const clsNag = type => (CLS[type] ? CLS[type].nag : null);

// ------------------------------------------------------------------ Évaluations
// score : { type:'cp'|'mate', value, mated? } du point de vue des Blancs

export function whiteWinChance(score) {
  if (!score) return 0.5;
  if (score.type === 'mate') {
    if (score.value > 0) return 1;
    if (score.value < 0) return 0;
    return score.mated === 'w' ? 0 : 1;
  }
  const cp = Math.max(-1500, Math.min(1500, score.value));
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

export function winChanceFor(score, color) {
  const w = whiteWinChance(score);
  return color === 'w' ? w : 1 - w;
}

export function formatScore(score, { signed = true } = {}) {
  if (!score) return '…';
  if (score.type === 'mate') {
    if (score.value === 0) return score.mated === 'w' ? '0-1' : '1-0';
    return (score.value > 0 ? (signed ? '+' : '') : '-') + 'M' + Math.abs(score.value);
  }
  const v = score.value / 100;
  if (score.draw) return '½-½';
  return (v > 0 && signed ? '+' : '') + v.toFixed(Math.abs(v) >= 10 ? 1 : 2);
}

export function terminalScore(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { type: 'mate', value: 0, mated: c.turn() };
  if (c.isStalemate() || c.isInsufficientMaterial()) return { type: 'cp', value: 0, draw: true };
  return null;
}

export function nodeScore(node) {
  if (node.terminal === undefined) node.terminal = terminalScore(node.fen);
  if (node.terminal) return node.terminal;
  const l = node.analysis && node.analysis.lines[0];
  return l ? l.score : null;
}

// ------------------------------------------------------------------ Sacrifices (SEE)
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const ORDER = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// Gain matériel maximal pour le camp au trait en capturant sur `square` (échange statique, coups légaux)
function see(chess, square, depth = 0) {
  const target = chess.get(square);
  if (!target || depth > 12) return 0;
  const caps = chess.moves({ verbose: true }).filter(m => m.to === square && m.captured);
  if (!caps.length) return 0;
  let least = caps[0];
  for (const m of caps) if (ORDER[m.piece] < ORDER[least.piece]) least = m;
  chess.move({ from: least.from, to: least.to, promotion: 'q' });
  const gain = VAL[target.type] - see(chess, square, depth + 1);
  chess.undo();
  return Math.max(0, gain);
}

// Le coup joué laisse-t-il (au moins) une pièce en prise de façon nette ?
export function isSacrifice(node) {
  const after = new Chess(node.fen);
  if (after.isCheckmate() || after.isStalemate()) return false;
  const mover = node.color;
  const gained = (node.captured ? VAL[node.captured] : 0) + (node.promotion ? VAL[node.promotion] - 1 : 0);
  let maxLoss = 0;
  const board = after.board();
  for (const row of board) {
    for (const sq of row) {
      if (!sq || sq.color !== mover || VAL[sq.type] < 3) continue;
      const g = see(after, sq.square);
      if (g > maxLoss) maxLoss = g;
    }
  }
  return maxLoss - gained >= 2;
}

// ------------------------------------------------------------------ Classification
function inBook(node) {
  for (let n = node; n && n.parent; n = n.parent) if (!isBookPosition(n.fen)) return false;
  return true;
}

export function moveAccuracy(loss) {
  const a = 103.1668 * Math.exp(-0.04354 * (loss * 100)) - 3.1669;
  return Math.max(0, Math.min(100, a));
}

export function uciToSan(fen, uci) {
  try {
    const c = new Chess(fen);
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch { return uci; }
}

export function classifyNode(node, { standardStart = true } = {}) {
  const parent = node.parent;
  if (!parent) return null;
  const mover = node.color;
  const pa = parent.analysis;
  const ptermScore = parent.terminal;
  if (ptermScore) return null;
  const legal = new Chess(parent.fen).moves().length;
  const book = standardStart && inBook(node);

  const afterScore = nodeScore(node);
  if (!pa || !pa.lines.length || !afterScore) {
    if (book) return { type: 'book', loss: 0, accuracy: 100, partial: true };
    if (legal === 1) return { type: 'forced', loss: 0, accuracy: 100, partial: true };
    return null;
  }

  const best = pa.lines[0];
  const bestUci = best.pv[0];
  const epBest = winChanceFor(best.score, mover);
  const isBest = node.uci === bestUci;
  // évaluation du coup joué : même recherche si le coup figure dans les lignes du parent
  const sameLine = pa.lines.find(l => l.pv[0] === node.uci);
  let epPlayed = winChanceFor(sameLine && !node.terminal ? sameLine.score : afterScore, mover);
  if (node.terminal) epPlayed = winChanceFor(node.terminal, mover);
  const second = pa.lines.find(l => l.pv[0] !== bestUci && l !== best) || null;
  const epSecond = second ? winChanceFor(second.score, mover) : null;
  const loss = isBest ? 0 : Math.max(0, epBest - epPlayed);
  const sign = mover === 'w' ? 1 : -1;
  const bestIsMate = best.score.type === 'mate' && sign * best.score.value > 0;
  const gp = parent.parent;
  const gpScore = gp ? (gp.analysis && gp.analysis.lines[0] ? gp.analysis.lines[0].score : null) : null;
  const epPrev = gpScore ? winChanceFor(gpScore, mover) : null;

  let type;
  if (book) type = 'book';
  else if (legal === 1) type = 'forced';
  else {
    // Brillant : bon sacrifice, position correcte après, et pas déjà totalement gagnant sans lui
    // (sauf si le sacrifice force le mat).
    if (loss <= 0.02 && epPlayed >= 0.45 && (epSecond === null || epSecond < 0.97 || bestIsMate) && isSacrifice(node)) {
      type = 'brilliant';
    } else if (isBest || loss < 0.005) {
      type = 'best';
      const recapture = parent.captured && parent.to === node.to;
      const mates = node.terminal && node.terminal.type === 'mate';
      // Très bon : le seul coup qui garde l'évaluation (la 2e option est nettement moins bonne)
      if (isBest && epSecond !== null && epBest - epSecond >= 0.20 && !recapture && !mates && !(epSecond >= 0.9)) type = 'great';
    } else if (loss < 0.02) type = 'excellent';
    else if (loss < 0.05) type = 'good';
    else if (loss < 0.10) type = 'inaccuracy';
    else if (loss < 0.20) type = 'mistake';
    else type = 'blunder';

    if (type === 'inaccuracy' || type === 'mistake' || type === 'blunder') {
      const gift = epPrev !== null && epBest - epPrev >= 0.10;
      if (bestIsMate && epPlayed >= 0.5 && loss >= 0.05) type = 'miss';
      else if (gift && loss >= 0.08 && epPlayed >= epPrev - 0.03) type = 'miss';
    }
  }

  return {
    type,
    loss,
    accuracy: type === 'forced' ? 100 : moveAccuracy(loss),
    epBest, epPlayed,
    bestUci,
    bestSan: uciToSan(parent.fen, bestUci),
    bestScore: best.score,
    bestPv: best.pv.slice(),
    isBest,
    depth: Math.min(pa.depth || 0, node.terminal ? 99 : (node.analysis ? node.analysis.depth : 0)),
  };
}

// ------------------------------------------------------------------ Revue complète
async function analyzeNode(engine, tree, n, depth) {
  if (nodeScore(n) && n.terminal) return true;
  const legal = new Chess(n.fen).moves().length;
  const enough = n.analysis && n.analysis.depth >= depth && n.analysis.lines.length >= Math.min(2, legal);
  if (enough) return true;
  const res = await engine.analyze({ fen: tree.startFen, moves: n.uciPath(), turn: n.turn, depth, multipv: 2 });
  if (!res) return false;
  if (res.lines.length && (!n.analysis || res.depth >= n.analysis.depth)) n.analysis = { depth: res.depth, lines: res.lines };
  return true;
}

// Coup à revérifier plus profondément : faute, coup brillant/très bon, ou désaccord du moteur entre deux profondeurs
function isCritical(n) {
  if (!n.cls || n.cls.partial) return false;
  if (['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(n.cls.type)) return true;
  if (n.cls.isBest && !n.terminal) {
    const own = nodeScore(n);
    if (own && Math.abs(winChanceFor(own, n.color) - n.cls.epBest) > 0.15) return true;
  }
  return false;
}

export async function reviewGame(engine, tree, { depth = 14, verify = true, onProgress = () => {}, isCancelled = () => false } = {}) {
  const nodes = tree.mainline();
  const std = tree.isStandardStart;
  engine.newGame();
  for (let i = 0; i < nodes.length; i++) {
    if (isCancelled()) return false;
    const n = nodes[i];
    const ok = await analyzeNode(engine, tree, n, depth);
    if (!ok && isCancelled()) return false;
    if (n.parent) n.cls = classifyNode(n, { standardStart: std });
    onProgress(i + 1, nodes.length, n, 'analyse');
  }
  for (const n of nodes) n.cls = classifyNode(n, { standardStart: std });

  // 2e passe : moments critiques revérifiés plus profondément
  if (verify) {
    const deep = Math.min(depth + 4, 26);
    const targets = [];
    for (const n of nodes) {
      if (!isCritical(n)) continue;
      for (const x of [n.parent, n]) if (x && !targets.includes(x)) targets.push(x);
    }
    for (let i = 0; i < targets.length; i++) {
      if (isCancelled()) return false;
      const ok = await analyzeNode(engine, tree, targets[i], deep);
      if (!ok && isCancelled()) return false;
      onProgress(i + 1, targets.length, targets[i], 'verify');
    }
    for (const n of nodes) n.cls = classifyNode(n, { standardStart: std });
  }
  return true;
}

// ------------------------------------------------------------------ Données compactes pour la bibliothèque / statistiques
function phaseOf(fen, ply) {
  let mat = 0;
  for (const ch of fen.split(' ')[0]) {
    const v = { n: 3, b: 3, r: 5, q: 9 }[ch.toLowerCase()];
    if (v) mat += v;
  }
  if (mat <= 26) return 'e';          // finale
  return ply <= 20 ? 'o' : 'm';       // ouverture / milieu de jeu
}
const PUZZLE_TYPES = new Set(['inaccuracy', 'mistake', 'blunder', 'miss']);
export function moveData(tree) {
  return tree.mainline().slice(1).map(n => {
    const d = {
      p: n.ply, c: n.color, s: n.san,
      t: n.cls ? n.cls.type : null,
      l: n.cls && n.cls.loss != null ? Math.round(n.cls.loss * 1000) / 1000 : null,
      a: n.cls && n.cls.accuracy != null ? Math.round(n.cls.accuracy * 10) / 10 : null,
      ph: phaseOf(n.parent.fen, n.ply),
    };
    if (n.cls && !n.cls.isBest && n.cls.bestSan) d.b = n.cls.bestSan;
    // Fautes : de quoi construire un exercice (position, coup joué, meilleur coup et alternatives équivalentes)
    if (n.cls && PUZZLE_TYPES.has(n.cls.type) && n.cls.bestUci && n.parent.analysis) {
      d.f = n.parent.fen;
      d.u = n.uci;
      d.bu = n.cls.bestUci;
      const lines = n.parent.analysis.lines;
      const top = winChanceFor(lines[0].score, n.color);
      d.alts = lines.filter(l => l.pv[0] && top - winChanceFor(l.score, n.color) <= 0.02).map(l => l.pv[0]);
      d.pv = lines[0].pv.slice(0, 8);
      d.bs = lines[0].score;
    }
    return d;
  });
}

export function summarize(tree) {
  const nodes = tree.mainline().slice(1);
  const out = {};
  for (const color of ['w', 'b']) {
    const mine = nodes.filter(n => n.color === color);
    const counts = Object.fromEntries(Object.keys(CLS).map(k => [k, 0]));
    const accs = [];
    for (const n of mine) {
      if (!n.cls) continue;
      counts[n.cls.type]++;
      if (!n.cls.partial) accs.push(n.cls.accuracy);
    }
    let accuracy = null;
    if (accs.length) {
      const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
      const harm = accs.length / accs.reduce((a, b) => a + 1 / Math.max(1, b), 0);
      accuracy = (mean + harm) / 2;
    }
    out[color] = { counts, accuracy, moves: mine.length, analyzed: accs.length };
  }
  return out;
}
