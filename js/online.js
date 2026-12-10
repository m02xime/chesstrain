// Récupération des dernières parties d'un joueur sur lichess.org ou chess.com (API publiques, sans compte).

export async function fetchLichess(user, max = 20, signal) {
  const u = user.trim();
  if (!/^[\w-]{2,30}$/.test(u)) throw new Error('Pseudo lichess invalide');
  // Sans en-tête Accept particulier : la réponse est du PGN (pas de requête préalable CORS)
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(u)}?max=${max}&clocks=true&opening=true&evals=false&literate=false`;
  const r = await fetch(url, { signal });
  if (r.status === 404) throw new Error(`Joueur lichess « ${u} » introuvable`);
  if (r.status === 429) throw new Error('lichess limite les requêtes : réessayez dans une minute');
  if (!r.ok) throw new Error('lichess : erreur HTTP ' + r.status);
  const text = await r.text();
  if (!text.trim()) throw new Error(`Aucune partie trouvée pour « ${u} » sur lichess`);
  return text;
}

export async function fetchChessCom(user, max = 20, signal, onProgress = () => {}) {
  const u = user.trim().toLowerCase();
  if (!/^[\w-]{2,30}$/.test(u)) throw new Error('Pseudo chess.com invalide');
  const r = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`, { signal });
  if (r.status === 404) throw new Error(`Joueur chess.com « ${u} » introuvable`);
  if (!r.ok) throw new Error('chess.com : erreur HTTP ' + r.status);
  const { archives = [] } = await r.json();
  const pgns = [];
  for (let i = archives.length - 1; i >= 0 && pgns.length < max; i--) {
    onProgress(archives[i].split('/').slice(-2).join('-'));
    const rr = await fetch(archives[i], { signal });
    if (!rr.ok) continue;
    const { games = [] } = await rr.json();
    for (let j = games.length - 1; j >= 0 && pgns.length < max; j--) {
      const g = games[j];
      if (g.pgn && (!g.rules || g.rules === 'chess')) pgns.push(g.pgn.trim());
    }
  }
  if (!pgns.length) throw new Error(`Aucune partie trouvée pour « ${u} » sur chess.com`);
  return pgns.join('\n\n');
}
