import { api } from './api';
export interface Version {
  id: string;
  name: string;
  seq: number;
}
export function Versions({
  projectId,
  versions,
  restore,
  refresh,
  onError,
}: {
  projectId: string;
  versions: Version[];
  restore: (id: string) => void;
  refresh: () => Promise<void>;
  onError: (e: string) => void;
}) {
  return (
    <section className="panel versions">
      <h3>Versions</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const name = new FormData(event.currentTarget).get('name');
          void api(`/projects/${projectId}/versions`, 'POST', { name })
            .then(refresh)
            .catch((e) => onError(String(e)));
        }}
      >
        <input
          name="name"
          aria-label="Version name"
          maxLength={200}
          placeholder="Before the final cut"
          required
        />
        <button>Save version</button>
      </form>
      {versions.map((v) => (
        <button className="secondary" key={v.id} onClick={() => restore(v.id)}>
          Restore {v.name} · {v.seq}
        </button>
      ))}
    </section>
  );
}
