# Cutline — Project Analysis Report

**Generated:** 2026-12-15  
**Purpose:** Complete technical and functional overview so that any AI agent can analyze what has been built.  
**Repository root:** `C:\Users\suyash\OneDrive\Desktop\ai video project`

---

## 1. Project Overview

### Product one-liner

Cutline is a **local-first video editor** where the user describes an edit in plain English, but the AI produces **real, editable, reversible timeline operations** rather than a black-box MP4. The user uploads raw footage, edits manually on a multitrack timeline, reviews an AI-generated draft as a diff, commits or rejects it, and exports real MP4s via FFmpeg. Original media is never modified — everything renders from originals using proxies in the editor.

### Core product loop

1. Upload media (resumable multipart to private MinIO storage).
2. Ingest & index (probe, proxy, waveform/thumbnails, ASR word timestamps, scenes, vision captions, embeddings).
3. Edit manually or with an AI prompt → plan → validated timeline ops → draft diff.
4. Commit or reject the draft; undo/redo any agent action as one group.
5. Export MP4 (YouTube 1080p, Shorts 1080×1920, draft 540p) via a cached, segment-parallel render pipeline.

### Guiding principles (P1–P7)

- **P1** Timeline is the source of truth. AI never produces pixels; it only produces validated timeline ops. Rendering is a pure function of (timeline, assets).
- **P2** Non-destructive. Original media is never modified; renders read originals.
- **P3** Every change is an invertible op. Manual and AI edits share the op log and undo. One agent action = one undoable group.
- **P4** Preview before commit. Agent edits apply to a draft copy first, shown as a diff, then committed or rejected by the user.
- **P5** Asynchronous and resumable by default. Uploads, indexing, rendering survive restarts and retries (idempotent jobs).
- **P6** Honest and measurable. Performance claims backed by benchmark scripts in the repo.
- **P7** Deterministic core, probabilistic edges. Timeline engine/validator/renderer are deterministic and heavily tested; only planner/analysis models are probabilistic, and their outputs are always schema-validated.

---

## 2. Repository Layout (pnpm monorepo)

```
apps/
  web/            React editor + timeline Web Worker (Vite, :5173)
  api/            Fastify API + WebSocket gateway (:4000)
  worker-media/   Node BullMQ workers: ingest, proxy, render, audio (+ FFmpeg)
  worker-ml/      Python workers: ASR, diarization, scenes, vision, faces, embeddings
packages/
  schema          Zod schemas + TS types: timeline, ops, API, WS events, agent plan
  timeline-engine PURE TS: apply(op), invert(op), validate(), diff(), time utils
  render-graph    PURE TS: timeline -> render plan -> FFmpeg args; golden-tested
  agent           planner, tools, validators, prompts, eval harness, LLM providers
  storage         S3 client wrapper, multipart helpers, signed URLs
  queue           BullMQ queue/job definitions, typed payloads, idempotency helpers
  observability   logger, metrics, tracing helpers
infra/
  docker-compose.yml   Mongo(rs), Redis, MinIO, Qdrant (+ optional grafana/prometheus/otel)
  docker/              Dockerfiles (MinIO built from pinned upstream source)
scripts/            seed, fixtures, benchmarks, dev helpers, doctor, eval
fixtures/           generated test media + golden files
docs/               ARCHITECTURE.md, API.md, BENCHMARKS.md, DECISIONS.md,
                    EVALS.md, KNOWN_GAPS.md, PROGRESS.md, SPECIFICATION.txt
```

### Key tech choices

- **Monorepo:** pnpm workspaces, TypeScript, Node >=22.12, pnpm 11.25.0
- **Web:** React + Vite, Comlink Web Worker for the timeline engine
- **API:** Fastify, cookie sessions, MongoDB, Redis/BullMQ, MinIO (S3), Qdrant
- **Media:** FFmpeg/ffprobe (H.264/AAC, libass captions, concat demuxer)
- **ML:** Python faster-whisper ASR (isolated subprocess), local-hash vector embeddings
- **Time model:** Integer ticks, `TICKS_PER_SECOND = 705,600,000` (divisible by 24, 25, 30, 50, 60, 24000/1001, 30000/1001, 44100, 48000); no floating-point seconds in the model
- **Default render:** 30 fps, 1920×1080
- **AI:** Groq default for LLM/ASR/vision (`GROQ_API_KEY` required); explicit mock provider for offline/testing; no hardcoded model IDs in code

---

## 3. Architecture & Data Flow

```
Web[React editor + timeline Web Worker] --> API[Fastify + cookie sessions]
API --> Mongo[(op log + snapshots + versions)]
API --> Redis[(Redis / BullMQ)]
Web --> S3[(Private MinIO uploads)]
Redis --> Workers[Media / render workers]
Workers --> FFmpeg[FFmpeg + isolated Python ASR]
Workers --> S3
Workers --> Qdrant[(Qdrant vector store)]
```

### Services & ports (docker-compose, loopback-bound)

| Service | Host port | Notes                                                      |
| ------- | --------- | ---------------------------------------------------------- |
| API     | 4000      | Fastify + WS gateway                                       |
| Web     | 5173      | Vite dev server, strictPort                                |
| Mongo   | 27018     | Single-node replica set rs0 (avoids host 27017 conflict)   |
| Redis   | 6379      | BullMQ + AOF persistence                                   |
| MinIO   | 9000      | Private bucket, built from upstream source                 |
| Qdrant  | 6333      | Vector store (local-hash vectors, not semantic embeddings) |

### Data model highlights

- `Project {id, ownerId, name, fps, width, height, createdAt, updatedAt, headVersion}`
- `Asset {id, projectId, kind, storageKey, proxyKey?, durationTicks, source, license?, checksum, meta}`
- `Timeline {id, projectId, version, tracks[], markers[], captions[]}`
- `Track {id, kind, name, order, muted, locked, gainDb}` (video/broll/audio/music/caption)
- `Clip {id, trackId, assetId, startTicks, inTicks, outTicks, speed, volumeDb, fades, transform, effects, meta:{origin:'user'\|'agent'}}`
- `CaptionSegment {id, startTicks, endTicks, words[], style}`

### Op system (P3)

Required op types: `addTrack, removeTrack, updateTrack, insertClip, deleteClip, splitClip, trimClip, moveClip, rippleDelete, setClipProps, addCaptionSegments, updateCaptionSegment, removeCaptionSegments, setCaptionStyle, addMarker, removeMarker, setProjectSettings`.

- `apply(timeline, op) -> {timeline, inverse, changed}` — pure, immutable
- `applyGroup`, `validate(timeline, assets)`, `diff(before, after)`
- Inverse restores exact prior state (property-tested). Append-only opLog with optimistic concurrency (409 on stale baseSeq). Snapshot every 200 ops + on named versions. Undo/redo appends inverse groups (never deletes history).

### Render pipeline (render-graph)

1. Compile timeline (at a seq) into a deterministic `RenderPlan` → ordered segments with golden-file FFmpeg-arg tests.
2. Segment render in parallel across workers from originals (accurate seeking, transforms, B-roll overlays, libass captions, fades), fixed GOP intermediates.
3. Segment cache keyed by hash of clip subgraph + asset checksums + preset + engine version.
4. Audio rendered as one continuous mix (gain, ducking, fades, loudnorm), then muxed with concatenated video.
5. Concat demuxer (stream copy) + mux + faststart → upload → signed download URL.
6. Presets: `youtube-1080p`, `shorts-1080x1920`, `draft-540p`. H.264/AAC default.

### Agent / AI loop

`queued -> retrieving -> planning -> generating_ops -> validating -> (repair loop ≤3) -> draft_ready -> committed|rejected|failed|canceled`

- Structured Plan (Zod): goal, assumptions, steps, constraints, risks.
- Deterministic tools: `get_timeline_summary`, `search_transcript`, `list_scenes`, `find_silences`, `find_fillers`, `find_repeated_takes`, `find_highlights`, `search_broll`, `analyze_reference`, `propose_ops` (the only mutating tool, creates a draft only).
- Prompt injection defense: media-derived text treated as untrusted, delimited/labeled, ignored as instructions.
- Budgets: per-project and per-run cost caps, token/cost accounting, response caching by input hash.

---

## 4. API Summary

Base: `http://127.0.0.1:4000` (web proxies `/api`). Cookie auth, `X-CSRF-Token` on mutations.

**Auth/projects:** `POST /auth/register|login|logout`, `GET /me`; `GET/POST/GET/PATCH/DELETE /projects[:id]`; `GET /projects/:id/timeline`; `POST /projects/:id/ops` (409 on stale head); `POST /projects/:id/undo|redo`; versions `GET/POST /projects/:id/versions`, restore.

**Media:** resumable multipart upload (`POST /projects/:id/uploads`, 8 MiB parts, 20 GB default max); `GET /uploads/:id` resume; presigned part URLs; `complete`/`abort`; `GET /projects/:id/assets`; `GET /assets/:id`, `proxy-url`, `derived-urls`; `GET /assets/:id/transcript|scenes|search?q=`; `POST /assets/:id/retry`; WebSocket `GET /projects/:id/events` (typed ingest/render/agent/op events).

**Agent:** `POST /projects/:id/agent/runs` {prompt,options} -> 202 {runId}; `GET /agent/runs[:id]`; `POST /agent/runs/:id/commit|reject|cancel`; Shorts `POST /agent/runs/:id/shorts/:shortId/commit|reject`.

**Export/diagnostics:** `POST /projects/:id/renders` {preset,seq,range?,draftRunId?}; `GET /projects/:id/renders`; `GET /renders/:id`; `POST /renders/:id/cancel`; `GET /renders/:id/download-url`; `GET /projects/:id/export-notes?seq=N` (SRT/VTT/license notes); `GET /projects/:id/diagnostics`.

**Health:** `GET /health` (liveness), `GET /ready` (dependency status, 503 when degraded), `GET /metrics` (Prometheus).

---

## 5. Key Design Decisions (docs/DECISIONS.md)

| Decision | Summary                                                                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| D013     | Bounded intent planner + explicit draft commit; MockLLM offline rules; mocks labeled; no default model/base URL for compatible endpoints |
| D012     | Comlink Web Worker runs the pure engine; client draft → commit; 409 reloads state; preview approximate, renderer authoritative           |
| D011     | Durable BullMQ stage graph; idempotent retries; faster-whisper in isolated Python subprocess; mocks explicit and labeled                 |
| D010     | Timeline clips+settings+tracks+captions+markers; rational FPS; frame-snap on commit; state inverses for undo                             |
| D009     | Mongo on loopback 27018 (container 27017) to avoid host port conflict                                                                    |
| D008     | MinIO built from pinned upstream source (Docker Hub image unavailable)                                                                   |
| D005     | Integer ticks bounded by MAX_SAFE_INTEGER with 705,600,000 ticks/sec (~147 days before overflow)                                         |
| D002     | `/health` = process liveness; `/ready` = real dependency status (503 when degraded)                                                      |

Full decision history is in `docs/DECISIONS.md`.

---

## 6. Testing & Verification Results

All checks reported green locally (per `docs/PROGRESS.md`):

| Check                                      | Result                                                                                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm doctor`                              | Passes Node, Docker, FFmpeg, ffprobe, Python, Mongo, Redis, storage, Qdrant                                                                               |
| Unit/property/eval tests                   | 65 pass                                                                                                                                                   |
| Coverage                                   | 87.1% overall; timeline-engine 99.24%; render-graph 95.41%                                                                                                |
| Render tests                               | 12 real/golden pass (rotated phone metadata, still images, VFR, 44.1 kHz audio, silent output, Unicode captions, contiguous frames, A/V streams/duration) |
| Integration tests                          | 6 persistence/security + 6 async agent + 3 upload/vision/render pass                                                                                      |
| Offline eval suite                         | 18/18 prompts pass (mock provider)                                                                                                                        |
| Dependency audit                           | No known vulnerabilities (after tracing package patch)                                                                                                    |
| E2E browser tests                          | Both final workflows pass: manual editing + complete creative demo (actual playback in every saved Short, four MP4 downloads)                             |
| Lint / typecheck / format:check / build    | Green                                                                                                                                                     |
| `pnpm audit --prod --audit-level moderate` | Clean                                                                                                                                                     |

### Benchmarks (measured, not targets)

**Timeline Web Worker** (i5-12500H, 16 logical CPUs, headless Chromium):

- 500 mixed ops: 7.30 ms worker round-trip, 0 ms max main long-task, 0 dropped frames
- 2000 mixed ops: 10.30 ms worker round-trip, 0 ms max main long-task, 0 dropped frames

**Render process scaling** (60-second 540p timeline, 12 segments, single machine):

| Processes | Wall ms | Speedup | Efficiency | Queue p50/p95/p99 | Segment p50/p95/p99 |
| --------- | ------- | ------- | ---------- | ----------------- | ------------------- |
| 1         | 10993   | 1.00    | 1.00       | 3244/5759/5759    | 503/697/697         |
| 2         | 9078    | 1.21    | 0.61       | 1967/3270/3270    | 687/736/736         |
| 4         | 7499    | 1.47    | 0.37       | 1076/2311/2311    | 1069/1235/1235      |
| 8         | 8704    | 1.26    | 0.16       | 18/2178/2178      | 2164/2205/2205      |

**Three-hour async ingest** (10,800 s synthetic 320×180 1-fps + looped TTS, mock ASR/vision):

- Total wall 951.35 s; first proxy usable 400.42 s; busy-job occupancy 72.0%

### Eval sample (mock provider, 18/18 pass)

"Tighten the first 15 seconds" (3 ops, 117 tokens, 12.6 ms), "Remove repeated takes" (1 op, 0.9 ms), "Add captions" (1 op, 2.8 ms), "Make this into 5 seconds" (1 op, 2.4 ms), etc.

---

## 7. Known Gaps & Limitations (docs/KNOWN_GAPS.md)

The local offline editor is functional; **full production readiness and every original-spec item are not claimed**. Real hosted-provider creative quality and remote CI remain unverified.

Key gaps:

- **Real-model quality:** No live-provider quality/cost/latency results; local Whisper tested only on generated speech.
- **Planner:** Typed intent selection + deterministic tools; highlight scoring and chapter grouping are heuristics; no external stock download adapter.
- **Vision:** One bounded frame per selected scene; token reservations are estimates, not provider billing.
- **Reframing:** Center-crop fallback only; face/person tracking, smoothed keyframes, two-speaker layouts absent.
- **Speech/indexing:** Single-speaker fallback, local-hash embeddings, extractive summaries; no pyannote or sentence-transformers; mock ASR returns empty words.
- **Distributed ASR:** 10-minute chunks run in two local Python threads inside one durable stage, not independent distributed queue children.
- **Preview:** Browser playback approximates FFmpeg timing/crop/fades/effects; J steps backward instead of reverse audio; sprites cover only first 100 sampled frames.
- **Editor polish:** Removed-clip ghosts and fully visual per-op rejection interface absent; B-roll rejection replans the action set.
- **Audio:** De-click, automatic J/L cuts/crossfades, measured two-pass normalization, advanced transitions incomplete.
- **Storage lifecycle:** MinIO rejects the requested incomplete-multipart lifecycle action; production S3 backends need backend-specific lifecycle policy.
- **Fixtures:** Cross-platform TTS generation still absent.
- **Benchmarks:** 3-hour input is low-complexity synthetic; render scaling is 1/2/4/8 processes on one machine, not multiple hosts.
- **Observability:** No full external collector/Grafana deployment or live OTLP collector verification.
- **Deployment:** Worker Docker image/font packaging not fully built/exercised; no Git remote so remote CI hasn't run; production HTTPS, credentials, backup/restore, ingress limits, container resource policy remain deployment work.

Groq is now the app default for LLM/ASR/vision (added 2026-10-29); a missing key fails explicitly, mocks selected only explicitly. Live Groq calls not verified without a user-provided API key.

---

## 8. How to Run (Windows)

Prerequisites: Node >=22.12, pnpm 11.25.0, Python 3.12, Docker Desktop (Linux containers), FFmpeg/ffprobe.

```powershell
cd "C:\Users\suyash\OneDrive\Desktop\ai video project"
pnpm.cmd install
docker compose up -d
pnpm.cmd run doctor
```

Copy `.env.example` to `.env` and set `GROQ_API_KEY` (server-side only, never in `VITE_`). Then:

```powershell
pnpm.cmd dev
```

Open http://localhost:5173. Create an account (password ≥12 chars), create a project, upload footage, click **Insert** when the proxy is ready.

Demo (optional, second terminal):

```powershell
pnpm.cmd seed
```

Sign in `demo@cutline.local` / `cutline-demo-local`, open **Cutline creative demo**.

### Verification commands

```
pnpm run doctor          Runtime and service checks
pnpm test:coverage       Unit/property tests and coverage
pnpm test:integration    Real Mongo persistence/auth tests
pnpm test:media          Real upload, ingest, render/cache/cancel tests
pnpm test:render         Golden compiler and actual FFmpeg checks
pnpm test:agent          Real queue, budgets, drafts, Shorts, history tests
pnpm test:e2e            Browser workflows (run seed first)
pnpm eval                Offline prompt assertions (18/18)
pnpm bench:timeline      Timeline worker benchmark
pnpm bench:render        Render scaling benchmark
pnpm lint / typecheck / format:check / build  Source checks and web build
pnpm audit --prod --audit-level moderate
```

Optional real ASR: `python -m venv .venv`, install `apps/worker-ml/requirements.txt`, set `ASR_PROVIDER=faster-whisper`, restart `pnpm dev`.

---

## 9. Module Inventory

**packages/schema** — Zod schemas + TypeScript types for timeline, ops, API, WebSocket events, agent plan. Zero Node/browser-only runtime deps.

**packages/timeline-engine** — Pure TS: `apply`, `invert`, `validate`, `diff`, time utils (`secondsToTicks`, `ticksToSeconds`, `ticksToFrame`, `snapToFrame`). Runs identically in browser, worker thread, and server. ≥90% coverage target.

**packages/render-graph** — Pure TS: timeline → render plan → FFmpeg args. Golden-file tested; real FFmpeg smoke tests on generated media (duration, stream layout, A/V sync ±1 frame, no seam artifacts).

**packages/agent** — Planner, deterministic tools, validators, prompts, eval harness, LLM/ASR/vision provider abstraction (Groq default + mock).

**packages/storage** — S3 client wrapper, multipart helpers, signed URLs; SHA-256 part headers verified.

**packages/queue** — BullMQ queue/job definitions, typed payloads, idempotency helpers.

**packages/observability** — Logger, Prometheus metrics, W3C trace propagation, opt-in OTLP export.

**apps/api** — Fastify API + WebSocket gateway, auth sessions, project/media/agent/render routes, health/ready/metrics.

**apps/web** — React editor: media library, transcript panel, preview player, multitrack timeline (virtualized, Web Worker via Comlink), agent panel, inspector, Shorts, exports. Dark theme, Tailwind design tokens.

**apps/worker-media** — Node BullMQ workers: ingest DAG (probe, proxy, audio, waveform/thumbnails, scenes), render, audio; FFmpeg orchestration.

**apps/worker-ml** — Python: `main.py` (status placeholder), `transcribe.py` (isolated faster-whisper ASR subprocess).

**infra/docker-compose.yml** — Mongo replica set, Redis, MinIO (built from source), Qdrant.

**scripts/** — `dev.mjs`, `doctor.ts`, `seed.ts`, `make-fixtures.mjs`, `test-integration.ts`, `test-media.ts`, `test-render.ts`, `test-agent.ts`, `eval.ts`, `bench/timeline.ts`, `bench/render.ts`, `bench/ingest.ts`.

**docs/** — `ARCHITECTURE.md`, `API.md`, `BENCHMARKS.md`, `DECISIONS.md`, `EVALS.md`, `KNOWN_GAPS.md`, `PROGRESS.md`, `SPECIFICATION.txt`.

---

## 10. Assessment for an AI Agent Analyzing This Project

**What was built:** A complete, locally-run, tested video-editing platform spanning frontend (React timeline editor), API (Fastify), media/ML workers, shared typed packages (schema, timeline engine, render graph, agent, storage, queue, observability), and local infrastructure (Mongo, Redis, MinIO, Qdrant). The core loop — upload, index, manual or AI-driven editing with draft/reject/undo, segment-cached FFmpeg rendering, MP4 export — is implemented and verified.

**State of confidence:** High for the deterministic core (timeline engine, render graph, validation, undo/redo, op log) — heavily unit/property tested with 87–99% coverage in key packages. Moderate-to-low for real-provider creative quality, production deployment, multi-host scaling, and live Groq/AI results — explicitly unverified and cataloged in `KNOWN_GAPS.md`.

**Recommended next steps if continuing development:**

1. Close `KNOWN_GAPS.md` items that matter for the target release (real-footage AI quality check, distributed ASR, face-tracked reframing, storage lifecycle, deployment hardening).
2. Run remote CI (currently impossible — no Git remote configured).
3. Validate live Groq calls with a real API key on representative footage.
4. Production security review (HTTPS, credentials, backup/restore drills, ingress limits, container resource policy).

---

_End of report. Source files: repository root at `C:\Users\suyash\OneDrive\Desktop\ai video project`. Key docs: `README.md`, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/PROGRESS.md`, `docs/KNOWN_GAPS.md`, `docs/DECISIONS.md`, `docs/SPECIFICATION.txt`, `docs/BENCHMARKS.md`, `docs/EVALS.md`._
