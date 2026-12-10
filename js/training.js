// Exercices tirés de vos propres fautes, avec répétition espacée (boîtes de Leitner).
import { myColor } from './stats.js';

const KEY = 'chesstrain.puzzles';
const DAY = 86400000;
// Intervalle avant la prochaine révision selon la boîte (0 = à revoir dans la séance)
export const BOX_INTERVAL = [10 * 60000, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY];
const PUZZLE_TYPES = new Set(['mistake', 'blunder', 'miss']);

export function loadPuzzles() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}
export function savePuzzles(store) {
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { console.warn('Exercices non sauvegardés', e); }
}

// Ajoute (ou met à jour) les exercices issus d'une partie analysée de la bibliothèque. Renvoie le nombre de nouveaux.
export function addPuzzlesFromRecord(rec, names) {
  if (!rec || !rec.moveData) return 0;
  const mine = myColor(rec, names);
  if (names.length && !mine) return 0;          // partie d'autres joueurs : pas d'exercice
  const store = loadPuzzles();
  let added = 0;
  for (const m of rec.moveData) {
    if (!m.f || !m.bu || !PUZZLE_TYPES.has(m.t)) continue;
    if (mine && m.c !== mine) continue;
    const id = rec.key + ':' + m.p;
    const data = {
      id, recId: rec.id, key: rec.key, ply: m.p, fen: m.f, best: m.bu, alts: m.alts && m.alts.length ? m.alts : [m.bu],
      played: m.u, san: m.s, bestSan: m.b, bestScore: m.bs, type: m.t, loss: m.l, color: m.c, pv: m.pv || [m.bu],
      game: `${rec.headers.White || '?'} – ${rec.headers.Black || '?'}`, date: rec.headers.Date || '',
    };
    if (store[id]) Object.assign(store[id], data);
    else { store[id] = { ...data, box: 0, due: 0, tries: 0, ok: 0, last: 0, addedAt: Date.now() }; added++; }
  }
  savePuzzles(store);
  return added;
}

export function removePuzzlesOf(recKey) {
  const store = loadPuzzles();
  for (const id of Object.keys(store)) if (store[id].key === recKey) delete store[id];
  savePuzzles(store);
}

export function puzzleCounts(now = Date.now()) {
  const all = Object.values(loadPuzzles());
  const boxes = [0, 0, 0, 0, 0, 0];
  let due = 0, nextDue = null;
  for (const p of all) {
    boxes[Math.min(5, p.box)]++;
    if (p.due <= now) due++;
    else if (!nextDue || p.due < nextDue) nextDue = p.due;
  }
  return { total: all.length, due, boxes, nextDue };
}

// Prochain exercice : d'abord les échus (les plus anciens), sinon le moins maîtrisé si force=true
export function nextPuzzle({ force = false, exclude = null, now = Date.now() } = {}) {
  const all = Object.values(loadPuzzles()).filter(p => p.id !== exclude);
  const due = all.filter(p => p.due <= now).sort((a, b) => a.due - b.due || a.box - b.box || b.loss - a.loss);
  if (due.length) return due[0];
  if (!force || !all.length) return null;
  return all.sort((a, b) => a.box - b.box || a.due - b.due)[0];
}

// Enregistre le résultat (réussi du premier coup ou non)
export function gradePuzzle(id, success, now = Date.now()) {
  const store = loadPuzzles();
  const p = store[id];
  if (!p) return null;
  p.tries++;
  if (success) { p.ok++; p.box = Math.min(5, p.box + 1); }
  else p.box = 0;
  p.due = now + BOX_INTERVAL[p.box];
  p.last = now;
  savePuzzles(store);
  return p;
}

export function formatDue(ts, now = Date.now()) {
  const d = ts - now;
  if (d <= 0) return 'maintenant';
  if (d < 3600000) return `dans ${Math.ceil(d / 60000)} min`;
  if (d < DAY) return `dans ${Math.ceil(d / 3600000)} h`;
  return `dans ${Math.ceil(d / DAY)} j`;
}
