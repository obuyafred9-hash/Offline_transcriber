import './style.css';
import { decodeAndResample } from './audioProcessor.js';
import { downloadExport, formatTimestamp } from './exportUtils.js';

const MODELS = {
  tiny: { label: 'Fast / Mobile', model: 'Xenova/whisper-tiny.en', size: '~40MB' },
  base: { label: 'High Accuracy', model: 'Xenova/whisper-base', size: '~75MB' },
  small: { label: 'Multilingual', model: 'Xenova/whisper-small', size: '~240MB' },
};

const app = document.querySelector('#app');
app.innerHTML = `
  <main class="shell">
    <aside class="sidebar">
      <div class="brand"><span class="brand-mark">W</span><span>WhisperVault</span></div>
      <div class="sidebar-head"><span>History Vault</span><button id="newSession" title="New transcript">+</button></div>
      <div id="historyList" class="history-list"></div>
      <button id="licenseButton" class="license-button">◇ Pro License Key</button>
    </aside>

    <section class="workspace">
      <header class="topbar">
        <div>
          <p class="eyebrow">PRIVATE WORKSPACE</p>
          <input id="titleInput" class="title-input" value="Untitled transcription" aria-label="Transcript title" />
        </div>
        <div class="top-actions">
          <select id="modelSelect" class="select" aria-label="Whisper model">
            ${Object.entries(MODELS).map(([key, value]) => `<option value="${key}">${value.label} · ${value.model} · ${value.size}</option>`).join('')}
          </select>
          <button id="exportButton" class="button">Export ▾</button>
          <div id="exportMenu" class="export-menu hidden">
            <button data-format="txt">Plain Text .txt</button>
            <button data-format="md">Timestamped Markdown .md</button>
            <button data-format="srt">Subtitles .srt</button>
            <button data-format="json">JSON .json</button>
          </div>
        </div>
      </header>

      <div class="content">
        <section id="capturePanel" class="capture-panel">
          <div class="capture-grid">
            <div id="dropZone" class="drop-zone" tabindex="0" role="button">
              <input id="fileInput" type="file" accept=".mp3,.wav,.m4a,.ogg,.webm,.mp4,audio/*,video/*" multiple hidden />
              <div class="upload-icon">↑</div>
              <div><strong>Drop audio or video</strong><p>MP3, WAV, M4A, OGG, WebM, MP4</p></div>
              <button id="browseButton" class="button secondary" type="button">Browse files</button>
            </div>
            <div class="recorder">
              <div class="recorder-status"><span id="recordDot"></span><span id="recordStatus">Voice note ready</span></div>
              <canvas id="waveform" width="480" height="76"></canvas>
              <button id="recordButton" class="record-button" type="button"><span class="mic">●</span><span>Start recording</span></button>
            </div>
          </div>
          <div id="queueList" class="queue-list"></div>
        </section>

        <section id="processingPanel" class="processing hidden">
          <div class="progress-ring"><span id="progressPercent">0%</span></div>
          <div class="processing-copy">
            <strong id="processingTitle">Preparing model</strong>
            <p id="processingDetail">Initializing offline inference…</p>
            <div class="progress-track"><div id="progressBar"></div></div>
            <span id="modelBadge" class="badge neutral">Downloading model</span>
          </div>
        </section>

        <section id="audioPanel" class="audio-panel hidden">
          <audio id="audioPlayer" controls></audio>
        </section>

        <section id="transcriptPanel" class="transcript-panel hidden">
          <div class="transcript-toolbar">
            <div><strong>Transcript</strong><span id="segmentCount"></span></div>
            <label class="search"><span>⌕</span><input id="searchInput" type="search" placeholder="Search transcript…" /></label>
          </div>
          <div id="segments" class="segments"></div>
        </section>
      </div>
    </section>
  </main>

  <div id="licenseModal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="licenseTitle">
    <div class="modal-card">
      <button id="closeLicense" class="modal-close" aria-label="Close">×</button>
      <p class="eyebrow">WHISPERVAULT PRO</p>
      <h2 id="licenseTitle">Unlock batch transcription</h2>
      <p>Activate your Lemon Squeezy license key for batch queueing and clean exports.</p>
      <input id="licenseKey" class="license-input" placeholder="License key" autocomplete="off" />
      <p id="licenseMessage" class="license-message"></p>
      <button id="activateLicense" class="button full">Activate license</button>
    </div>
  </div>
`;

const $ = (selector) => document.querySelector(selector);
let worker = null;
let currentEntry = null;
let isPro = localStorage.getItem('whispervault_pro') === 'true';
let mediaRecorder = null;
let mediaStream = null;
let recordedChunks = [];
let audioUrl = null;
let queue = [];
let processingQueue = false;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('whispervault', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('transcripts')) db.createObjectStore('transcripts', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveEntry(entry) {
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('transcripts', 'readwrite');
    tx.objectStore('transcripts').put(entry);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  await loadHistory();
}

async function loadHistory() {
  const db = await openDatabase();
  const entries = await new Promise((resolve, reject) => {
    const tx = db.transaction('transcripts', 'readonly');
    const request = tx.objectStore('transcripts').getAll();
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.updatedAt - a.updatedAt));
    request.onerror = () => reject(request.error);
  });
  const list = $('#historyList');
  list.innerHTML = entries.length ? '' : '<p class="empty-history">No saved transcripts</p>';
  entries.forEach((entry) => {
    const button = document.createElement('button');
    button.className = 'history-item';
    button.innerHTML = `<strong>${escapeHtml(entry.title)}</strong><span>${new Date(entry.updatedAt).toLocaleDateString()} · ${entry.segments.length} segments</span>`;
    button.onclick = () => loadEntry(entry);
    list.appendChild(button);
  });
}

function loadEntry(entry) {
  currentEntry = structuredClone(entry);
  $('#titleInput').value = entry.title;
  $('#capturePanel').classList.add('hidden');
  $('#transcriptPanel').classList.remove('hidden');
  renderSegments();
  if (entry.audioUrl) {
    $('#audioPanel').classList.remove('hidden');
  }
}

function escapeHtml(value) {
  const element = document.createElement('div');
  element.textContent = value;
  return element.innerHTML;
}

function highlight(text, query) {
  const safe = escapeHtml(text);
  if (!query) return safe;
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(`(${escapedQuery})`, 'gi'), '<mark>$1</mark>');
}

function renderSegments() {
  if (!currentEntry) return;
  const query = $('#searchInput').value.trim();
  const segments = $('#segments');
  segments.innerHTML = '';
  let visible = 0;
  currentEntry.segments.forEach((segment, index) => {
    if (query && !segment.text.toLowerCase().includes(query.toLowerCase())) return;
    visible += 1;
    const row = document.createElement('div');
    row.className = 'segment';
    row.innerHTML = `
      <button class="timestamp" type="button">[${formatTimestamp(segment.start)} - ${formatTimestamp(segment.end)}]</button>
      <div class="segment-edit">
        ${query ? `<div class="highlight-preview">${highlight(segment.text, query)}</div>` : ''}
        <textarea aria-label="Transcript segment">${escapeHtml(segment.text)}</textarea>
      </div>
    `;
    row.querySelector('.timestamp').onclick = () => {
      const player = $('#audioPlayer');
      if (player.src) {
        player.currentTime = segment.start;
        player.play().catch(() => {});
      }
    };
    const textarea = row.querySelector('textarea');
    textarea.addEventListener('input', () => {
      segment.text = textarea.value;
      currentEntry.updatedAt = Date.now();
      saveEntry(currentEntry).catch(console.error);
    });
    segments.appendChild(row);
  });
  $('#segmentCount').textContent = `${visible} segment${visible === 1 ? '' : 's'}`;
}

$('#searchInput').addEventListener('input', renderSegments);
$('#titleInput').addEventListener('input', () => {
  if (!currentEntry) return;
  currentEntry.title = $('#titleInput').value;
  currentEntry.updatedAt = Date.now();
  saveEntry(currentEntry).catch(console.error);
});

function getWorker() {
  if (!worker) worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  return worker;
}

function setProcessing(active) {
  $('#processingPanel').classList.toggle('hidden', !active);
  $('#capturePanel').classList.toggle('hidden', active);
}

function setProgress(percent, title, detail) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  $('#progressPercent').textContent = `${value}%`;
  $('#progressBar').style.width = `${value}%`;
  if (title) $('#processingTitle').textContent = title;
  if (detail) $('#processingDetail').textContent = detail;
}

async function processFile(file) {
  setProcessing(true);
  $('#modelBadge').className = 'badge neutral';
  $('#modelBadge').textContent = 'Downloading model';
  setProgress(0, 'Decoding audio', `Reading ${file.name}`);

  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(file);
  $('#audioPlayer').src = audioUrl;

  const floatAudio = await decodeAndResample(file, (percent) => {
    setProgress(percent * 0.2, 'Decoding audio', `Resampling ${file.name} to 16 kHz mono`);
  });

  const selected = MODELS[$('#modelSelect').value];
  setProgress(20, 'Loading model', `${selected.model} · 0 MB`);
  const requestId = crypto.randomUUID();
  const inferenceWorker = getWorker();

  await new Promise((resolve, reject) => {
    const handler = (event) => {
      const message = event.data;
      if (message.id !== requestId) return;
      if (message.type === 'model-progress') {
        const payload = message.payload;
        const downloaded = payload.loaded ? `${(payload.loaded / 1048576).toFixed(1)} MB` : 'Preparing files';
        const total = payload.total ? ` / ${(payload.total / 1048576).toFixed(1)} MB` : '';
        const percent = payload.status === 'done' ? 100 : payload.progress;
        setProgress(percent ? 20 + percent * 0.6 : 20, 'Loading model', `${payload.file} · ${downloaded}${total}`);
      } else if (message.type === 'model-ready') {
        $('#modelBadge').className = 'badge ready';
        $('#modelBadge').textContent = `Cached & Ready · ${message.payload.device.toUpperCase()}`;
        setProgress(82, 'Transcribing', 'Running chunked 30-second inference');
      } else if (message.type === 'result') {
        inferenceWorker.removeEventListener('message', handler);
        resolve(message.payload);
      } else if (message.type === 'error') {
        inferenceWorker.removeEventListener('message', handler);
        reject(new Error(message.payload));
      }
    };
    inferenceWorker.addEventListener('message', handler);
    inferenceWorker.postMessage({
      type: 'transcribe',
      id: requestId,
      payload: {
        model: selected.model,
        audio: floatAudio,
        language: selected.model.includes('.en') ? 'en' : undefined,
      },
    });
  }).then((result) => {
    const chunks = result.chunks?.length ? result.chunks : [{ text: result.text || '', timestamp: [0, floatAudio.length / 16000] }];
    const segments = chunks.map((chunk) => ({
      text: chunk.text?.trim() || '',
      start: Array.isArray(chunk.timestamp) ? (chunk.timestamp[0] ?? 0) : 0,
      end: Array.isArray(chunk.timestamp) ? (chunk.timestamp[1] ?? chunk.timestamp[0] ?? 0) : floatAudio.length / 16000,
    })).filter((segment) => segment.text);
    currentEntry = {
      id: crypto.randomUUID(),
      title: file.name.replace(/\.[^.]+$/, '') || 'Untitled transcription',
      segments,
      updatedAt: Date.now(),
      model: selected.model,
    };
    $('#titleInput').value = currentEntry.title;
    setProgress(100, 'Complete', 'Transcript ready');
    setTimeout(() => setProcessing(false), 350);
    $('#audioPanel').classList.remove('hidden');
    $('#transcriptPanel').classList.remove('hidden');
    renderSegments();
    saveEntry(currentEntry).catch(console.error);
  }).catch((error) => {
    setProcessing(false);
    alert(`Transcription failed: ${error.message}`);
  });
}

function enqueueFiles(files) {
  const accepted = Array.from(files).filter((file) =>
    /^(audio|video)\//.test(file.type) || /\.(mp3|wav|m4a|ogg|webm|mp4)$/i.test(file.name),
  );
  if (!accepted.length) return;
  if (!isPro && accepted.length + queue.length > 1) {
    openLicense('Batch transcription requires a Pro license.');
  }
  const allowed = isPro ? accepted : accepted.slice(0, 1);
  allowed.forEach((file) => {
    queue.push(file);
    const item = document.createElement('div');
    item.className = 'queue-item';
    item.textContent = file.name;
    $('#queueList').appendChild(item);
  });
  if (!processingQueue) processQueue();
}

async function processQueue() {
  if (processingQueue) return;
  processingQueue = true;
  while (queue.length) {
    const file = queue.shift();
    await processFile(file);
  }
  $('#queueList').innerHTML = '';
  processingQueue = false;
}

const dropZone = $('#dropZone');
dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropZone.classList.add('dragging');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragging'));
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropZone.classList.remove('dragging');
  enqueueFiles(event.dataTransfer.files);
});
dropZone.addEventListener('click', () => $('#fileInput').click());
dropZone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') $('#fileInput').click();
});
$('#browseButton').addEventListener('click', (event) => {
  event.stopPropagation();
  $('#fileInput').click();
});
$('#fileInput').addEventListener('change', (event) => enqueueFiles(event.target.files));

function drawIdleWaveform() {
  const canvas = $('#waveform');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#697386';
  for (let x = 0; x < canvas.width; x += 8) {
    const height = 3 + (Math.sin(x * 0.09) + 1) * 2;
    ctx.fillRect(x, canvas.height / 2 - height / 2, 3, height);
  }
}
drawIdleWaveform();

async function startRecording() {
  if (mediaRecorder?.state === 'recording') {
    mediaRecorder.stop();
    return;
  }
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(mediaStream);
    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size) recordedChunks.push(event.data);
    };
    mediaRecorder.onstop = () => {
      mediaStream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      const file = new File([blob], `Voice-note-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`, { type: blob.type });
      $('#recordStatus').textContent = 'Voice note ready';
      $('#recordDot').classList.remove('live');
      $('#recordButton').innerHTML = '<span class="mic">●</span><span>Start recording</span>';
      drawIdleWaveform();
      enqueueFiles([file]);
    };
    mediaRecorder.start();
    $('#recordStatus').textContent = 'Recording';
    $('#recordDot').classList.add('live');
    $('#recordButton').innerHTML = '<span class="mic stop">■</span><span>Stop recording</span>';

    const analyserContext = new AudioContext();
    const analyser = analyserContext.createAnalyser();
    analyser.fftSize = 256;
    analyserContext.createMediaStreamSource(mediaStream).connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const canvas = $('#waveform');
    const ctx = canvas.getContext('2d');
    function draw() {
      if (mediaRecorder?.state !== 'recording') {
        analyserContext.close();
        return;
      }
      analyser.getByteFrequencyData(data);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#a78bfa';
      const barWidth = 5;
      for (let i = 0, x = 0; i < data.length && x < canvas.width; i++, x += barWidth + 3) {
        const height = Math.max(3, data[i] / 255 * canvas.height);
        ctx.fillRect(x, (canvas.height - height) / 2, barWidth, height);
      }
      requestAnimationFrame(draw);
    }
    draw();
  } catch (error) {
    alert(`Microphone unavailable: ${error.message}`);
  }
}
$('#recordButton').addEventListener('click', startRecording);

$('#newSession').addEventListener('click', () => {
  currentEntry = null;
  $('#titleInput').value = 'Untitled transcription';
  $('#capturePanel').classList.remove('hidden');
  $('#processingPanel').classList.add('hidden');
  $('#audioPanel').classList.add('hidden');
  $('#transcriptPanel').classList.add('hidden');
  $('#segments').innerHTML = '';
  $('#searchInput').value = '';
  if (audioUrl) URL.revokeObjectURL(audioUrl);
});

$('#exportButton').addEventListener('click', () => $('#exportMenu').classList.toggle('hidden'));
$('#exportMenu').addEventListener('click', (event) => {
  const button = event.target.closest('[data-format]');
  if (!button || !currentEntry) return;
  downloadExport(currentEntry, button.dataset.format, isPro);
  $('#exportMenu').classList.add('hidden');
});

function openLicense(message = '') {
  $('#licenseModal').classList.remove('hidden');
  $('#licenseMessage').textContent = message;
  $('#licenseKey').focus();
}
$('#licenseButton').addEventListener('click', () => openLicense());
$('#closeLicense').addEventListener('click', () => $('#licenseModal').classList.add('hidden'));

async function activateLicense() {
  const key = $('#licenseKey').value.trim();
  if (!key) {
    $('#licenseMessage').textContent = 'Enter a license key.';
    return;
  }
  $('#activateLicense').disabled = true;
  $('#licenseMessage').textContent = 'Verifying with Lemon Squeezy…';
  try {
    const response = await fetch('https://api.lemonsqueezy.com/v1/licenses/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ license_key: key, instance_name: 'WhisperVault' }),
    });
    const result = await response.json();
    if (!response.ok || result.valid !== true) throw new Error(result.error || 'License could not be activated.');
    isPro = true;
    localStorage.setItem('whispervault_pro', 'true');
    localStorage.setItem('whispervault_license_instance', result.instance?.id || '');
    $('#licenseMessage').textContent = 'License activated. Pro features unlocked.';
    setTimeout(() => $('#licenseModal').classList.add('hidden'), 700);
  } catch (error) {
    $('#licenseMessage').textContent = `Activation unavailable: ${error.message}`;
  } finally {
    $('#activateLicense').disabled = false;
  }
}
$('#activateLicense').addEventListener('click', activateLicense);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(console.error));
}
loadHistory().catch(console.error);
