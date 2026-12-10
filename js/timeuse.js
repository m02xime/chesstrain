// Temps de réflexion par coup à partir des commentaires [%clk] et de l'en-tête TimeControl.

export function parseClock(s) {
  if (!s) return null;
  const parts = String(s).split(':').map(Number);
  if (parts.some(x => Number.isNaN(x))) return null;
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}

export function parseTimeControl(tc) {
  if (!tc || tc === '-' || tc === '?') return null;
  const m = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(tc.trim());
  if (!m) return null;
  return { base: +m[1], inc: m[2] ? +m[2] : 0 };
}

export function formatDuration(sec) {
  if (sec == null) return '';
  if (sec < 10) return sec.toFixed(1) + ' s';
  if (sec < 59.5) return Math.round(sec) + ' s';
  const tot = Math.round(sec);
  const m = Math.floor(tot / 60), s = tot % 60;
  return `${m} min ${String(s).padStart(2, '0')}`;
}

// Map id de nœud -> secondes de réflexion (ligne principale)
export function timeSpent(tree) {
  const tc = parseTimeControl(tree.headers.TimeControl);
  const last = { w: tc ? tc.base : null, b: tc ? tc.base : null };
  const out = new Map();
  for (const n of tree.mainline().slice(1)) {
    const c = parseClock(n.clock);
    if (c == null) continue;
    const prev = last[n.color];
    if (prev != null) out.set(n.id, Math.max(0, prev - c + (tc ? tc.inc : 0)));
    last[n.color] = c;
  }
  return out;
}
