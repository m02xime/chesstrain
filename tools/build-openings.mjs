// Construit data/openings.json à partir des fichiers TSV de https://github.com/lichess-org/chess-openings (CC0).
// Usage : node tools/build-openings.mjs <dossier contenant a.tsv … e.tsv>
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Chess } from '../vendor/chessjs/chess.js';

const dir = process.argv[2];
if (!dir) { console.error('Usage : node tools/build-openings.mjs <dossier tsv>'); process.exit(1); }
const named = {};   // epd -> "ECO|Nom"
const book = new Set();
let lines = 0, bad = 0;
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const txt = fs.readFileSync(path.join(dir, f + '.tsv'), 'utf8');
  for (const row of txt.split(/\r?\n/).slice(1)) {
    if (!row.trim()) continue;
    const [eco, name, pgn] = row.split('\t');
    const chess = new Chess();
    const sans = pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/);
    let ok = true;
    for (const san of sans) {
      try { chess.move(san); } catch { ok = false; break; }
      book.add(chess.fen().split(' ').slice(0, 4).join(' '));
    }
    if (!ok) { bad++; continue; }
    lines++;
    const epd = chess.fen().split(' ').slice(0, 4).join(' ');
    // en cas de doublon, garder le nom le plus court (le plus général)
    if (!named[epd] || named[epd].length > eco.length + 1 + name.length) named[epd] = eco + '|' + name;
  }
}
const b = [...book].filter(k => !named[k]);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'openings.json');
fs.writeFileSync(out, JSON.stringify({ source: 'lichess-org/chess-openings (CC0)', n: named, b }));
console.log(`${lines} lignes, ${bad} invalides, ${Object.keys(named).length} positions nommées, ${b.length} positions de passage -> ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} Ko)`);
