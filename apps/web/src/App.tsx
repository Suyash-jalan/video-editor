import { useEffect, useState } from 'react';
import type { Project } from '@cutline/schema';
import { api, setCsrf } from './api';
import { Editor } from './Editor';
interface User {
  id: string;
  email: string;
  csrf: string;
}
export function App() {
  const [user, setUser] = useState<User>(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [register, setRegister] = useState(true),
    [projects, setProjects] = useState<Project[]>([]),
    [project, setProject] = useState<Project>();
  async function loadProjects() {
    setProjects(await api<Project[]>('/projects'));
  }
  useEffect(() => {
    void api<User>('/me')
      .then((u) => {
        setUser(u);
        setCsrf(u.csrf);
        return loadProjects();
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  async function auth(form: HTMLFormElement) {
    const fields = new FormData(form);
    setError('');
    try {
      const u = await api<User>(
        register ? '/auth/register' : '/auth/login',
        'POST',
        { email: fields.get('email'), password: fields.get('password') },
      );
      setCsrf(u.csrf);
      setUser(u);
      await loadProjects();
    } catch (e) {
      setError(String(e));
    }
  }
  async function create(form: HTMLFormElement) {
    try {
      const p = await api<Project>('/projects', 'POST', {
        name: new FormData(form).get('name'),
      });
      setProject(p);
      await loadProjects();
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <main className={project ? 'wide' : ''}>
      <header>
        <a href="/" aria-label="Cutline home">
          <span className="logo">c/</span> cutline
        </a>
        <div className="row">
          {project && (
            <button
              className="secondary"
              onClick={() => {
                setProject(undefined);
                void loadProjects().catch((e) => setError(String(e)));
              }}
            >
              Projects
            </button>
          )}
          {user && (
            <>
              <span className="muted">{user.email}</span>
              <button
                className="secondary"
                onClick={() =>
                  void api('/auth/logout', 'POST')
                    .then(() => {
                      setUser(undefined);
                      setProject(undefined);
                      setCsrf('');
                    })
                    .catch((e) => setError(String(e)))
                }
              >
                Sign out
              </button>
            </>
          )}
        </div>
      </header>
      {loading ? (
        <p role="status">Loading your workspace…</p>
      ) : !user ? (
        <section className="auth panel">
          <p className="eyebrow">Your story. Your timeline.</p>
          <h1>{register ? 'Create your workspace' : 'Welcome back'}</h1>
          <p className="muted">
            Local accounts, private media, original files preserved.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void auth(event.currentTarget);
            }}
          >
            <label>
              Email
              <input name="email" type="email" autoComplete="email" required />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={256}
                autoComplete={register ? 'new-password' : 'current-password'}
                required
              />
            </label>
            <small className="muted">Use at least 12 characters.</small>
            <button type="submit">
              {register ? 'Create account' : 'Sign in'}
            </button>
          </form>
          <button className="secondary" onClick={() => setRegister(!register)}>
            {register
              ? 'Already have an account? Sign in'
              : 'Create an account'}
          </button>
        </section>
      ) : project ? (
        <>
          <div className="project-heading">
            <p className="eyebrow">Workspace</p>
            <h1>{project.name}</h1>
          </div>
          <Editor key={project.id} project={project} />
        </>
      ) : (
        <>
          <section className="intro">
            <p className="eyebrow">Your workspace</p>
            <h1>Start with your story.</h1>
            <p className="description">
              Create a project, upload your footage, and inspect its indexed
              media.
            </p>
          </section>
          <section className="panel">
            <h2>New project</h2>
            <form
              className="row"
              onSubmit={(event) => {
                event.preventDefault();
                void create(event.currentTarget);
              }}
            >
              <input
                name="name"
                aria-label="Project name"
                placeholder="My next video"
                maxLength={200}
                required
              />
              <button>Create project</button>
            </form>
          </section>
          <section className="project-grid">
            {projects.map((p) => (
              <button
                className="panel project-card"
                key={p.id}
                onClick={() => setProject(p)}
              >
                <strong>{p.name}</strong>
                <span>
                  {p.width} × {p.height} · Version {p.headVersion}
                </span>
              </button>
            ))}
            {projects.length === 0 && (
              <p className="muted">Your projects will appear here.</p>
            )}
          </section>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
