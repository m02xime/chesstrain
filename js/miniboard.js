// Petit échiquier statique (aperçus au survol, bibliothèque).
const ROLE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export function miniBoardHtml(fen, { size = 200, orientation = 'white', lastMove = null } = {}) {
  const rows = fen.split(' ')[0].split('/');
  const pos = (file, rank) => (orientation === 'white' ? [file, 7 - rank] : [7 - file, rank]);
  let pieces = '';
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const [x, y] = pos(f, 7 - r);
      pieces += `<piece class="${ROLE[ch.toLowerCase()]} ${ch === ch.toUpperCase() ? 'white' : 'black'}" style="left:${x * 12.5}%;top:${y * 12.5}%"></piece>`;
      f++;
    }
  });
  let squares = '';
  if (lastMove) {
    for (const sq of lastMove) {
      const [x, y] = pos(sq.charCodeAt(0) - 97, +sq[1] - 1);
      squares += `<square class="last-move" style="left:${x * 12.5}%;top:${y * 12.5}%"></square>`;
    }
  }
  return `<div class="cg-wrap mini-board" style="width:${size}px;height:${size}px"><cg-container><cg-board>${squares}</cg-board></cg-container>${pieces}</div>`;
}
