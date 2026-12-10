// Bibliothèque de parties (IndexedDB).
const DB_NAME = 'chesstrain';
const STORE = 'games';
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE)) {
          const s = d.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
          s.createIndex('key', 'key', { unique: false });
          s.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return db().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
const reqP = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

export function listGames() { return tx('readonly', s => reqP(s.getAll())); }
export function getGame(id) { return tx('readonly', s => reqP(s.get(id))); }
export function deleteGame(id) { return tx('readwrite', s => reqP(s.delete(id))); }
export function clearGames() { return tx('readwrite', s => reqP(s.clear())); }
export function findByKey(key) { return tx('readonly', s => reqP(s.index('key').get(key))); }
export async function putGame(rec) {
  rec.updatedAt = Date.now();
  if (!rec.addedAt) rec.addedAt = rec.updatedAt;
  const id = await tx('readwrite', s => reqP(s.put(rec)));
  rec.id = id;
  return id;
}

// Clé d'identification d'une partie (pour éviter les doublons)
export function gameKey(headers, sans) {
  const s = [headers.White, headers.Black, headers.Date, headers.Round, headers.Site, headers.UTCTime || headers.EndTime, sans.join(' ')].join('|');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + '-' + sans.length;
}
