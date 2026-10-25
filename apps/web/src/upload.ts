import { api } from './api';
export interface SavedUpload {
  key: string;
  uploadId: string;
  projectId: string;
  name: string;
  size: number;
}
function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('cutline-uploads', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore('uploads', { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function records<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('uploads', mode),
      request = action(transaction.objectStore('uploads'));
    transaction.oncomplete = () => {
      db.close();
      resolve(request.result);
    };
    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
}
export const savedUploads = () =>
  records('readonly', (store) => store.getAll()) as Promise<SavedUpload[]>;
export const forgetUpload = (key: string) =>
  records('readwrite', (store) => store.delete(key));
export const fingerprint = (projectId: string, file: File) =>
  JSON.stringify([projectId, file.name, file.size, file.lastModified]);
export interface UploadProgress {
  completed: number;
  total: number;
  bytesPerSecond: number;
  partsDone: number;
  partsTotal: number;
}
export async function uploadFile(
  projectId: string,
  file: File,
  signal: AbortSignal,
  onProgress: (progress: UploadProgress) => void,
) {
  const key = fingerprint(projectId, file),
    saved = (await savedUploads()).find((u) => u.key === key);
  const uploadId =
    saved?.uploadId ??
    (
      await api<{ uploadId: string }>(
        `/projects/${projectId}/uploads`,
        'POST',
        {
          name: file.name,
          size: file.size,
          contentType: file.type || 'application/octet-stream',
        },
      )
    ).uploadId;
  await records('readwrite', (store) =>
    store.put({
      key,
      uploadId,
      projectId,
      name: file.name,
      size: file.size,
    } satisfies SavedUpload),
  );
  const status = await api<{
    status: string;
    partSize: number;
    completedParts: { number: number; size: number }[];
  }>(`/uploads/${uploadId}`);
  if (status.status === 'completed') {
    await forgetUpload(key);
    return uploadId;
  }
  if (status.status === 'aborted') {
    await forgetUpload(key);
    throw new Error('Previous upload was canceled. Select the file again.');
  }
  const count = Math.ceil(file.size / status.partSize),
    done = new Set(status.completedParts.map((p) => p.number)),
    active = new Map<number, number>();
  const baseline = status.completedParts.reduce((sum, p) => sum + p.size, 0);
  let completed = baseline,
    index = 1;
  const started = performance.now();
  const progress = () =>
    onProgress({
      completed: Math.min(
        file.size,
        completed + [...active.values()].reduce((a, b) => a + b, 0),
      ),
      total: file.size,
      bytesPerSecond:
        (completed -
          baseline +
          [...active.values()].reduce((a, b) => a + b, 0)) /
        Math.max(0.1, (performance.now() - started) / 1000),
      partsDone: done.size,
      partsTotal: count,
    });
  progress();
  async function send(n: number) {
    const part = file.slice(
        (n - 1) * status.partSize,
        Math.min(n * status.partSize, file.size),
      ),
      digest = await crypto.subtle.digest('SHA-256', await part.arrayBuffer());
    const checksum = btoa(String.fromCharCode(...new Uint8Array(digest)));
    for (let attempt = 0; attempt < 4; attempt++) {
      signal.throwIfAborted();
      try {
        const signed = await api<{
          url: string;
          headers: Record<string, string>;
        }>(`/uploads/${uploadId}/parts/${n}/url`, 'POST', { checksum });
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest(),
            abort = () => xhr.abort();
          xhr.open('PUT', signed.url);
          for (const [name, value] of Object.entries(signed.headers))
            xhr.setRequestHeader(name, value);
          xhr.upload.onprogress = (e) => {
            active.set(n, e.loaded);
            progress();
          };
          const cleanup = () => signal.removeEventListener('abort', abort);
          xhr.onload = () => {
            cleanup();
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else reject(new Error(`Part ${n} failed (${xhr.status})`));
          };
          xhr.onerror = () => {
            cleanup();
            reject(new Error('Network error; part upload interrupted'));
          };
          xhr.onabort = () => {
            cleanup();
            reject(new DOMException('Upload paused', 'AbortError'));
          };
          signal.addEventListener('abort', abort, { once: true });
          if (signal.aborted) {
            cleanup();
            reject(signal.reason);
            return;
          }
          xhr.send(part);
        });
        active.delete(n);
        completed += part.size;
        done.add(n);
        progress();
        return;
      } catch (error) {
        active.delete(n);
        if (signal.aborted || attempt === 3) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, 500 * 2 ** attempt + Math.random() * 250),
        );
      }
    }
  }
  async function worker() {
    while (index <= count) {
      const n = index++;
      if (!done.has(n)) await send(n);
    }
  }
  await Promise.all(Array.from({ length: 3 }, () => worker()));
  signal.throwIfAborted();
  await api(`/uploads/${uploadId}/complete`, 'POST');
  await forgetUpload(key);
  return uploadId;
}
