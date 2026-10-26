# Cutline

A local-first video editor where instructions become editable, reversible timeline operations. Upload media, edit manually, review an AI draft, save separate vertical Shorts, and export MP4s. Original media stays in private local storage.

The offline workflow runs without paid API keys. The default planner uses deterministic rules; default ASR and vision are explicitly labeled mocks. Actual local Whisper transcription is available. See [known gaps](docs/KNOWN_GAPS.md) for limitations and unverified production requirements.

## Start on Windows

Install Node >=22.12, pnpm 11.25.0, Python 3.12, Docker Desktop with Linux containers, and FFmpeg/ffprobe. Open Docker Desktop and wait for its engine to start.

```powershell
cd "C:\Users\suyash\OneDrive\Desktop\ai video project"
pnpm.cmd install
docker compose up -d
pnpm.cmd run doctor
pnpm.cmd dev
```

Keep that terminal open. Open [Cutline](http://localhost:5173). Create an account with a password of at least 12 characters, create a project, upload footage, and click **Insert** when its proxy is ready. Indexing continues in the background. The inspector and timeline support trims, splits, moves, gain, speed, locks, mute, captions, undo/redo, and named versions.

For a ready-made demo, open a second terminal in the same directory:

```powershell
pnpm.cmd seed
```

Sign in with `demo@cutline.local` / `cutline-demo-local`, and open **Cutline creative demo**. These are local demo credentials; set DEMO_EMAIL/DEMO_PASSWORD to customize them. The fixture contains test patterns and sine audio, with an explicitly canned transcript; it is not a real speech-recognition result.

Try: **Tighten the first 15 seconds, remove repeated takes, add B-roll, add captions and music, and generate three Shorts.** Review the plan and draft, optionally reject the B-roll change, save each Short independently, and commit the main draft. Undo reverses the whole committed action. Open each Short from **Projects** to edit or export it. **Render draft preview** produces an authoritative server render before commitment; its download appears under Export.

## Actual speech transcription

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r apps/worker-ml/requirements.txt
```

Set `ASR_PROVIDER=faster-whisper` in `.env` and restart `pnpm dev`. The launcher detects `.venv`. `ASR_MODEL=tiny` is the default; first use downloads model weights. All optional configuration is in [.env.example](.env.example). The generic compatible LLM adapter requires an endpoint, model, and explicit prices; no model identifiers are hardcoded.

## Architecture

```mermaid
flowchart LR
  Web[React editor + timeline Web Worker] --> API[Fastify + cookie sessions]
  API --> Mongo[(Mongo op log + snapshots)]
  API --> Redis[(Redis / BullMQ)]
  Web --> S3[(Private MinIO uploads)]
  Redis --> Workers[Media / render workers]
  Workers --> FFmpeg[FFmpeg + isolated Python ASR]
  Workers --> S3
  Workers --> Qdrant[(Qdrant)]
```

Mongo uses host port **27018**. API listens on 4000, web on 5173. MinIO server/client build from pinned upstream source because the prior Docker Hub images became unavailable; the first Compose build can take several minutes. Stop development with Ctrl+C; keep Docker running while using the app.

## Verify

| Command                                                             | Purpose                                                   |
| ------------------------------------------------------------------- | --------------------------------------------------------- |
| `pnpm run doctor`                                                   | Runtime and service checks                                |
| `pnpm seed`                                                         | Idempotent local demo workspace; keep dev workers running |
| `pnpm fixtures`                                                     | Small FFmpeg test fixture                                 |
| `pnpm test:coverage`                                                | Unit/property tests and coverage                          |
| `pnpm test:integration`                                             | Real Mongo persistence/auth tests                         |
| `pnpm test:media`                                                   | Real upload, ingest, render/cache/cancel tests            |
| `pnpm test:render`                                                  | Golden compiler and actual FFmpeg checks                  |
| `pnpm test:agent`                                                   | Real queue, budgets, drafts, Shorts and history tests     |
| `pnpm test:e2e`                                                     | Manual and creative browser workflows; run seed first     |
| `pnpm eval`                                                         | Offline prompt assertions                                 |
| `pnpm bench:timeline` / `pnpm bench:render`                         | Actual measured benchmarks                                |
| `pnpm lint` / `pnpm typecheck` / `pnpm format:check` / `pnpm build` | Source checks and production web build                    |

## Troubleshooting

- Docker named-pipe error: start Docker Desktop and use Linux containers, then rerun Compose.
- `pnpm` missing or PowerShell policy error: install with `npm.cmd install --global pnpm@11.25.0`, reopen the terminal, and use `pnpm.cmd`.
- Origin not allowed: open http://localhost:5173. The two loopback hostnames are accepted on the configured port. Vite uses strictPort so a second dev server reports the occupied port instead of silently switching to 5174. Stop the duplicate terminal with Ctrl+C; use the existing server or restart pnpm dev.
- Services unavailable: inspect `docker compose logs mongo-init minio-init`; wait for bootstrap, then rerun doctor.
- Empty transcript: default mock ASR does not invent speech. Configure local Whisper for real recordings.
- Short creation needs at least 45 seconds for three non-overlapping 15-second windows. Wait for source indexing to finish before saving Shorts.
- A draft is based on a specific saved version. If another edit changes that version, propose a fresh draft.
- Missing FFmpeg/Python: add them to PATH or configure FFMPEG_PATH, FFPROBE_PATH, and PYTHON_PATH.

See [architecture](docs/ARCHITECTURE.md), [API](docs/API.md), [benchmarks](docs/BENCHMARKS.md), and [progress](docs/PROGRESS.md). Full requested scope is preserved in docs/SPECIFICATION.txt. Browser preview approximates final rendering; FFmpeg output is authoritative. Remote CI and real-provider creative quality must be verified before production claims.
