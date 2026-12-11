function escapeMarkdown(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function formatTimestamp(seconds, subtitle = false) {
  const safe = Math.max(0, Number(seconds) || 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const millis = Math.floor((safe % 1) * 1000);
  if (subtitle) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
  }
  if (hours > 0) return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function toPlainText(entry, pro = false) {
  const text = entry.segments.map((segment) => segment.text.trim()).join('\n\n');
  return pro ? text : `${text}\n\nTranscribed 100% offline with WhisperVault`;
}

export function toMarkdown(entry, pro = false) {
  const title = `# ${entry.title || 'Transcript'}\n\n`;
  const body = entry.segments.map((segment) =>
    `**[${formatTimestamp(segment.start)} - ${formatTimestamp(segment.end)}]** ${escapeMarkdown(segment.text.trim())}`,
  ).join('\n\n');
  const footer = pro ? '' : '\n\n---\n*Transcribed 100% offline with WhisperVault*';
  return `${title}${body}${footer}\n`;
}

export function toSrt(entry) {
  return entry.segments.map((segment, index) => (
    `${index + 1}\n${formatTimestamp(segment.start, true)} --> ${formatTimestamp(segment.end, true)}\n${segment.text.trim()}`
  )).join('\n\n') + '\n';
}

export function downloadExport(entry, format, pro = false) {
  const builders = {
    txt: toPlainText,
    md: toMarkdown,
    srt: toSrt,
    json: (value) => JSON.stringify(value, null, 2),
  };
  const content = builders[format](entry, pro);
  const blob = new Blob([content], {
    type: format === 'json' ? 'application/json' : 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const safeName = (entry.title || 'transcript').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  anchor.href = url;
  anchor.download = `${safeName || 'transcript'}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
