import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import {
  fingerprint,
  forgetUpload,
  savedUploads,
  uploadFile,
  type SavedUpload,
  type UploadProgress,
} from './upload';
export function UploadManager({
  projectId,
  onUploaded,
}: {
  projectId: string;
  onUploaded: () => void;
}) {
  const [file, setFile] = useState<File>(),
    [progress, setProgress] = useState<UploadProgress>(),
    [status, setStatus] = useState(''),
    [pending, setPending] = useState<SavedUpload[]>([]),
    [error, setError] = useState('');
  const controller = useRef<AbortController | undefined>(undefined);
  const reload = () => {
    void savedUploads()
      .then((items) =>
        setPending(items.filter((u) => u.projectId === projectId)),
      )
      .catch((e) => setError(String(e)));
  };
  useEffect(() => {
    reload();
    return () => controller.current?.abort();
  }, [projectId]);
  async function start(selected: File) {
    setFile(selected);
    setError('');
    setStatus('uploading');
    const abort = new AbortController();
    controller.current = abort;
    try {
      await uploadFile(projectId, selected, abort.signal, setProgress);
      setStatus('complete');
      onUploaded();
    } catch (reason) {
      if (abort.signal.aborted) setStatus('paused');
      else {
        setStatus('failed');
        setError(String(reason));
      }
    } finally {
      reload();
    }
  }
  async function cancel() {
    controller.current?.abort();
    if (!file) return;
    const key = fingerprint(projectId, file),
      item = (await savedUploads()).find((u) => u.key === key);
    if (item) {
      await api(`/uploads/${item.uploadId}`, 'DELETE');
      await forgetUpload(key);
    }
    setStatus('canceled');
    setFile(undefined);
    setProgress(undefined);
    reload();
  }
  return (
    <section className="upload-box">
      <div className="row">
        <h3>Upload media</h3>
        <label className="button">
          Choose file
          <input
            type="file"
            accept="video/*,audio/*,image/*"
            disabled={status === 'uploading'}
            onChange={(event) => {
              const f = event.target.files?.[0];
              if (f) void start(f);
              event.target.value = '';
            }}
          />
        </label>
      </div>
      <p className="muted">
        Originals stay unchanged. Uploads resume when you select the same file
        again.
      </p>
      {pending.map((item) => (
        <p className="notice" key={item.key}>
          Resume available: {item.name} — select the same file to continue.
        </p>
      ))}
      {file && (
        <>
          <p>
            {file.name} · {status}
          </p>
          {progress && (
            <>
              <progress max={progress.total} value={progress.completed} />
              <small>
                {Math.round((progress.completed / progress.total) * 100)}% ·{' '}
                {progress.partsDone}/{progress.partsTotal} parts ·{' '}
                {(progress.bytesPerSecond / 1024 ** 2).toFixed(1)} MB/s
              </small>
            </>
          )}
          <div className="row">
            {status === 'uploading' ? (
              <button onClick={() => controller.current?.abort()}>Pause</button>
            ) : status === 'paused' || status === 'failed' ? (
              <button onClick={() => void start(file)}>Resume</button>
            ) : null}
            {['uploading', 'paused', 'failed'].includes(status) && (
              <button
                className="secondary"
                onClick={() => void cancel().catch((e) => setError(String(e)))}
              >
                Cancel
              </button>
            )}
          </div>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
