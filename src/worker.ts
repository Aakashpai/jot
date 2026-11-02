/**
 * The speech model, off the main thread. Whisper small (multilingual; base garbled Hindi) runs on the graphics chip
 * through WebGPU when the device has it, otherwise on the processor (WebAssembly, slower). Model files download once
 * and are then served from the browser's cache, so it works offline. Jobs run one at a time.
 */
import { Tensor, env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import { countUploads } from './net.ts';
// The engine itself is served from Jot (not a CDN), so it is cached with the app and works offline.
import asyncMjs from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url';
import asyncWasm from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url';
import plainMjs from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import plainWasm from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';

export type ToWorker = { type: 'load' } | { type: 'transcribe'; id: string; pcm: Float32Array; english: boolean };
export type FromWorker =
  | { type: 'device'; device: 'webgpu' | 'wasm' }
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'text'; id: string; text: string; lang: string; translated: boolean }
  | { type: 'error'; id?: string; message: string }
  | { type: 'sent'; bytes: number };

const MODEL = 'onnx-community/whisper-small';
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);
countUploads((bytes) => post({ type: 'sent', bytes }));

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
const load = () => (asr ??= (async () => {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  const webgpu = !!(await gpu?.requestAdapter().catch(() => null));
  post({ type: 'device', device: webgpu ? 'webgpu' : 'wasm' });
  // Safari before 26 without WebGPU cannot run the asyncify engine build (the library makes the same choice).
  const safari = /Version\/(\d+)[\d.]* (Mobile\/\S+ )?Safari/.exec(navigator.userAgent);
  const oldSafari = !!safari && Number(safari[1]) < 26 && !webgpu;
  env.backends.onnx.wasm!.wasmPaths = oldSafari ? { mjs: plainMjs, wasm: plainWasm } : { mjs: asyncMjs, wasm: asyncWasm };
  const files = new Map<string, { loaded: number; total: number }>();
  const p = await pipeline('automatic-speech-recognition', MODEL, {
    device: webgpu ? 'webgpu' : 'wasm',
    // 4-bit on the graphics chip (about 300 MB), 8-bit on the processor (about 250 MB); both read Hindi well in tests.
    dtype: webgpu ? { encoder_model: 'q4', decoder_model_merged: 'q4' } : 'q8',
    progress_callback: (info) => {
      if (info.status !== 'progress') return;
      files.set(info.file, { loaded: info.loaded, total: info.total });
      let loaded = 0, total = 0;
      for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      post({ type: 'progress', loaded, total });
    },
  });
  return p;
})().catch((e) => { asr = null; throw e; }));

/**
 * Which language is being spoken. The library assumes English unless told, so ask Whisper itself: one decoder step
 * after "start of transcript" over the first 30 seconds, then the likeliest language token. Hindi is often heard as
 * Urdu (same spoken language, different script); notes for Indian users read better in Devanagari, so Urdu counts as Hindi.
 */
async function spokenLanguage(run: AutomaticSpeechRecognitionPipeline, pcm: Float32Array): Promise<string> {
  const { input_features } = await run.processor(pcm.subarray(0, 16000 * 30));
  const cfg = run.model.generation_config as unknown as { lang_to_id: Record<string, number>; decoder_start_token_id: number };
  const out = (await run.model({ input_features, decoder_input_ids: new Tensor('int64', [BigInt(cfg.decoder_start_token_id)], [1, 1]) })) as { logits: Tensor };
  const logits = out.logits.data as Float32Array;
  let best = 'en', top = -Infinity;
  for (const [token, id] of Object.entries(cfg.lang_to_id)) if ((logits[id] ?? -Infinity) > top) { top = logits[id]!; best = token.slice(2, -2); }
  return best === 'ur' ? 'hi' : best;
}

let queue: Promise<unknown> = Promise.resolve();
self.addEventListener('message', (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      const run = await load();
      if (m.type === 'load') return post({ type: 'ready' });
      // translate: whatever was spoken (Hindi, a mix, English), the note comes out in English
      const lang = await spokenLanguage(run, m.pcm);
      const translated = m.english && lang !== 'en';
      const out = await run(m.pcm, { chunk_length_s: 30, stride_length_s: 5, language: lang, task: translated ? 'translate' : 'transcribe', no_repeat_ngram_size: 4 }); // no 4-word loops
      post({ type: 'text', id: m.id, lang, translated, text: (Array.isArray(out) ? out[0]?.text ?? '' : out.text).trim() });
    } catch (err) {
      post({ type: 'error', id: m.type === 'transcribe' ? m.id : undefined, message: err instanceof Error ? err.message : String(err) });
    }
  });
});
