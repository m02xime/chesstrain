// Explications en clair des coups classés, et outils « menace ».
import { Chess } from '../vendor/chessjs/chess.js';
import { nodeScore, uciToSan, formatScore, winChanceFor } from './review.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAME = { q: 'la dame', r: 'une tour', b: 'un fou', n: 'un cavalier', p: 'un pion' };
const PIECE_NAME_DEF = { q: 'la dame', r: 'la tour', b: 'le fou', n: 'le cavalier', p: 'le pion', k: 'le roi' };

function material(chess, color) {
  let s = 0;
  for (const row of chess.board()) for (const sq of row) if (sq && sq.color === color) s += VAL[sq.type];
  return s;
}

// Joue une ligne et mesure le bilan matériel pour `color` aux points « stables » (après chaque échange complet)
export function materialSwing(fen, pv, color, maxPly = 8) {
  const chess = new Chess(fen);
  const opp = color === 'w' ? 'b' : 'w';
  const start = material(chess, color) - material(chess, opp);
  let settled = start;
  let lostBiggest = null, wonBiggest = null;
  const n = Math.min(pv.length, maxPly);
  for (let i = 0; i < n; i++) {
    const uci = pv[i];
    let m;
    try { m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { break; }
    if (m.captured) {
      if (m.color === color) { if (!wonBiggest || VAL[m.captured] > VAL[wonBiggest]) wonBiggest = m.captured; }
      else if (!lostBiggest || VAL[m.captured] > VAL[lostBiggest]) lostBiggest = m.captured;
    }
    const diff = material(chess, color) - material(chess, opp);
    const next = pv[i + 1];
    // position stable : le coup suivant n'est pas une capture
    let nextIsCapture = false;
    if (next) { const p = chess.get(next.slice(2, 4)); nextIsCapture = !!(p && p.color !== chess.turn()); }
    if (!nextIsCapture || i === n - 1) settled = diff;
  }
  return { delta: settled - start, lostBiggest, wonBiggest };
}

// Plus grosse pièce du camp `color` laissée en prise (approximation : pièce attaquée et pas assez défendue)
function biggestHanging(fen, color) {
  const chess = new Chess(fen);
  let best = null;
  for (const row of chess.board()) for (const sq of row) {
    if (!sq || sq.color !== color || sq.type === 'k' || sq.type === 'p') continue;
    const attackers = chess.attackers(sq.square, color === 'w' ? 'b' : 'w');
    if (!attackers.length) continue;
    const defenders = chess.attackers(sq.square, color);
    const cheapest = Math.min(...attackers.map(a => VAL[chess.get(a).type] || 100));
    if (!defenders.length || cheapest < VAL[sq.type]) if (!best || VAL[sq.type] > VAL[best.type]) best = sq;
  }
  return best;
}

const mateFor = (score, color) => score && score.type === 'mate' && score.value !== 0 && (color === 'w' ? score.value > 0 : score.value < 0);

// Renvoie une phrase (avec SAN passés par fmt) ou null
export function explainNode(node, fmt = s => s) {
  const cls = node.cls;
  const parent = node.parent;
  if (!cls || !parent) return null;
  const mover = node.color;
  const opp = mover === 'w' ? 'b' : 'w';
  const after = nodeScore(node);
  const reply = node.analysis && node.analysis.lines[0];
  const best = parent.analysis && parent.analysis.lines[0];
  const t = cls.type;

  if (node.terminal && node.terminal.type === 'mate') return 'Échec et mat !';
  if (t === 'forced') return 'C\'était le seul coup légal.';
  if (t === 'book') return null;

  if (t === 'brilliant') {
    const hang = biggestHanging(node.fen, mover);
    const what = hang ? `Sacrifie ${PIECE_NAME_DEF[hang.type]}` : 'Sacrifie du matériel';
    if (mateFor(after, mover)) return `${what} pour forcer le mat en ${Math.abs(after.value)}.`;
    const ep = winChanceFor(after, mover);
    return `${what} : ${ep > 0.85 ? 'l\'attaque qui suit est décisive' : 'la compensation est suffisante'} (${formatScore(after)}).`;
  }
  if (t === 'great') {
    const second = parent.analysis.lines.find(l => l.pv[0] !== cls.bestUci);
    if (second) return `Seul bon coup : la meilleure alternative, ${fmt(uciToSan(parent.fen, second.pv[0]))}, ne donnait que ${formatScore(second.score)}.`;
    return 'Seul coup qui maintient l\'évaluation.';
  }
  if (t === 'best') return null;
  if (t === 'excellent' || t === 'good') {
    return cls.bestSan && !cls.isBest ? `${fmt(cls.bestSan)} était un peu plus précis.` : null;
  }

  // Imprécision, erreur, gaffe, manqué
  const parts = [];
  const replySan = reply && reply.pv[0] ? uciToSan(node.fen, reply.pv[0]) : null;
  if (t !== 'miss') {
    if (mateFor(after, opp)) {
      parts.push(`Permet le mat en ${Math.abs(after.value)}${replySan ? ` après ${fmt(replySan)}` : ''}.`);
    } else if (reply) {
      const sw = materialSwing(node.fen, reply.pv, mover);
      if (sw.delta <= -2) {
        parts.push(`Perd ${PIECE_NAME[sw.lostBiggest] || 'du matériel'}${replySan ? ` après ${fmt(replySan)}` : ''}.`);
      } else {
        const hang = biggestHanging(node.fen, mover);
        if (hang && t !== 'inaccuracy') parts.push(`Laisse ${PIECE_NAME_DEF[hang.type]} en ${hang.square} mal protégé.`);
      }
    }
  }
  if (best && cls.bestSan) {
    if (mateFor(best.score, mover)) {
      parts.push(`${fmt(cls.bestSan)} donnait mat en ${Math.abs(best.score.value)}.`);
    } else {
      const sw = materialSwing(parent.fen, best.pv, mover);
      if (sw.delta >= 2 && sw.wonBiggest) parts.push(`${fmt(cls.bestSan)} gagnait ${PIECE_NAME[sw.wonBiggest]}.`);
    }
  }
  if (t === 'miss') parts.unshift('L\'adversaire venait de faire une faute et ce coup ne la punit pas.');
  if (!parts.length || (parts.length === 1 && t === 'miss')) {
    parts.push(`L'évaluation passe de ${formatScore(cls.bestScore)} à ${formatScore(after)}.`);
  }
  return parts.join(' ');
}

// Position « coup nul » : l'adversaire rejoue (pour voir sa menace). null si impossible (échec).
export function nullMoveFen(fen) {
  const parts = fen.split(' ');
  const chess = new Chess(fen);
  if (chess.inCheck()) return null;
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  const f = parts.join(' ');
  try { new Chess(f); } catch { return null; }
  return f;
}
