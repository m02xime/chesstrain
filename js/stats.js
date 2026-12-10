// Statistiques multi-parties à partir des enregistrements de la bibliothèque.
import { CLS } from './review.js';

const norm = s => String(s || '').trim().toLowerCase();
export const parseNames = s => String(s || '').split(',').map(norm).filter(Boolean);

// Joueur le plus fréquent (si aucun pseudo n'est configuré)
export function guessPlayer(records) {
  const count = new Map();
  for (const r of records) for (const k of ['White', 'Black']) {
    const n = r.headers[k];
    if (!n || n === '?') continue;
    count.set(n, (count.get(n) || 0) + 1);
  }
  let best = null;
  for (const [n, c] of count) if (!best || c > best.c) best = { n, c };
  return best && best.c >= 2 ? best.n : null;
}

// Couleur jouée par « moi » dans cette partie (ou null)
export function myColor(rec, names) {
  if (!names.length) return null;
  if (names.includes(norm(rec.headers.White))) return 'w';
  if (names.includes(norm(rec.headers.Black))) return 'b';
  return null;
}

function outcome(result, color) {
  if (result === '1/2-1/2') return 'd';
  if (result === '1-0') return color === 'w' ? 'w' : 'l';
  if (result === '0-1') return color === 'b' ? 'w' : 'l';
  return null;
}

const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

export function computeStats(records, names) {
  const games = [];
  for (const r of records) {
    const color = myColor(r, names);
    if (!color) continue;
    games.push({ r, color, res: outcome(r.headers.Result, color) });
  }
  const st = {
    n: games.length, wins: 0, draws: 0, losses: 0, analyzed: 0,
    acc: { all: [], w: [], b: [] },
    cls: Object.fromEntries(Object.keys(CLS).map(k => [k, 0])),
    phases: { o: newPhase(), m: newPhase(), e: newPhase() },
    openings: new Map(), trend: [], worst: [],
    byColor: { w: { n: 0, wins: 0, draws: 0, losses: 0 }, b: { n: 0, wins: 0, draws: 0, losses: 0 } },
  };
  for (const g of games) {
    const { r, color, res } = g;
    const bc = st.byColor[color];
    bc.n++;
    if (res === 'w') { st.wins++; bc.wins++; } else if (res === 'd') { st.draws++; bc.draws++; } else if (res === 'l') { st.losses++; bc.losses++; }
    const opName = (r.opening && r.opening.name) || r.headers.Opening || 'Ouverture inconnue';
    const ok = opName + '|' + color;
    if (!st.openings.has(ok)) st.openings.set(ok, { name: opName, eco: (r.opening && r.opening.eco) || r.headers.ECO || '', color, n: 0, wins: 0, draws: 0, losses: 0, acc: [] });
    const op = st.openings.get(ok);
    op.n++;
    if (res === 'w') op.wins++; else if (res === 'd') op.draws++; else if (res === 'l') op.losses++;

    if (!r.reviewed || !r.summary || !r.moveData) continue;
    st.analyzed++;
    const a = r.summary[color] && r.summary[color].accuracy;
    if (a != null) {
      st.acc.all.push(a); st.acc[color].push(a); op.acc.push(a);
      st.trend.push({ id: r.id, date: r.headers.Date || '', at: r.addedAt, acc: a, color, res, label: `${r.headers.White} – ${r.headers.Black}` });
    }
    for (const m of r.moveData) {
      if (m.c !== color || !m.t) continue;
      st.cls[m.t] = (st.cls[m.t] || 0) + 1;
      const ph = st.phases[m.ph || 'm'];
      ph.moves++;
      if (m.a != null && m.t !== 'book') ph.acc.push(m.a);
      if (m.t === 'inaccuracy') ph.inacc++;
      if (m.t === 'mistake') ph.mist++;
      if (m.t === 'blunder' || m.t === 'miss') ph.blund++;
      if (['blunder', 'mistake', 'miss'].includes(m.t) && m.l != null) {
        st.worst.push({ id: r.id, ply: m.p, san: m.s, best: m.b, loss: m.l, type: m.t, fen: m.f, game: `${r.headers.White} – ${r.headers.Black}`, date: r.headers.Date || '' });
      }
    }
  }
  st.worst.sort((x, y) => y.loss - x.loss);
  st.worst = st.worst.slice(0, 12);
  st.trend.sort((x, y) => (x.date === y.date ? x.at - y.at : x.date < y.date ? -1 : 1));
  return st;
}
function newPhase() { return { moves: 0, acc: [], inacc: 0, mist: 0, blund: 0 }; }

const pct = (a, n) => (n ? Math.round(100 * a / n) : 0);
const f1 = v => (v == null ? '–' : v.toFixed(1));

// Rendu HTML (helpers d'affichage fournis par l'application)
export function statsHtml(st, { esc, iconSvg }) {
  if (!st.n) return '<div class="stats-empty">Aucune partie de ce joueur dans la bibliothèque.</div>';
  const accAll = mean(st.acc.all), accW = mean(st.acc.w), accB = mean(st.acc.b);
  let h = `<div class="stat-cards">
    <div class="stat-card"><div class="v">${st.n}</div><div class="l">parties</div></div>
    <div class="stat-card"><div class="v"><span class="win">${pct(st.wins, st.n)}%</span> / <span class="draw">${pct(st.draws, st.n)}%</span> / <span class="loss">${pct(st.losses, st.n)}%</span></div><div class="l">victoires / nulles / défaites</div></div>
    <div class="stat-card"><div class="v">${f1(accAll)}</div><div class="l">précision moyenne (${st.analyzed} analysée${st.analyzed > 1 ? 's' : ''})</div></div>
    <div class="stat-card"><div class="v">♔ ${f1(accW)} · ♚ ${f1(accB)}</div><div class="l">précision avec les Blancs · Noirs</div></div>
  </div>`;
  if (!st.analyzed) {
    return h + '<p class="muted">Lancez l\'analyse des parties (bibliothèque → sélection → « Analyser ») pour obtenir la précision, les erreurs par phase et les pires fautes.</p>' + openingsHtml(st, esc);
  }
  // Classifications par partie
  const types = ['brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const maxPer = Math.max(...types.map(t => st.cls[t] / st.analyzed), 0.1);
  h += `<h3 class="sec">Coups par partie (moyenne)</h3><div class="cls-bars">`;
  for (const t of types) {
    const v = st.cls[t] / st.analyzed;
    h += `<div class="cb-row">${iconSvg(t, 18)}<span class="cb-l">${CLS[t].label}</span><span class="cb-bar"><span style="width:${(100 * v / maxPer).toFixed(1)}%;background:${CLS[t].color}"></span></span><span class="cb-v">${v.toFixed(1)}</span></div>`;
  }
  h += `</div>`;
  // Phases
  const PH = { o: 'Ouverture', m: 'Milieu de jeu', e: 'Finale' };
  h += `<h3 class="sec">Par phase de jeu</h3><table class="stat-table"><tr><th>Phase</th><th>Coups</th><th>Précision</th><th>Imprécisions</th><th>Erreurs</th><th>Gaffes / manqués</th></tr>`;
  for (const k of ['o', 'm', 'e']) {
    const p = st.phases[k];
    const per = x => (p.moves ? (100 * x / p.moves).toFixed(1) + ' %' : '–');
    h += `<tr><td>${PH[k]}</td><td>${p.moves}</td><td><b>${f1(mean(p.acc))}</b></td><td>${p.inacc} <span class="muted">(${per(p.inacc)})</span></td><td>${p.mist} <span class="muted">(${per(p.mist)})</span></td><td>${p.blund} <span class="muted">(${per(p.blund)})</span></td></tr>`;
  }
  h += `</table>`;
  // Tendance
  if (st.trend.length >= 2) h += `<h3 class="sec">Évolution de la précision</h3><div class="trend-box">${trendSvg(st.trend, esc)}</div>`;
  // Pires fautes
  if (st.worst.length) {
    h += `<h3 class="sec">Vos plus grosses fautes</h3><div class="worst-list">`;
    for (const w of st.worst) {
      const num = Math.floor((w.ply + 1) / 2) + (w.ply % 2 ? '.' : '…');
      h += `<div class="worst" data-open="${w.id}" data-ply="${w.ply}" ${w.fen ? `data-pfen="${esc(w.fen)}"` : ''} title="Ouvrir la partie à ce coup">${iconSvg(w.type, 20)}
        <span class="w-move"><b>${num} ${esc(w.san)}</b>${w.best ? ` <span class="muted">· meilleur ${esc(w.best)}</span>` : ''}</span>
        <span class="w-game muted">${esc(w.game)}${w.date ? ' · ' + esc(w.date) : ''}</span><span class="w-loss">−${Math.round(w.loss * 100)} %</span></div>`;
    }
    h += `</div>`;
  }
  return h + openingsHtml(st, esc);
}

function openingsHtml(st, esc) {
  const ops = [...st.openings.values()].sort((a, b) => b.n - a.n).slice(0, 20);
  if (!ops.length) return '';
  let h = `<h3 class="sec">Ouvertures</h3><table class="stat-table"><tr><th>Ouverture</th><th></th><th>Parties</th><th>V / N / D</th><th>Score</th><th>Précision</th></tr>`;
  for (const o of ops) {
    const score = o.n ? Math.round(100 * (o.wins + o.draws / 2) / o.n) : 0;
    h += `<tr><td>${o.eco ? `<span class="muted">${esc(o.eco)}</span> ` : ''}${esc(o.name)}</td><td>${o.color === 'w' ? '♔' : '♚'}</td><td>${o.n}</td>
      <td><span class="win">${o.wins}</span> / <span class="draw">${o.draws}</span> / <span class="loss">${o.losses}</span></td>
      <td><span class="score-bar"><span style="width:${score}%"></span></span> ${score} %</td><td>${f1(mean(o.acc))}</td></tr>`;
  }
  return h + `</table>`;
}

function trendSvg(trend, esc) {
  const W = 640, H = 150, P = 24;
  const n = trend.length;
  const X = i => P + (n === 1 ? 0 : (i * (W - 2 * P)) / (n - 1));
  const Y = v => H - P - ((v - 0) / 100) * (H - 2 * P);
  // moyenne glissante sur 5 parties
  const smooth = trend.map((_, i) => mean(trend.slice(Math.max(0, i - 4), i + 1).map(t => t.acc)));
  let d = '', ds = '';
  trend.forEach((t, i) => { d += `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(t.acc).toFixed(1)} `; ds += `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(smooth[i]).toFixed(1)} `; });
  let grid = '';
  for (const v of [50, 70, 90]) grid += `<line x1="${P}" x2="${W - P}" y1="${Y(v)}" y2="${Y(v)}" stroke="#44413c" stroke-dasharray="3 4"/><text x="2" y="${Y(v) + 4}" font-size="10" fill="#8a8680">${v}</text>`;
  const dots = trend.map((t, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(t.acc).toFixed(1)}" r="4" fill="${t.res === 'w' ? '#81b64c' : t.res === 'l' ? '#e0453a' : '#a8a29a'}" data-open="${t.id}" style="cursor:pointer"><title>${esc(t.label)} · ${esc(t.date)} · ${t.acc.toFixed(1)}</title></circle>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}">${grid}<path d="${d}" fill="none" stroke="#6b6760" stroke-width="1.2"/><path d="${ds}" fill="none" stroke="#4f8fe6" stroke-width="2.5"/>${dots}</svg>
    <div class="muted" style="font-size:12px">Points : précision par partie (vert = victoire, rouge = défaite). Courbe bleue : moyenne glissante sur 5 parties.</div>`;
}
