# Jot

Voice notes that are written down in the browser. You speak, a Whisper model running on your own device turns it into text, and the recording and the note stay in that browser. There is no account and no server.

It is live at [jot.aakashpai.com](https://jot.aakashpai.com).

## How it works

- **The model runs in the page.** Jot uses Whisper small (`onnx-community/whisper-small`) through Transformers.js, in a web worker so the page stays responsive. The first time, you press a button to download the model: about 300 MB on WebGPU (4-bit weights) and about 250 MB without it (8-bit). The browser keeps it after that.
- **Nothing is uploaded.** The app has no backend; this repo is only static files. The one network use is downloading the model from Hugging Face, which is a plain download with no request body. Jot also wraps `fetch`, XHR, `sendBeacon` and WebSocket in the page and the worker, counts the bytes of every request body they send, and shows the total at the top. It should always read 0 bytes.
- **Language.** Before writing a note, Jot asks Whisper which language it heard. You choose whether notes come out in English (Whisper's translate task) or as spoken. I built it for Hindi and English; Urdu is treated as Hindi so the note comes out in Devanagari.
- **Notes.** A note is the recording, its text and its length, saved in IndexedDB. You can record from the microphone or pick an audio file, then play, search, copy, share or delete notes.
- **Offline.** A service worker keeps the app's own files. The ONNX Runtime engine is served from the site, not a CDN, and is kept the first time the model loads. Once the model is downloaded, Jot opens and works with no connection.

## Browser support

Jot checks for a WebGPU adapter when the model loads. If there is one, the model runs on the graphics chip. If not, it runs on the processor through WebAssembly, which is slower; the app says so while a note is being written. Safari before version 26 without WebGPU gets a different engine build, because it cannot run the default one.

On iPhone, Jot suggests adding it to the Home Screen so the notes and the model stay saved.

## Run it locally

Needs Node 24 and Yarn.

```sh
yarn install
yarn dev         # Vite dev server
yarn typecheck   # tsc --noEmit
yarn build       # typecheck, then a production build in dist/
yarn preview     # serve the build; the service worker only registers in a production build
```

There is nothing to configure: no environment variables and no API keys.

## Limits

- The first download is large, and the model is fetched from Hugging Face, so that one request does go to a third party. Your audio does not.
- Without WebGPU a note can take a minute or so to appear.
- Notes live in one browser on one device. There is no sync and no backup, and clearing the site's data deletes them. Jot asks the browser for persistent storage, but the browser can say no.
- Whisper small makes mistakes, more so with noise or mixed languages. The recording is kept next to the text so you can check.
- Translation only goes to English.
- There are no automated tests in this repo yet.

## Built with

React 19, Vite, TypeScript, plain CSS, and [Transformers.js](https://github.com/huggingface/transformers.js) on ONNX Runtime Web.
