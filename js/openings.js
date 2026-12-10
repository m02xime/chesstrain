// Livre d'ouvertures : base lichess (≈ 3 900 ouvertures, data/openings.json, CC0) + noms traduits en français.
// Détection par position (gère les transpositions). Avant le chargement du fichier, un petit livre intégré sert de secours.
import { Chess } from '../vendor/chessjs/chess.js';

// Petit livre intégré (noms français soignés, prioritaires sur la traduction automatique)
const LINES = [
  ['Ouverture du pion roi', 'e4'], ['Ouverture du pion dame', 'd4'], ['Ouverture anglaise', 'c4'],
  ['Ouverture Réti', 'Nf3'], ['Ouverture Bird', 'f4'],
  ['Partie ouverte', 'e4 e5'], ['Ouverture du cavalier roi', 'e4 e5 Nf3'],
  ['Partie espagnole', 'e4 e5 Nf3 Nc6 Bb5'], ['Partie espagnole, défense Morphy', 'e4 e5 Nf3 Nc6 Bb5 a6'],
  ['Partie espagnole, défense berlinoise', 'e4 e5 Nf3 Nc6 Bb5 Nf6'],
  ['Partie italienne', 'e4 e5 Nf3 Nc6 Bc4'], ['Giuoco Piano', 'e4 e5 Nf3 Nc6 Bc4 Bc5'],
  ['Défense des deux cavaliers', 'e4 e5 Nf3 Nc6 Bc4 Nf6'], ['Gambit Evans', 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4'],
  ['Partie écossaise', 'e4 e5 Nf3 Nc6 d4'], ['Partie des quatre cavaliers', 'e4 e5 Nf3 Nc6 Nc3 Nf6'],
  ['Défense russe (Petrov)', 'e4 e5 Nf3 Nf6'], ['Défense Philidor', 'e4 e5 Nf3 d6'],
  ['Gambit du roi', 'e4 e5 f4'], ['Gambit du roi accepté', 'e4 e5 f4 exf4'], ['Partie viennoise', 'e4 e5 Nc3'],
  ['Défense sicilienne', 'e4 c5'], ['Sicilienne Najdorf', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'],
  ['Sicilienne Dragon', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'],
  ['Défense française', 'e4 e6'], ['Défense Caro-Kann', 'e4 c6'], ['Défense scandinave', 'e4 d5'],
  ['Défense Alekhine', 'e4 Nf6'], ['Défense Pirc', 'e4 d6 d4 Nf6 Nc3 g6'], ['Défense moderne', 'e4 g6'],
  ['Gambit dame', 'd4 d5 c4'], ['Gambit dame accepté', 'd4 d5 c4 dxc4'], ['Gambit dame refusé', 'd4 d5 c4 e6'],
  ['Défense slave', 'd4 d5 c4 c6'], ['Système de Londres', 'd4 d5 Bf4'], ['Système de Londres', 'd4 Nf6 Bf4'],
  ['Défense est-indienne', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6'], ['Défense Grünfeld', 'd4 Nf6 c4 g6 Nc3 d5'],
  ['Défense nimzo-indienne', 'd4 Nf6 c4 e6 Nc3 Bb4'], ['Défense ouest-indienne', 'd4 Nf6 c4 e6 Nf3 b6'],
  ['Ouverture catalane', 'd4 Nf6 c4 e6 g3'], ['Défense hollandaise', 'd4 f5'],
];

let BOOK = null;          // Map epd -> { eco, name, en } | null (position de passage)
let loaded = false;
let loadPromise = null;

export function positionKey(fen) {
  return fen.split(' ').slice(0, 4).join(' ');
}

function buildFallback() {
  BOOK = new Map();
  for (const [name, line] of LINES) {
    const chess = new Chess();
    const sans = line.split(' ');
    sans.forEach((san, i) => {
      chess.move(san);
      const key = positionKey(chess.fen());
      if (i === sans.length - 1) BOOK.set(key, { eco: '', name, en: '' });
      else if (!BOOK.has(key)) BOOK.set(key, null);
    });
  }
}

// Charge la base complète ; renvoie true si chargée
export function loadOpenings(url = 'data/openings.json') {
  if (loadPromise) return loadPromise;
  loadPromise = fetch(url)
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(data => {
      const curated = new Map();
      if (!BOOK) buildFallback();
      for (const [k, v] of BOOK) if (v) curated.set(k, v.name);
      const map = new Map();
      for (const k of data.b) map.set(k, null);
      for (const [k, v] of Object.entries(data.n)) {
        const [eco, en] = v.split('|');
        map.set(k, { eco, en, name: curated.get(k) || frenchName(en) });
      }
      BOOK = map;
      loaded = true;
      return true;
    })
    .catch(err => { console.warn('Livre d\'ouvertures complet indisponible', err); return false; });
  return loadPromise;
}
export const openingsLoaded = () => loaded;
export const bookSize = () => (BOOK ? BOOK.size : 0);

export function isBookPosition(fen) {
  if (!BOOK) buildFallback();
  return BOOK.has(positionKey(fen));
}

// Ouverture la plus précise rencontrée le long d'un chemin de nœuds : { eco, name, en } | null
export function openingInfo(path) {
  if (!BOOK) buildFallback();
  let info = null;
  for (const n of path) {
    const v = BOOK.get(positionKey(n.fen));
    if (v) info = v;
  }
  return info;
}
export function openingName(path) {
  const i = openingInfo(path);
  return i ? i.name : null;
}

// ------------------------------------------------------------------ Traduction des noms
const FAMILY = {
  'Sicilian Defense': 'Défense sicilienne', 'Ruy Lopez': 'Partie espagnole', 'French Defense': 'Défense française',
  "Queen's Gambit Declined": 'Gambit dame refusé', "Queen's Gambit Accepted": 'Gambit dame accepté',
  "Queen's Gambit": 'Gambit dame', 'Italian Game': 'Partie italienne', 'English Opening': 'Ouverture anglaise',
  "King's Gambit Accepted": 'Gambit du roi accepté', "King's Gambit Declined": 'Gambit du roi refusé',
  "King's Gambit": 'Gambit du roi', "King's Indian Defense": 'Défense est-indienne',
  "King's Indian Attack": 'Attaque est-indienne', 'Caro-Kann Defense': 'Défense Caro-Kann',
  'Nimzo-Indian Defense': 'Défense nimzo-indienne', "Queen's Pawn Game": 'Partie du pion dame',
  'Semi-Slav Defense': 'Défense semi-slave', 'Semi-Slav Defense Accepted': 'Défense semi-slave acceptée',
  'Dutch Defense': 'Défense hollandaise', 'Benoni Defense': 'Défense Benoni', 'Grünfeld Defense': 'Défense Grünfeld',
  'Neo-Grünfeld Defense': 'Défense néo-Grünfeld', "Queen's Indian Defense": 'Défense ouest-indienne',
  "Queen's Indian Accelerated": 'Défense ouest-indienne accélérée', 'Pseudo Queen\'s Indian Defense': 'Pseudo-défense ouest-indienne',
  'Alekhine Defense': 'Défense Alekhine', 'Scotch Game': 'Partie écossaise', 'Indian Defense': 'Défense indienne',
  'Slav Defense': 'Défense slave', "Petrov's Defense": 'Défense russe (Petrov)', 'Russian Game': 'Défense russe (Petrov)',
  'Four Knights Game': 'Partie des quatre cavaliers', 'Three Knights Opening': 'Partie des trois cavaliers',
  'Zukertort Opening': 'Ouverture Zukertort', 'Scandinavian Defense': 'Défense scandinave',
  'Philidor Defense': 'Défense Philidor', 'Réti Opening': 'Ouverture Réti', 'Nimzowitsch Defense': 'Défense Nimzowitsch',
  'Vienna Game': 'Partie viennoise', 'Vienna Gambit': 'Gambit viennois', "Bishop's Opening": 'Ouverture du fou',
  'Modern Defense': 'Défense moderne', "King's Pawn Game": 'Partie du pion roi', "King's Pawn Opening": 'Ouverture du pion roi',
  "King's Knight Opening": 'Ouverture du cavalier roi', 'Van Geet Opening': 'Ouverture Van Geet',
  'Pterodactyl Defense': 'Défense ptérodactyle', 'Catalan Opening': 'Ouverture catalane', 'Pirc Defense': 'Défense Pirc',
  'Bird Opening': 'Ouverture Bird', 'Tarrasch Defense': 'Défense Tarrasch', 'Polish Opening': 'Ouverture polonaise',
  'Polish Defense': 'Défense polonaise', 'Blackmar-Diemer Gambit': 'Gambit Blackmar-Diemer',
  'Blackmar-Diemer Gambit Accepted': 'Gambit Blackmar-Diemer accepté', 'Blackmar-Diemer Gambit Declined': 'Gambit Blackmar-Diemer refusé',
  'Bogo-Indian Defense': 'Défense bogo-indienne', 'Hungarian Opening': 'Ouverture hongroise', 'Grob Opening': 'Ouverture Grob',
  'Nimzo-Larsen Attack': 'Attaque Nimzo-Larsen', 'Center Game': 'Partie du centre', 'Center Game Accepted': 'Partie du centre acceptée',
  'Latvian Gambit': 'Gambit letton', 'Latvian Gambit Accepted': 'Gambit letton accepté', 'Ponziani Opening': 'Ouverture Ponziani',
  'Old Indian Defense': 'Défense vieille-indienne', 'Rat Defense': 'Défense du rat', 'Trompowsky Attack': 'Attaque Trompowsky',
  'Benko Gambit': 'Gambit Benko', 'Benko Gambit Accepted': 'Gambit Benko accepté', 'Benko Gambit Declined': 'Gambit Benko refusé',
  'Englund Gambit': 'Gambit Englund', 'Englund Gambit Declined': 'Gambit Englund refusé', 'Richter-Veresov Attack': 'Attaque Richter-Veresov',
  'Owen Defense': 'Défense Owen', 'Ware Opening': 'Ouverture Ware', 'English Defense': 'Défense anglaise', 'Torre Attack': 'Attaque Torre',
  'Rubinstein Opening': 'Ouverture Rubinstein', 'Lion Defense': 'Défense du lion', 'Danish Gambit': 'Gambit danois',
  'Danish Gambit Accepted': 'Gambit danois accepté', 'Danish Gambit Declined': 'Gambit danois refusé', 'Barnes Opening': 'Ouverture Barnes',
  "Van't Kruijs Opening": "Ouverture Van 't Kruijs", 'Borg Defense': 'Défense Borg', 'St. George Defense': 'Défense St-George',
  'Mikenas Defense': 'Défense Mikenas', 'Mieses Opening': 'Ouverture Mieses', 'London System': 'Système de Londres',
  'Elephant Gambit': "Gambit de l'éléphant", 'Rapport-Jobava System': 'Système Rapport-Jobava', 'Colle System': 'Système Colle',
  'Blumenfeld Countergambit': 'Contre-gambit Blumenfeld', 'Amar Opening': 'Ouverture Amar', 'Kangaroo Defense': 'Défense kangourou',
  'Hippopotamus Defense': 'Défense hippopotame', 'Horwitz Defense': 'Défense Horwitz', 'English Orangutan': 'Orang-outan anglais',
  'Saragossa Opening': 'Ouverture Saragosse', 'Bongcloud Attack': 'Attaque Bongcloud', 'Amsterdam Attack': 'Attaque d\'Amsterdam',
  'Damiano Defense': 'Défense Damiano', 'Kádas Opening': 'Ouverture Kádas', 'Sodium Attack': 'Attaque sodium',
  'Mexican Defense': 'Défense mexicaine', 'Marienbad System': 'Système de Marienbad', 'Australian Defense': 'Défense australienne',
  'Czech Defense': 'Défense tchèque', 'Portuguese Opening': 'Ouverture portugaise', 'Dresden Opening': 'Ouverture de Dresde',
  'Valencia Opening': 'Ouverture de Valence', 'Basque Opening': 'Ouverture basque', 'Irish Gambit': 'Gambit irlandais',
};
const WORD = {
  Classical: 'classique', Modern: 'moderne', Exchange: "d'échange", Advance: "d'avance", Closed: 'fermée', Open: 'ouverte',
  Normal: 'normale', Main: 'principale', Symmetrical: 'symétrique', Accelerated: 'accélérée', Old: 'ancienne', Quiet: 'calme',
  Orthodox: 'orthodoxe', Positional: 'positionnelle', Retreat: 'de retraite', English: 'anglaise', French: 'française',
  Russian: 'russe', Spanish: 'espagnole', Hungarian: 'hongroise', Scandinavian: 'scandinave', Czech: 'tchèque',
  Swiss: 'suisse', Polish: 'polonaise', Italian: 'italienne', Dutch: 'hollandaise', Indian: 'indienne', Yugoslav: 'yougoslave',
  Fianchetto: 'fianchetto', 'Two Knights': 'des deux cavaliers', 'Three Knights': 'des trois cavaliers',
  'Four Knights': 'des quatre cavaliers', 'Four Pawns': 'des quatre pions', 'Wing': "de l'aile", 'Central': 'centrale',
  Scotch: 'écossaise', 'Neo-Modern': 'néo-moderne', Castling: 'du roque', Rapid: 'rapide', Double: 'double',
  'Delayed': 'retardée', 'Reversed': 'inversée', 'Short': 'courte', 'Long': 'longue', 'Lesser': 'mineure',
};
const ADJ_FIXED = {
  'Main Line': 'ligne principale', Closed: 'fermée', Open: 'ouverte', Accepted: 'accepté', Declined: 'refusé',
  'Exchange Variation': "variante d'échange", 'Advance Variation': "variante d'avance",
  'Accelerated Dragon': 'Dragon accéléré', 'Maróczy Bind': 'étau de Maróczy', 'Giuoco Pianissimo': 'Giuoco Pianissimo',
  'Giuoco Piano': 'Giuoco Piano', 'Fried Liver Attack': 'attaque Fegatello',
};
const NOUN = [
  [/^(.*) Variation$/, 'variante'], [/^(.*) Attack$/, 'attaque'], [/^(.*) Countergambit$/, 'contre-gambit'],
  [/^(.*) Gambit Accepted$/, 'gambit accepté'], [/^(.*) Gambit Deferred$/, 'gambit différé'], [/^(.*) Gambit Declined$/, 'gambit refusé'], [/^(.*) Gambit$/, 'gambit'],
  [/^(.*) Defense$/, 'défense'], [/^(.*) System$/, 'système'], [/^(.*) Line$/, 'ligne'], [/^(.*) Trap$/, 'piège'],
  [/^(.*) Formation$/, 'formation'], [/^(.*) Opening$/, 'ouverture'], [/^(.*) Game$/, 'partie'], [/^(.*) Setup$/, 'système'],
];
const MASC = new Set(['gambit', 'système', 'contre-gambit', 'piège']);
function adj(word, noun) {
  let w = WORD[word];
  if (!w) return null;
  if (MASC.has(noun)) w = w.replace(/ée$/, 'é').replace(/ouverte$/, 'ouvert').replace(/(nne|lle)$/, m => m.slice(0, -2))
    .replace(/aise$/, 'ais').replace(/oise$/, 'ois').replace(/agnole$/, 'agnol').replace(/ienne$/, 'ien').replace(/ale$/, 'al');
  return w;
}
function segment(s) {
  s = s.trim();
  if (ADJ_FIXED[s]) return ADJ_FIXED[s];
  for (const [re, noun] of NOUN) {
    const m = re.exec(s);
    if (m) {
      const a = adj(m[1], noun);
      return a ? `${noun} ${a}` : `${noun} ${m[1]}`;
    }
  }
  if (s.startsWith('with ')) return 'avec ' + s.slice(5);
  return s;
}
export function frenchName(en) {
  if (!en) return en;
  const [fam, rest] = en.split(/:\s*/, 2);
  const famParts = fam.split(/,\s*/);
  let family = FAMILY[famParts[0]];
  if (!family) {
    family = segment(famParts[0]);
    family = family.charAt(0).toUpperCase() + family.slice(1);
  }
  const extras = famParts.slice(1).map(segment);
  const vars = rest ? rest.split(/,\s*/).map(segment) : [];
  const all = [...extras, ...vars];
  return all.length ? `${family} : ${all.join(', ')}` : family;
}

export const BOOK_LINES = LINES;
