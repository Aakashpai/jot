import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { allNotes, deleteNote, saveNote, type Note } from './db.ts';
import { startRecording, toSpeech } from './audio.ts';
import { countUploads } from './net.ts';
import type { FromWorker, ToWorker } from './worker.ts';

// Uploads from this page; the worker reports its own. Both start at 0 and, by design, stay there.
let sentHere = 0;
const sentListeners = new Set<() => void>();
countUploads((b) => { sentHere += b; sentListeners.forEach((f) => f()); });

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (m: ToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
const READY_KEY = 'jot-model-saved'; // set once the model has been downloaded on this device
const remember = (k: string, v: string | null) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } };
const recall = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

const langName = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code; } catch { return code; } };
const fmtBytes = (n: number) => (n < 1000 ? `${n} byte${n === 1 ? '' : 's'}` : n < 1e6 ? `${(n / 1e3).toFixed(1)} KB` : `${(n / 1e6).toFixed(0)} MB`);
const tap = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'; // a laptop has no tapping
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fmtWhen = (ms: number) => {
  const d = new Date(ms);
  const day = d.toDateString() === new Date().toDateString() ? 'Today' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  return `${day}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

const PATHS: Record<string, ReactNode> = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" />,
  upload: <path d="M12 16V4m0 0-5 5m5-5 5 5M5 20h14" />,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h9" /></>,
  share: <path d="M12 15V3m0 0L8 7m4-4 4 4M6 11H5v9h14v-9h-1" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  play: <path d="m8 5 11 7-11 7z" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
};
const Icon = ({ name }: { name: keyof typeof PATHS }) => <svg viewBox="0 0 24 24" aria-hidden className="icon">{PATHS[name]}</svg>;

function NoteAudio({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { const u = URL.createObjectURL(blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [blob]);
  return url ? <audio controls autoPlay src={url} className="player" /> : null;
}

export function App() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [model, setModel] = useState<'none' | 'loading' | 'ready'>(recall(READY_KEY) ? 'loading' : 'none');
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [device, setDevice] = useState<'webgpu' | 'wasm' | null>(null);
  const [sent, setSent] = useState(0);
  const [english, setEnglish] = useState(recall('jot-english') !== '0');
  const [rec, setRec] = useState<{ stop: () => Promise<Blob>; started: number } | null>(null);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const sentWorker = useRef(0);

  const refresh = async () => setNotes(await allNotes());
  const update = async (id: string, patch: Partial<Note>) => {
    const n = (await allNotes()).find((x) => x.id === id);
    if (n) { await saveNote({ ...n, ...patch }); await refresh(); }
  };
  const transcribe = async (n: Note) => {
    if (!n.audio) return;
    const { pcm } = await toSpeech(n.audio);
    send({ type: 'transcribe', id: n.id, pcm, english }, [pcm.buffer]);
  };

  useEffect(() => {
    const onSent = () => setSent(sentHere + sentWorker.current);
    sentListeners.add(onSent);
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === 'device') setDevice(m.device);
      else if (m.type === 'progress') setProgress({ loaded: m.loaded, total: m.total });
      else if (m.type === 'ready') { remember(READY_KEY, '1'); setModel('ready'); setProgress(null); }
      else if (m.type === 'text') void update(m.id, { text: m.text || '(Nothing heard)', lang: m.lang, translated: m.translated, error: null });
      else if (m.type === 'sent') { sentWorker.current += m.bytes; onSent(); }
      else if (m.type === 'error') {
        if (m.id) void update(m.id, { error: m.message });
        else { setModel('none'); remember(READY_KEY, null); setErr(`The speech model could not load: ${m.message}`); }
      }
    };
    void refresh();
    if (recall(READY_KEY)) send({ type: 'load' }); // saved on this device: loads from the cache, offline too
    return () => { sentListeners.delete(onSent); };
  }, []);

  // Notes left half-done (the app was closed mid-way) get written down once the model is up.
  useEffect(() => {
    if (model !== 'ready') return;
    void allNotes().then((ns) => ns.filter((n) => n.text == null && !n.error).forEach((n) => void transcribe(n)));
  }, [model]);

  useEffect(() => {
    if (!rec) return;
    const t = window.setInterval(() => setElapsed((Date.now() - rec.started) / 1000), 250);
    return () => window.clearInterval(t);
  }, [rec]);

  const getModel = () => { setErr(null); setModel('loading'); send({ type: 'load' }); };
  const addNote = async (audio: Blob) => {
    try {
      const { seconds } = await toSpeech(audio);
      const note: Note = { id: crypto.randomUUID(), created: Date.now(), seconds, text: null, audio };
      await saveNote(note);
      void navigator.storage?.persist?.(); // ask the browser not to clear notes when space runs low
      await refresh();
      await transcribe(note);
    } catch {
      setErr('That recording could not be read. Try again, or use another file type (m4a, mp3, wav).');
    }
  };
  const toggleRecord = async () => {
    setErr(null);
    if (rec) {
      const blob = await rec.stop();
      setRec(null);
      setLevel(0);
      await addNote(blob);
      return;
    }
    try {
      const stop = await startRecording(setLevel);
      setElapsed(0);
      setRec({ stop, started: Date.now() });
    } catch (e) {
      const blocked = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      setErr(blocked
        ? 'The microphone is blocked for this site. Allow it from the address bar, then record again. Or use Audio file.'
        : 'Could not start a microphone on this device. You can still use Audio file.');
    }
  };
  const retry = async (n: Note) => { await update(n.id, { error: null, text: null }); await transcribe(n); };
  const shown = notes.filter((n) => !query.trim() || (n.text ?? '').toLowerCase().includes(query.trim().toLowerCase()));
  const iPhone = /iPhone|iPad/.test(navigator.userAgent) && !(matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone);

  return (
    <div className="app">
      <header className="top">
        <span className="brand"><span className="mark"><Icon name="mic" /></span>Jot</span>
        <span className={`sent${sent ? ' bad' : ''}`} title="Every byte this page uploads, counted live" data-testid="sent"><Icon name="lock" />{fmtBytes(sent)} sent</span>
      </header>

      {model !== 'ready' && (
        <section className="card intro">
          <h1>Voice notes that never leave this device</h1>
          <p className="muted">Speak, and Jot writes it down right here on this device: Hindi, English or a mix. No account, no server, no uploads.</p>
          {model === 'none' ? (
            <>
              <button className="primary" onClick={getModel} data-testid="get-model">Get the speech model (about 300 MB, once)</button>
              <p className="muted small hint">Best on Wi-Fi. It stays on this device, so Jot works offline after this.</p>
            </>
          ) : (
            <div className="stack">
              <div className="bar"><i style={{ width: `${progress && progress.total ? (progress.loaded / progress.total) * 100 : 3}%` }} /></div>
              <span className="muted small">{progress && progress.total ? `Downloading ${fmtBytes(progress.loaded)} of ${fmtBytes(progress.total)}. Next time it opens straight from this device, even offline.` : 'Getting ready…'}</span>
            </div>
          )}
        </section>
      )}

      <section className={`recorder${model !== 'ready' ? ' off' : ''}`}>
        <button className={`rec${rec ? ' on' : ''}`} style={{ '--level': level } as CSSProperties} disabled={model !== 'ready'} onClick={() => void toggleRecord()} aria-label={rec ? 'Stop and write it down' : 'Record a note'} data-testid="record">
          <Icon name={rec ? 'stop' : 'mic'} />
        </button>
        <span className="rec-label">{rec ? fmtTime(elapsed) : model === 'ready' ? `${tap} to record` : 'Ready once the model is saved'}</span>
        <div className="row">
          <button disabled={model !== 'ready' || !!rec} onClick={() => fileRef.current?.click()} data-testid="upload"><Icon name="upload" />Audio file</button>
          <input ref={fileRef} type="file" accept="audio/*,video/*,.opus,.ogg,.m4a" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addNote(f); }} data-testid="file" />
          <div className="seg" role="radiogroup" aria-label="Write notes in">
            <button role="radio" aria-checked={english} className={english ? 'on' : ''} onClick={() => { setEnglish(true); remember('jot-english', '1'); }}>English</button>
            <button role="radio" aria-checked={!english} className={english ? '' : 'on'} onClick={() => { setEnglish(false); remember('jot-english', '0'); }}>As spoken</button>
          </div>
        </div>
        {err && <p className="error" role="alert">{err}</p>}
      </section>

      {notes.length > 0 && <input className="search" type="search" placeholder={`Search ${notes.length} note${notes.length === 1 ? '' : 's'}`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search notes" />}
      <ul className="notes" data-testid="notes">
        {shown.map((n) => (
          <li key={n.id} className="card note" data-testid="note">
            <div className="note-head"><span className="muted small">{fmtWhen(n.created)} · {fmtTime(n.seconds)}{n.lang && n.lang !== 'en' ? ` · ${langName(n.lang)}${n.translated ? ' → English' : ''}` : ''}</span></div>
            {n.error ? (
              <p className="error">Could not write this one down. <button className="link" onClick={() => void retry(n)}>Try again</button></p>
            ) : n.text == null ? (
              <p className="muted pending"><span className="dot" /> Writing it down…{device === 'wasm' ? ' Without WebGPU this can take a minute.' : ''}</p>
            ) : (
              <p className="text">{n.text}</p>
            )}
            {playing === n.id && n.audio && <NoteAudio blob={n.audio} />}
            <div className="row actions">
              {n.audio && <button className="ghost" onClick={() => setPlaying(playing === n.id ? null : n.id)}><Icon name="play" />{playing === n.id ? 'Hide' : 'Play'}</button>}
              {n.text && <button className="ghost" onClick={() => void navigator.clipboard?.writeText(n.text!).then(() => { setCopied(n.id); window.setTimeout(() => setCopied((c) => (c === n.id ? null : c)), 1500); })}><Icon name="copy" />{copied === n.id ? 'Copied' : 'Copy'}</button>}
              {n.text && 'share' in navigator && <button className="ghost" onClick={() => void navigator.share({ text: n.text! }).catch(() => undefined)}><Icon name="share" />Share</button>}
              <button className="ghost danger" onClick={() => { if (window.confirm('Delete this note? It is only stored on this device.')) void deleteNote(n.id).then(refresh); }} aria-label="Delete note"><Icon name="trash" /></button>
            </div>
          </li>
        ))}
      </ul>
      {model === 'ready' && notes.length === 0 && <p className="muted center">No notes yet. Record one, or pick an audio file.</p>}
      {notes.length > 0 && shown.length === 0 && <p className="muted center">No note mentions “{query}”.</p>}

      <footer className="foot small muted">
        <p><strong>{fmtBytes(sent)} of your data sent.</strong> Jot counts every upload this page makes and shows it at the top. The only network use is downloading the speech model; your recordings and notes stay in this browser.</p>
        {device && <p>Running on this device’s {device === 'webgpu' ? 'graphics chip (WebGPU)' : 'processor (no WebGPU in this browser, so slower)'}. Try airplane mode: it still works.</p>}
        {iPhone && <p>On iPhone, add Jot to the Home Screen (Share → Add to Home Screen) so your notes and the model stay saved.</p>}
        <p>Whisper small, running in your browser. Built by <a href="https://aakashpai.com">Aakash Pai</a>.</p>
      </footer>
    </div>
  );
}
