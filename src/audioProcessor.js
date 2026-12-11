export async function decodeAndResample(file, onProgress) {
  onProgress?.(5);
  const arrayBuffer = await file.arrayBuffer();
  onProgress?.(20);

  const context = new OfflineAudioContext(1, 1, 16000);
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const decodeContext = new AudioContextClass();
  let decoded;
  try {
    decoded = await decodeContext.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await decodeContext.close();
  }

  onProgress?.(55);
  const length = Math.ceil(decoded.duration * 16000);
  const offline = new OfflineAudioContext(1, length, 16000);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  onProgress?.(100);
  return rendered.getChannelData(0).slice();
}
