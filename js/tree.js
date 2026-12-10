// Arbre de partie (ligne principale + variantes), import PGN/FEN, export PGN.
import { Chess, DEFAULT_POSITION, validateFen } from '../vendor/chessjs/chess.js';

let nextId = 1;

export class GameNode {
  constructor(parent, fen, move) {
    this.id = nextId++;
    this.parent = parent;
    this.fen = fen;
    this.children = [];       // children[0] = suite principale
    this.ply = parent ? parent.ply + 1 : plyFromFen(fen);
    this.comment = '';
    this.nags = [];
    this.shapes = [];         // flèches dessinées par l'utilisateur
    this.analysis = null;     // { depth, lines:[{score, pv:[uci]}] }
    this.cls = null;          // classification calculée
    this.clock = null;
    if (move) {
      this.san = move.san;
      this.uci = move.from + move.to + (move.promotion || '');
      this.from = move.from;
      this.to = move.to;
      this.color = move.color;            // 'w' | 'b' (camp qui a joué)
      this.piece = move.piece;
      this.captured = move.captured || null;
      this.promotion = move.promotion || null;
      this.flags = move.flags;
    }
  }
  get isRoot() { return !this.parent; }
  get turn() { return this.fen.split(' ')[1]; } // camp au trait dans cette position
  get moveNumber() { return Math.floor((this.ply + 1) / 2); }
  get isMainline() {
    let n = this;
    while (n.parent) { if (n.parent.children[0] !== n) return false; n = n.parent; }
    return true;
  }
  path() {
    const p = [];
    for (let n = this; n; n = n.parent) p.push(n);
    return p.reverse();
  }
  uciPath() { return this.path().slice(1).map(n => n.uci); }
  root() { let n = this; while (n.parent) n = n.parent; return n; }
  mainlineEnd() { let n = this; while (n.children[0]) n = n.children[0]; return n; }
}

export function plyFromFen(fen) {
  const parts = fen.split(' ');
  const full = parseInt(parts[5], 10) || 1;
  return (full - 1) * 2 + (parts[1] === 'b' ? 1 : 0);
}

export class GameTree {
  constructor(fen = DEFAULT_POSITION, headers = {}) {
    this.root = new GameNode(null, fen, null);
    this.headers = headers;
    this.startFen = fen;
  }
  get isStandardStart() { return this.startFen.split(' ').slice(0, 4).join(' ') === DEFAULT_POSITION.split(' ').slice(0, 4).join(' '); }

  // Ajoute un coup depuis `node` (objet {from,to,promotion} ou SAN). Retourne le nœud (existant ou nouveau).
  addMove(node, mv) {
    const chess = new Chess(node.fen);
    let res;
    try { res = chess.move(mv); } catch { return null; }
    if (!res) return null;
    const uci = res.from + res.to + (res.promotion || '');
    const existing = node.children.find(c => c.uci === uci);
    if (existing) return existing;
    const child = new GameNode(node, chess.fen(), res);
    node.children.push(child);
    return child;
  }

  mainline() {
    const out = [this.root];
    let n = this.root;
    while (n.children[0]) { n = n.children[0]; out.push(n); }
    return out;
  }

  findById(id) {
    const stack = [this.root];
    while (stack.length) {
      const n = stack.pop();
      if (n.id === id) return n;
      stack.push(...n.children);
    }
    return null;
  }

  allNodes() {
    const out = [];
    const stack = [this.root];
    while (stack.length) { const n = stack.pop(); out.push(n); stack.push(...n.children); }
    return out;
  }

  promote(node) {
    // Remonte la variante contenant `node` d'un cran vers la ligne principale
    let n = node;
    while (n.parent && n.parent.children[0] === n) n = n.parent;
    if (!n.parent) return false;
    const sib = n.parent.children;
    sib.splice(sib.indexOf(n), 1);
    sib.unshift(n);
    return true;
  }

  remove(node) {
    if (!node.parent) return null;
    const sib = node.parent.children;
    sib.splice(sib.indexOf(node), 1);
    return node.parent;
  }
}

// ---------------------------------------------------------------- Détection
export function looksLikeFen(text) {
  const t = text.trim();
  return /^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+(\s+[wb](\s+(-|[KQkq]+)(\s+(-|[a-h][36])(\s+\d+\s+\d+)?)?)?)?$/.test(t);
}

export function normalizeFen(text) {
  const parts = text.trim().split(/\s+/);
  const def = ['', 'w', '-', '-', '0', '1'];
  for (let i = parts.length; i < 6; i++) parts.push(def[i]);
  return parts.slice(0, 6).join(' ');
}

export function treeFromFen(text) {
  const fen = normalizeFen(text);
  const v = validateFen(fen);
  if (!v.ok) throw new Error('FEN invalide : ' + v.error);
  try { new Chess(fen); } catch (e) { throw new Error('FEN invalide : ' + e.message); }
  return new GameTree(fen, { SetUp: '1', FEN: fen });
}

// ---------------------------------------------------------------- PGN
const NAG_SYMBOLS = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };
export const NAG_TEXT = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!', 7: '□', 10: '=', 13: '∞', 14: '⩲', 15: '⩱', 16: '±', 17: '∓', 18: '+−', 19: '−+', 22: '⨀', 32: '⟳', 36: '→', 40: '↑', 132: '⇆', 146: 'N' };

// Découpe un fichier PGN contenant éventuellement plusieurs parties.
export function splitPgnGames(text) {
  const src = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const games = [];
  let cur = [];
  let inMoves = false;
  for (const line of src.split('\n')) {
    const isHeader = /^\s*\[\s*\w+\s+".*"\s*\]\s*$/.test(line);
    if (isHeader && inMoves) {
      games.push(cur.join('\n'));
      cur = [];
      inMoves = false;
    }
    if (!isHeader && line.trim() && !line.trim().startsWith('%')) inMoves = true;
    cur.push(line);
  }
  if (cur.join('').trim()) games.push(cur.join('\n'));
  return games.filter(g => g.trim());
}

export function parsePgnHeaders(text) {
  const headers = {};
  const re = /^\s*\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/gm;
  let m;
  while ((m = re.exec(text))) headers[m[1]] = m[2].replace(/\\(.)/g, '$1');
  return headers;
}

function tokenize(movetext) {
  const tokens = [];
  let i = 0;
  const s = movetext;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{') {
      const j = s.indexOf('}', i + 1);
      const end = j < 0 ? s.length : j;
      tokens.push({ t: 'comment', v: s.slice(i + 1, end) });
      i = end + 1; continue;
    }
    if (c === ';') {
      const j = s.indexOf('\n', i + 1);
      const end = j < 0 ? s.length : j;
      tokens.push({ t: 'comment', v: s.slice(i + 1, end) });
      i = end + 1; continue;
    }
    if (c === '(') { tokens.push({ t: '(' }); i++; continue; }
    if (c === ')') { tokens.push({ t: ')' }); i++; continue; }
    if (c === '$') {
      const m = /^\$(\d+)/.exec(s.slice(i));
      if (m) { tokens.push({ t: 'nag', v: +m[1] }); i += m[0].length; continue; }
      i++; continue;
    }
    // mot
    const m = /^[^\s{}();]+/.exec(s.slice(i));
    const w = m[0];
    i += w.length;
    if (/^(1-0|0-1|1\/2-1\/2|½-½|\*)$/.test(w)) { tokens.push({ t: 'result', v: w }); continue; }
    if (/^\d+\.+$/.test(w)) continue; // numéro de coup seul
    let word = w.replace(/^\d+\.+/, ''); // "12.e4" ou "12...e5"
    if (!word) continue;
    if (/^[!?]+$/.test(word)) { if (NAG_SYMBOLS[word]) tokens.push({ t: 'nag', v: NAG_SYMBOLS[word] }); continue; }
    const suf = /([!?]+)$/.exec(word);
    if (suf) word = word.slice(0, -suf[1].length);
    tokens.push({ t: 'move', v: word });
    if (suf && NAG_SYMBOLS[suf[1]]) tokens.push({ t: 'nag', v: NAG_SYMBOLS[suf[1]] });
  }
  return tokens;
}

function cleanSan(san) {
  return san
    .replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O')
    .replace(/e\.p\.?$/i, '')
    .replace(/[+#]+$/, '')
    .replace(/^([a-h][18])([QRBNqrbn])$/, '$1=$2')
    .replace(/=([qrbn])$/, (_, p) => '=' + p.toUpperCase());
}

// Extrait les commandes [%clk ...] [%eval ...] d'un commentaire
function parseCommentCommands(text, node) {
  let txt = text;
  txt = txt.replace(/\[%clk\s+([\d:.]+)\]/g, (_, v) => { node.clock = v; return ''; });
  txt = txt.replace(/\[%(eval|emt|csl|cal|timestamp)[^\]]*\]/g, '');
  return txt.replace(/\s+/g, ' ').trim();
}

export function parsePgn(text) {
  const headers = parsePgnHeaders(text);
  const movetext = text.replace(/^\s*\[\s*\w+\s+".*"\s*\]\s*$/gm, '').trim();
  let fen = DEFAULT_POSITION;
  if (headers.FEN) {
    fen = normalizeFen(headers.FEN);
    const v = validateFen(fen);
    if (!v.ok) throw new Error('FEN de l\'en-tête invalide : ' + v.error);
  }
  const tree = new GameTree(fen, headers);
  const tokens = tokenize(movetext);
  let cur = tree.root;       // dernier nœud joué
  const stack = [];
  const errors = [];
  let skipDepth = 0;         // variantes ignorées après une erreur

  for (const tok of tokens) {
    if (skipDepth > 0) {
      if (tok.t === '(') skipDepth++;
      else if (tok.t === ')') { skipDepth--; if (skipDepth === 0) cur = stack.pop(); }
      continue;
    }
    switch (tok.t) {
      case 'move': {
        const san = cleanSan(tok.v);
        if (san === '--' || san === 'Z0') { errors.push('coup nul ignoré'); break; }
        const child = tree.addMove(cur, san);
        if (!child) {
          errors.push(`Coup illégal « ${tok.v} » après ${cur.san ? (cur.moveNumber + (cur.color === 'w' ? '. ' : '... ') + cur.san) : 'la position initiale'}`);
          if (stack.length) { skipDepth = 1; } // ignore la fin de la variante
          else return { tree, errors, truncated: true };
          break;
        }
        cur = child;
        break;
      }
      case 'comment': {
        const c = parseCommentCommands(tok.v, cur);
        if (c) cur.comment = cur.comment ? cur.comment + ' ' + c : c;
        break;
      }
      case 'nag':
        if (cur !== tree.root && !cur.nags.includes(tok.v)) cur.nags.push(tok.v);
        break;
      case '(':
        stack.push(cur);
        cur = cur.parent || cur; // la variante remplace le dernier coup joué
        break;
      case ')':
        if (stack.length) cur = stack.pop();
        break;
      case 'result':
        if (!headers.Result) headers.Result = tok.v;
        break;
    }
  }
  return { tree, errors, truncated: false };
}

// ---------------------------------------------------------------- Export
function escapeComment(c) { return c.replace(/[{}]/g, ''); }

export function exportPgn(tree, { withVariations = true, withComments = true, withClassification = true, clsNag = null, extraComment = null } = {}) {
  const h = { ...tree.headers };
  const roster = ['Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result'];
  const defaults = { Event: '?', Site: '?', Date: '????.??.??', Round: '?', White: '?', Black: '?', Result: '*' };
  let out = '';
  for (const k of roster) out += `[${k} "${(h[k] ?? defaults[k]).replace(/"/g, '\\"')}"]\n`;
  if (!tree.isStandardStart) { h.SetUp = '1'; h.FEN = tree.startFen; }
  for (const [k, v] of Object.entries(h)) if (!roster.includes(k) && v != null && v !== '') out += `[${k} "${String(v).replace(/"/g, '\\"')}"]\n`;
  out += '\n';

  const parts = [];
  function nagsOf(n) {
    const nags = [...n.nags];
    if (withClassification && clsNag && n.cls) {
      const nag = clsNag(n.cls.type);
      if (nag && !nags.some(x => x >= 1 && x <= 6)) nags.unshift(nag);
    }
    return nags.map(x => '$' + x).join(' ');
  }
  function moveText(n, forceNumber) {
    let s = '';
    if (n.color === 'w') s += n.moveNumber + '. ';
    else if (forceNumber) s += n.moveNumber + '... ';
    s += n.san;
    const nags = nagsOf(n);
    if (nags) s += ' ' + nags;
    const cm = [n.clock ? `[%clk ${n.clock}]` : '', extraComment ? extraComment(n) : '', withComments ? n.comment : ''].filter(Boolean).join(' ');
    if (cm) s += ' {' + escapeComment(cm) + '}';
    return s;
  }
  // Écrit la suite à partir de `node` (le coup `node` lui-même inclus)
  function writeLine(node, forceNumber) {
    let n = node;
    let force = forceNumber;
    while (n) {
      parts.push(moveText(n, force));
      force = !!((withComments && n.comment) || n.clock || (extraComment && extraComment(n)));
      const parent = n.parent;
      if (withVariations && parent.children.length > 1 && parent.children[0] === n) {
        for (const alt of parent.children.slice(1)) {
          parts.push('(');
          writeLine(alt, true);
          parts.push(')');
        }
        force = true;
      }
      n = n.children[0];
    }
  }
  if (withComments && tree.root.comment) parts.push('{' + escapeComment(tree.root.comment) + '}');
  if (tree.root.children[0]) {
    const first = tree.root.children[0];
    writeLine(first, true);
  }
  parts.push(h.Result || '*');
  // Mise en forme : parenthèses collées
  let txt = parts.join(' ').replace(/\( /g, '(').replace(/ \)/g, ')');
  // Retour à la ligne ~80 colonnes
  const words = txt.split(' ');
  let line = '';
  const lines = [];
  for (const w of words) {
    if ((line + ' ' + w).length > 80 && line) { lines.push(line); line = w; }
    else line = line ? line + ' ' + w : w;
  }
  if (line) lines.push(line);
  return out + lines.join('\n') + '\n';
}

export { Chess, DEFAULT_POSITION };
