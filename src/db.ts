/** Notes live in this browser's IndexedDB: the recording, its text, nothing else, nowhere else. */
export interface Note {
  id: string;
  created: number; // ms since epoch
  seconds: number;
  text: string | null; // null while it is being written down
  error?: string | null;
  lang?: string; // the spoken language Whisper heard, e.g. 'hi'
  translated?: boolean; // written in English from another language
  audio: Blob | null;
}

let db: Promise<IDBDatabase> | null = null;
const open = () => (db ??= new Promise<IDBDatabase>((ok, fail) => {
  const r = indexedDB.open('jot', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('notes', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
}));
const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
  const store = (await open()).transaction('notes', mode).objectStore('notes');
  return new Promise<T>((ok, fail) => { const r = fn(store); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
};

export const allNotes = async () => (await run<Note[]>('readonly', (s) => s.getAll())).sort((a, b) => b.created - a.created);
export const saveNote = (n: Note) => run('readwrite', (s) => s.put(n));
export const deleteNote = (id: string) => run('readwrite', (s) => s.delete(id));
