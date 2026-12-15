# Cutline

A local-first video editor where instructions become editable, reversible timeline operations. Upload media, edit manually, review an AI draft, save separate vertical Shorts, and export MP4s. Original media stays in private local storage.

The default AI workflow uses Groq for planning, word-timestamped speech recognition, and visual frame analysis. Set a server-side `GROQ_API_KEY` in `.env`; there is no automatic fallback to canned decisions. Model-selected cuts and clip operations remain reviewable drafts. See [known gaps](docs/KNOWN_GAPS.md) for limitations and unverified production requirements.

## Start on Windows

Install Node >=22.12, pnpm 11.25.0, Python 3.12, Docker Desktop with Linux containers, and FFmpeg/ffprobe. Open Docker Desktop and wait for its engine to start.

```powershell
cd "C:\Users\suyash\OneDrive\Desktop\ai video project"
pnpm.cmd install
docker compose up -d
pnpm.cmd run doctor
pnpm.cmd dev
```

Before starting `pnpm.cmd dev`, open `.env` (copy `.env.example` if needed) and set `GROQ_API_KEY`. The key stays on the server; never put it in a `VITE_` variable or commit it. Footage frame samples, audio chunks, and bounded project context are sent to Groq for analysis.

Defaults: `LLM_PROVIDER=groq`, `ASR_PROVIDER=groq`, `VISION_PROVIDER=groq`. Planner: `openai/gpt-oss-120b`; speech: `whisper-large-v3-turbo`; vision: `qwen/qwen3.8-27b`. Models are configurable in `.env`; verify availability for your account. Pricing defaults are estimates and can be overridden. See [Groq models](https://console.groq.com/docs/models) and [speech API](https://console.groq.com/docs/speech-to-text).

For older uploads analyzed with mocks, click **Reanalyze with current AI**, wait for indexing to complete, and start a fresh AI draft. Existing drafts retain their original analysis. Use real footage with speech to evaluate results; the demo fixture is synthetic.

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

For optional offline speech recognition, set `ASR_PROVIDER=faster-whisper` in `.env` and restart `pnpm dev`. The launcher detects `.venv`. `ASR_MODEL=tiny` is the default; first use downloads model weights. All optional configuration is in [.env.example](.env.example). The generic compatible LLM adapter requires an endpoint, model, and explicit prices; no model identifiers are hardcoded.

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
- AI configuration error: set `GROQ_API_KEY` and restart development. For failed indexing after fixing a key/rate limit, click Retry indexing.
- Short creation needs at least 45 seconds for three non-overlapping 15-second windows. Wait for source indexing to finish before saving Shorts.
- A draft is based on a specific saved version. If another edit changes that version, propose a fresh draft.
- Missing FFmpeg/Python: add them to PATH or configure FFMPEG_PATH, FFPROBE_PATH, and PYTHON_PATH.

See [architecture](docs/ARCHITECTURE.md), [API](docs/API.md), [benchmarks](docs/BENCHMARKS.md), and [progress](docs/PROGRESS.md). Full requested scope is preserved in docs/SPECIFICATION.txt. Browser preview approximates final rendering; FFmpeg output is authoritative. Remote CI and real-provider creative quality must be verified before production claims.

## Testing versus real AI

Unit/integration tests explicitly select mocks and synthetic provider responses. To deliberately run an offline demo, set all three provider variables to `mock`; this is not real AI. Live evaluation uses `.env` via `pnpm eval:live`. It checks synthetic evaluation inputs against the real planner and reports failures; it does not certify video quality. Groq speech and vision require a separate real-footage check. Model-selected semantic cuts and precise operations are schema validated, bounded by actual footage, and subject to locks and undo. Shorts require explicit model-selected source windows; live AI does not fall back to heuristic highlight selection. Existing deterministic silence detection, caption timing, FFmpeg rendering, and timeline validation remain ordinary media-processing tools.

## Reliability and evaluation

Ingest treats probe, proxy, and audio as required. Transcription, vision, waveform, scene, embedding, and summary failures remain warnings on an otherwise editable asset; the library offers retry for an individual stage. Asset capabilities tell the UI and agent which edits have enough analysis data. The worker stores stage state in Mongo and uses BullMQ for retryable work.

Provider requests use bounded retries for transient failures and rate limits, honor `Retry-After`, avoid retrying authentication/request errors, and open a process-local circuit after repeated failed requests. Provider concurrency is also process-local and configurable with `PROVIDER_PROJECT_CONCURRENCY`; multiple API/worker processes do not share a global semaphore. No automatic backup provider is enabled. `pnpm run doctor` probes configured planner, speech, and vision providers; these probes submit short health-check requests when credentials/configuration are available.

The planner accepts a strict typed command catalog, validates operations against the timeline engine, and makes at most two repair calls after the first invalid response. Invalid attempts are retained in Mongo `agent_failures`; `pnpm eval:failures` exports sanitized review drafts that can be curated into `fixtures/eval/agent-cases.json`. The offline `pnpm eval` suite has 61 deterministic cases and does not establish live model quality. Use `pnpm eval:live` only when a real provider is configured; it may incur provider charges. Experimental autonomous semantic edits are off by default; set `CUTLINE_EXPERIMENTAL_AUTONOMOUS_EDITS=true` on the server to enable them. Basic typed edit commands remain available.

Draft review supports rejecting individual operations, automatically dropping dependent operations, showing removed-clip ghosts, and requesting an authoritative low-resolution render of the affected range. Starting a new draft cancels a pending preview render. The editor currently holds manual timeline edits while a draft is active so its base sequence cannot silently become stale; finish or reject that draft before editing manually. Integration suites that require Docker services are separate from the default unit/coverage command.
