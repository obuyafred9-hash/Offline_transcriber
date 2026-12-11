# WhisperVault

WhisperVault is a 100% client-side, installable offline audio transcription PWA. Audio is decoded and resampled in the browser, while Whisper model loading and inference run in a dedicated Web Worker.

## Run locally

```bash
npm install
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). Microphone recording requires HTTPS or localhost.

## Production build

```bash
npm run build
npm run preview
```

Deploy the generated `dist/` directory to an HTTPS static host. The app shell is cached by `public/sw.js`; downloaded Transformer.js model weights use the library's browser cache (Cache API/IndexedDB), and completed transcripts are stored in IndexedDB.

## Features

- WebGPU acceleration with WASM fallback
- 16 kHz mono offline audio resampling
- Whisper tiny/base/small model selection
- 30-second chunks with 5-second overlap and timestamps
- Drag-and-drop files and browser microphone recording
- Timestamp seeking, inline editing, keyword search, and local history
- TXT, Markdown, SRT, and JSON exports
- Installable PWA and airplane-mode app shell

## Privacy and licensing

After the model has downloaded, transcription uses browser-local resources. Lemon Squeezy license activation is optional and requires network access for verification. The license key is not stored; only the local Pro state and activation instance ID are saved.