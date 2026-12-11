import { env, pipeline } from '@huggingface/transformers';

env.allowLocalModels = false;
env.useBrowserCache = true;

let transcriber = null;
let loadedModel = null;
let loadedDevice = null;

self.onmessage = async (event) => {
  const { type, id, payload } = event.data;
  if (type !== 'transcribe') return;

  let device = 'wasm';
  let dtype = 'q8';
  try {
    const { model, audio, language } = payload;
    const webGpuAvailable = !!navigator.gpu;

    if (webGpuAvailable) {
      device = 'webgpu';
      dtype = model.includes('tiny') ? 'fp32' : 'q4';
    }

    if (transcriber && loadedModel === model && loadedDevice === device) {
      const cached = await transcriber(audio, {
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: true,
        language: language || undefined,
        task: 'transcribe',
      });
      self.postMessage({ type: 'result', id, payload: cached });
      return;
    }

    transcriber = await pipeline('automatic-speech-recognition', model, {
      device,
      dtype,
      progress_callback: (progress) => {
        self.postMessage({
          type: 'model-progress',
          id,
          payload: {
            file: progress.file || progress.name || 'model',
            progress: Number.isFinite(progress.progress) ? progress.progress : 0,
            loaded: progress.loaded,
            total: progress.total,
            status: progress.status || 'progress',
          },
        });
      },
    });

    loadedModel = model;
    loadedDevice = device;
    self.postMessage({ type: 'model-ready', id, payload: { device, dtype, model } });

    const result = await transcriber(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
      language: language || undefined,
      task: 'transcribe',
    });
    self.postMessage({ type: 'result', id, payload: result });
  } catch (error) {
    console.error(error);
    if (payload?.model && navigator.gpu && device !== 'wasm') {
      try {
        transcriber = await pipeline('automatic-speech-recognition', payload.model, {
          device: 'wasm',
          dtype: 'q8',
          progress_callback: (progress) => self.postMessage({
            type: 'model-progress',
            id,
            payload: {
              file: progress.file || progress.name || 'model',
              progress: Number.isFinite(progress.progress) ? progress.progress : 0,
              loaded: progress.loaded,
              total: progress.total,
              status: progress.status || 'progress',
            },
          }),
        });
        loadedModel = payload.model;
        loadedDevice = 'wasm';
        self.postMessage({ type: 'model-ready', id, payload: { device: 'wasm', dtype: 'q8', model: payload.model } });
        const result = await transcriber(payload.audio, {
          chunk_length_s: 30,
          stride_length_s: 5,
          return_timestamps: true,
          language: payload.language || undefined,
          task: 'transcribe',
        });
        self.postMessage({ type: 'result', id, payload: result });
        return;
      } catch (fallbackError) {
        self.postMessage({ type: 'error', id, payload: fallbackError.message });
        return;
      }
    }
    self.postMessage({ type: 'error', id, payload: error.message });
  }
};
