// Enveloppe UCI autour de Stockfish (Web Worker).

export const ENGINE_FLAVORS = {
  'full-mt': { url: 'vendor/stockfish/stockfish-19.js', label: 'Stockfish 19 complet (multi-thread, ~95 Mo)', threads: true, big: true },
  'lite-mt': { url: 'vendor/stockfish/stockfish-19-lite.js', label: 'Stockfish 19 lite (multi-thread)', threads: true },
  'lite-single': { url: 'vendor/stockfish/stockfish-19-lite-single.js', label: 'Stockfish 19 lite (1 thread)', threads: false },
};

export function canUseThreads() {
  return typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated === true;
}

export function defaultThreads() {
  const hc = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(8, Math.floor(hc / 2)));
}

// score : { type: 'cp'|'mate', value } du point de vue des Blancs
function parseInfo(line, turn) {
  const p = line.split(' ');
  const info = {};
  for (let i = 1; i < p.length; i++) {
    switch (p[i]) {
      case 'depth': info.depth = +p[++i]; break;
      case 'seldepth': info.seldepth = +p[++i]; break;
      case 'multipv': info.multipv = +p[++i]; break;
      case 'nodes': info.nodes = +p[++i]; break;
      case 'nps': info.nps = +p[++i]; break;
      case 'time': info.time = +p[++i]; break;
      case 'score': {
        const type = p[++i];
        let value = +p[++i];
        if (p[i + 1] === 'lowerbound' || p[i + 1] === 'upperbound') { info.bound = true; i++; }
        if (turn === 'b') value = -value;
        info.score = { type, value };
        if (type === 'mate' && value === 0) info.score.mated = turn;
        break;
      }
      case 'pv': info.pv = p.slice(i + 1); i = p.length; break;
      default: break;
    }
  }
  return info;
}

export class Engine {
  constructor({ flavor = 'lite-single', threads = 1, hash = 32 } = {}) {
    this.flavor = ENGINE_FLAVORS[flavor] ? flavor : 'lite-single';
    this.threads = threads;
    this.hash = hash;
    this.worker = null;
    this.ready = false;
    this.current = null;
    this.pending = null;
    this.stopSent = false;
    this.multipv = 1;
    this.listeners = [];
    this.name = ENGINE_FLAVORS[this.flavor].label;
  }

  init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = new Promise((resolve, reject) => {
      try {
        this.worker = new Worker(ENGINE_FLAVORS[this.flavor].url);
      } catch (e) { reject(e); return; }
      const timeout = setTimeout(() => reject(new Error('Le moteur ne répond pas')), ENGINE_FLAVORS[this.flavor].big ? 120000 : 30000);
      this.worker.onerror = e => { clearTimeout(timeout); reject(new Error(e.message || 'Erreur du moteur')); };
      let stage = 'uci';
      this.worker.onmessage = ev => {
        const text = typeof ev.data === 'string' ? ev.data : String(ev.data);
        for (const line of text.split(/\r?\n/)) handle(line.trim());
      };
      const handle = line => {
        if (!line) return;
        if (stage !== 'run') {
          if (stage === 'uci' && line.startsWith('id name')) this.name = line.slice(8);
          if (stage === 'uci' && line === 'uciok') {
            stage = 'ready';
            if (ENGINE_FLAVORS[this.flavor].threads) this.send(`setoption name Threads value ${this.threads}`);
            this.send(`setoption name Hash value ${this.hash}`);
            this.send('setoption name MultiPV value 1');
            this.send('isready');
          } else if (stage === 'ready' && line === 'readyok') {
            stage = 'run';
            clearTimeout(timeout);
            this.ready = true;
            resolve(this);
            this._pump();
          }
          return;
        }
        this._onLine(line);
      };
      this.send('uci');
    });
    return this._initPromise;
  }

  send(cmd) { this.worker && this.worker.postMessage(cmd); }

  // Option UCI (à appeler quand le moteur ne calcule pas)
  setOption(name, value) { this.send(`setoption name ${name} value ${value}`); }

  // job : { fen, moves:[uci], turn:'w'|'b', depth, movetime, infinite, multipv, onUpdate(result) }
  analyze(job) {
    return new Promise(resolve => {
      job.resolve = resolve;
      if (this.pending) this.pending.resolve(null);
      this.pending = job;
      this._pump();
    });
  }

  stop() {
    if (this.pending) { this.pending.resolve(null); this.pending = null; }
    if (this.current && !this.stopSent) { this.stopSent = true; this.send('stop'); }
  }

  get busy() { return !!(this.current || this.pending); }

  newGame() { if (!this.current) this.send('ucinewgame'); }

  terminate() {
    this.stop();
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.ready = false;
  }

  _pump() {
    if (!this.ready) return;
    if (this.current) {
      if (this.pending && !this.stopSent) { this.stopSent = true; this.send('stop'); }
      return;
    }
    const job = this.pending;
    if (!job) return;
    this.pending = null;
    this.current = job;
    this.stopSent = false;
    job.lines = [];
    job.reached = 0;
    const mpv = job.multipv || 1;
    if (mpv !== this.multipv) { this.send(`setoption name MultiPV value ${mpv}`); this.multipv = mpv; }
    this.send(`position fen ${job.fen}` + (job.moves && job.moves.length ? ' moves ' + job.moves.join(' ') : ''));
    if (job.infinite) this.send('go infinite');
    else if (job.movetime) this.send(`go movetime ${job.movetime}`);
    else this.send(`go depth ${job.depth || 16}`);
  }

  _result(job) {
    return {
      depth: job.reached,
      lines: job.lines.filter(Boolean).map(l => ({ ...l, pv: [...l.pv] })),
      bestmove: job.bestmove,
      nodes: job.nodes, nps: job.nps,
      stopped: job.stopped,
    };
  }

  _onLine(line) {
    const job = this.current;
    if (line.startsWith('bestmove')) {
      this.current = null;
      if (job) {
        job.bestmove = line.split(' ')[1];
        job.stopped = this.stopSent;
        job.resolve(this._result(job));
      }
      this.stopSent = false;
      this._pump();
      return;
    }
    if (!job || this.stopSent || !line.startsWith('info ')) return;
    if (line.includes(' currmove ') || !line.includes(' pv ') || !line.includes(' score ')) return;
    const info = parseInfo(line, job.turn);
    if (info.bound || !info.pv || !info.score) return;
    const idx = (info.multipv || 1) - 1;
    job.lines[idx] = { score: info.score, pv: info.pv, depth: info.depth, multipv: idx + 1 };
    if (idx === 0) job.reached = info.depth;
    job.nodes = info.nodes; job.nps = info.nps;
    if (job.onUpdate) job.onUpdate(this._result(job));
  }
}
