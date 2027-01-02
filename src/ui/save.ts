import { csvParts, suggestedName } from '../data/csv.ts';
import type { Recording } from '../session/recording.ts';

/** The file is not complete. The recording is still in the page. */
export class SaveError extends Error {
  override readonly name = 'SaveError';
}

/** Saves the recording on this computer. Resolves to false when the person closed the dialog. */
export async function save(recording: Recording): Promise<boolean> {
  const suggested = suggestedName(recording);
  if (!window.showSaveFilePicker) {
    await download(recording, suggested);
    // The browser does not tell a page what became of a download.
    recording.saved = 'download started';
    return true;
  }
  let handle: FileSystemFileHandle;
  try {
    handle = await window.showSaveFilePicker({
      suggestedName: suggested, types: [{ description: 'CSV table', accept: { 'text/csv': ['.csv'] } }],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return false;
    throw error;
  }
  let file: FileSystemWritableFileStream | undefined;
  try {
    // Written straight to the file, so that a long recording is never in memory twice.
    file = await handle.createWritable();
    for (const part of csvParts(recording)) await file.write(part);
    await file.close(); // the browser puts the file in place only now
  } catch (error) {
    await file?.abort().catch(() => {});
    const full = error instanceof DOMException && error.name === 'QuotaExceededError';
    throw new SaveError(`${full ? 'The disk is full.' : 'The file could not be written.'} The recording is not saved, and it is still here.`);
  }
  recording.saved = 'yes';
  return true;
}

async function download(recording: Recording, name: string): Promise<void> {
  const encoder = new TextEncoder();
  // The browser copies a blob at once when it is made. In small ones, the page can draw in between.
  const parts: Blob[] = [];
  let from = performance.now();
  for (const part of csvParts(recording)) {
    parts.push(new Blob([encoder.encode(part)]));
    if (performance.now() - from < 12) continue;
    await nextTask(); // let the page draw
    from = performance.now();
  }
  const file = new Blob(parts, { type: 'text/csv' });
  // A browser that has no more space for blobs says so only when somebody reads one. The download would then fail later.
  await file.slice(-1).arrayBuffer().catch(() => {
    throw new SaveError('The browser has no space for a file of this size. The recording is not saved, and it is still here.');
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Waits for the next task. In a tab behind another one, a timer would take a second, and after some minutes a whole minute. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
