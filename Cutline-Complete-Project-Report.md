# Cutline — Complete Project Report

**Prepared:** 15 December 2026  
**Repository reviewed:** local Cutline monorepo  
**Purpose:** explain the product, features, implementation, technology, operating model, verification evidence, and known limitations.

> **How to read this report.** “Implemented/documented” describes behavior represented in the source and project documentation. “Repository-reported verification” refers to checks recorded in the project’s progress and gap documents; those historic results were not rerun as part of preparing this report. “Observed live” refers only to the feature checks summarized in this report. Provider-dependent behavior can vary with credentials, model availability, quotas, and network access.

## 1. Executive summary

Cutline is a local-first, browser-based video editor whose central idea is to turn a written editing request into changes on a normal, editable timeline. The timeline—not an AI-generated video file—is the source of truth. Users can upload media, edit tracks, review proposed AI changes, accept or reject a draft, preserve versions, and render MP4 output.

The repository is a pnpm monorepo. The browser uses React and Vite; the API uses Fastify; persistent state uses MongoDB; background work uses Redis and BullMQ; object media is stored in private MinIO/S3-compatible storage; FFmpeg/ffprobe handle media processing and rendering; Qdrant stores local-hash vectors; and Python provides optional faster-whisper speech recognition. Groq is the documented default external provider for planning, speech recognition, and visual analysis. Local mocks and offline Whisper are alternative modes, with distinct fidelity and operational tradeoffs.

This is a functional development/local application, not a production-hosted editing service. The project documentation records substantial automated checks and an offline creative demo. During the live check summarized here, a basic AI trim draft, commit, and 540p render worked. A more complex multi-Short prompt did not produce a draft, and visual analysis failed with HTTP 401 on the checked test project. These observations are bounded to that run and configuration.

## 2. What the product is for

Cutline is aimed at a creator who has source recordings and wants to describe an edit in everyday language while retaining control over the result. The intended flow is:

1. Create an account and project, then upload source footage.
2. Let background jobs probe and index the media and make an editing proxy.
3. Place clips on a multi-track timeline and make manual edits.
4. Ask the editing agent for a change in natural language.
5. Review the plan, proposed timeline operations, diff, and optional draft render.
6. Commit or reject the draft; committed work participates in project history.
7. Export a rendered MP4 and/or caption sidecars.

Original uploads are retained separately from derived media. Editing is intended to be non-destructive: the renderer uses the source media, while the browser uses proxies for responsive preview.

## 3. Feature inventory

| Feature area          | What it provides                                                                                                                                                     | Important boundary                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accounts and projects | Email/password accounts, isolated project ownership, project list/create/update/delete behavior                                                                      | Local development auth and infrastructure are provided; production identity/deployment hardening is not                                                |
| Resumable upload      | Multipart direct-to-storage upload, checksums, concurrent parts, browser-persisted resume state, recoverable upload records                                          | Defaults documented as 20 GB/file and 100 GB retained originals per owner; lifecycle behavior depends on storage backend                               |
| Media indexing        | Probe, proxy, audio derivatives, waveform, thumbnail sprite, scene cuts, transcript, silence ranges, visual descriptions, summaries and vector records               | Some providers/modes return no inference; sprites and vision sampling are bounded; mock and canned fixture data must not be mistaken for real analysis |
| Timeline editor       | Video/B-roll/audio/music/caption tracks; insert, trim, split, move, ripple-delete, clip properties, markers, captions, track controls and keyboard/history workflows | Browser preview approximates final FFmpeg output; some advanced editing and interaction polish is incomplete                                           |
| Undo and versions     | Append-only operation history, undo/redo, named versions, restore as a new history action                                                                            | History compaction is out of scope; inverse snapshots consume extra storage                                                                            |
| AI edit agent         | Prompt-to-plan, typed action selection, deterministic tools, validation, diff, draft, accept/reject/cancel                                                           | Intent selection and operation support are bounded; provider success and semantic quality depend on configured models and footage                      |
| Shorts                | Proposed source windows can be reviewed and saved as independent vertical projects                                                                                   | Source windows must meet duration and indexing constraints; center crop is a fallback without face tracking                                            |
| Captions and exports  | Word-timed captions, styled render captions, SRT/VTT sidecars, MP4 render presets                                                                                    | Sidecars do not preserve rendered ASS styling; caption creation depends on transcript availability                                                     |
| Rendering             | Background FFmpeg jobs, segment caching, draft preview, progress/status, cancellation and signed download                                                            | Renderer output is authoritative; capacity/latency is machine-dependent and production-scale behavior is not established                               |
| Diagnostics           | Health/readiness, metrics, tracing hooks, per-project ingest/render diagnostics and benchmark scripts                                                                | External collector integration and production monitoring deployment are not complete                                                                   |

### Timeline mechanics

Time is stored as integer ticks at **705,600,000 ticks per second**, with rational frame rates. Typed operations are applied through a shared timeline engine. The engine and API validate constraints such as source bounds, frame alignment, track compatibility, locks, protected clips, and overlap rules. A group of operations is atomic. The server uses optimistic sequence numbers: stale edits return a conflict rather than silently overwriting a newer timeline. Undo, redo, version restore, manual changes, and accepted agent edits all use the operation history.

### Ingest and analysis stages

Media jobs are durable and asynchronous. The worker records stage state and derived object keys so completed work can be preserved across retries. The documented stages include probing, proxy generation, audio extraction, waveform/thumbnail generation, scene detection, visual analysis, transcript creation, diarization fallback, silence detection, embeddings, and summaries. Proxy availability is intended to allow editing to begin while other analysis continues.

### Agent and AI workflow

The planner returns a constrained set of typed intents. Deterministic code turns supported intents into timeline operations, then the engine validates those operations. The result is a reviewable draft, separate from saved history until accepted. Model or media text is treated as untrusted data. Budgets and retry/repair attempts are bounded. The planner is not an unrestricted editor: unsupported requests may be declined, and deterministic tools only implement the supported operations.

### Export and rendering

The render graph compiles a validated timeline into FFmpeg work. Video can be split into cacheable segments; audio is processed as a continuous mix. Documented output choices include a draft 540p preview, a YouTube 1080p export, and a 1080×1920 vertical Shorts export. Captions can be rendered with timed ASS styling. MP4 output is assembled and stored for download. SRT/VTT exports carry text and timestamps, not ASS styling.

## 4. Technology stack

| Layer                   | Technology                                                                                  | Role in this project                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Workspace/build         | pnpm workspaces, Node.js, TypeScript                                                        | Monorepo package management, scripts and shared typed code                                                         |
| Web client              | React 19, React DOM, Vite 7                                                                 | Browser editor, project/library UI, timeline and development server                                                |
| Timeline execution      | TypeScript pure package, Comlink, Web Worker                                                | Shared deterministic timeline operations off the UI thread                                                         |
| API                     | Fastify 5, TypeScript, Zod                                                                  | HTTP API, validation, auth/session handling, WebSockets and dependency checks                                      |
| Authentication/security | Argon2, HTTP-only SameSite cookies, CSRF token and Origin checks, Fastify Helmet/rate-limit | Password hashing and request protections for local application routes                                              |
| Database                | MongoDB 7 replica set                                                                       | Users, projects, asset metadata, stage state, transcripts/scenes, operation log, versions, runs and renders        |
| Queue/events            | Redis 7, BullMQ 5, WebSockets                                                               | Durable background work, job retries, status/event delivery and worker coordination                                |
| Media object storage    | MinIO with S3 API and AWS SDK v3                                                            | Private originals, proxies, derived media and completed renders                                                    |
| Vector store            | Qdrant                                                                                      | Project-scoped vector records; current embeddings are explicitly local-hash vectors, not semantic model embeddings |
| Media tools             | FFmpeg and ffprobe                                                                          | Probe, proxy/audio/waveform/sprite processing and authoritative MP4 rendering                                      |
| Optional ML             | Python 3.12, faster-whisper, PyAV                                                           | Local offline speech recognition and word timestamp generation                                                     |
| Hosted AI               | Groq-compatible chat/speech APIs; configurable compatible provider adapters                 | Planner, speech transcription and bounded vision analysis                                                          |
| Validation/tests        | Vitest, fast-check, Playwright, ESLint, TypeScript, Prettier                                | Unit/property tests, browser workflows, lint, type and format checks                                               |
| Operations              | OpenTelemetry hooks, Prometheus metrics, project diagnostics                                | Trace propagation and operational measurements; OTLP export is opt-in                                              |

The main packages are `schema` (types and validation), `timeline-engine` (pure timeline operations), `render-graph` (render plan/FFmpeg arguments), `agent` (planner and tools), `storage` (S3 helpers), `queue` (BullMQ definitions), and `observability` (logging, metrics and tracing).

## 5. System architecture and data flow

```text
React/Vite browser
   ├── HTTP + authenticated WebSocket ──> Fastify API
   ├── multipart signed uploads ────────> private MinIO/S3
   └── shared timeline engine in Web Worker

Fastify API ──> MongoDB (project state, history, jobs' metadata)
            ├─> Redis/BullMQ ──> media and render workers
            └─> Qdrant (local-hash vectors)

Media/render workers ──> FFmpeg/ffprobe ──> derived files/render segments
                   ├──> optional Python faster-whisper process
                   ├──> optional Groq/compatible AI provider
                   └──> MinIO/S3
```

The Compose development stack publishes loopback services: API **4000**, web **5173**, MongoDB **27018** on the host, Redis **6379**, MinIO **9000** and its console **9001**, and Qdrant **6333**. The Mongo port avoids a documented host conflict on 27017. `pnpm dev` launches the local application processes; Docker Compose supplies infrastructure. The README recommends Node >=22.12, pnpm 11.25.0, Python 3.12, Docker Desktop with Linux containers, and FFmpeg/ffprobe.

## 6. Data, security, and privacy model

- Project/media/API routes are scoped to the authenticated owner.
- Original and derived files use private object storage; the browser receives expiring signed URLs where needed.
- Upload parts are checksummed, and filenames are not used as filesystem paths or shell fragments.
- API mutations are protected with CSRF and Origin checks; passwords are hashed with Argon2.
- Media is processed locally by the worker unless an external AI provider is configured and invoked.
- With Groq or another hosted provider, audio, bounded project context, or sampled video frames may leave the machine for analysis. The server-side key should remain out of browser variables and source control.
- Development Compose credentials and demo accounts are for local use and are not production secrets.
- A production deployment would need HTTPS/ingress controls, managed secrets, backup/restore procedures, quotas, resource limits, and security/capacity review.

## 7. Limitations and incomplete areas

### AI, analysis, and content quality

- Real-provider quality, cost, and latency are not established by synthetic-provider tests. Models can return invalid or unsupported outputs, hit rate limits, or reject credentials.
- Planner behavior uses typed intent selection and deterministic tools rather than a fully open-ended tool-calling loop. Highlight/chapter ranking includes heuristics; context is bounded and may be sampled.
- Vision samples at most a bounded number of frames, commonly one per selected scene, so the description can miss events between frames. Token allowances are estimates rather than provider billing; separate vision USD accounting is absent.
- Diarization is a single-speaker fallback. Summaries are extractive. Qdrant vectors are local-hash features, not semantic embeddings.
- Local Whisper is optional and requires Python dependencies/model weights. Mock ASR returns no recognized words. Seeded synthetic fixtures can contain canned transcripts that are not speech recognition.
- Five-minute Groq transcription chunks may split words at boundaries; reconciliation remains a documented gap.
- There is no external stock-media download adapter or generated-video provider in the implemented workflow.

### Editing and rendering

- Browser preview uses proxies, WebAudio, and canvas and can differ from final FFmpeg timing, crop, fades, effects, and audio. Use the server draft render to inspect authoritative output.
- Vertical reframing uses a center-crop fallback. Face/person tracking, smoothed reframing keyframes, and two-speaker layouts are absent.
- Advanced audio work remains incomplete: de-clicking, automatic J/L cuts/crossfades, measured two-pass normalization, and richer transitions are not claimed.
- Some editor review polish remains incomplete, including removed-clip ghosts and fully visual per-operation rejection. Transcript-dependent snapping only has the currently loaded transcript.
- Sprites are bounded to a limited number of sampled frames. SRT/VTT do not retain styled ASS caption presentation.

### Scale, operations, and deployment

- Long ASR chunks currently run with two local Python threads in one durable stage, not as independent distributed queue jobs. The Python long-lived worker entry point is a placeholder; the Node worker launches isolated subprocesses.
- Render benchmark scaling is a single-machine process comparison, not multi-host capacity testing. The long-ingest benchmark uses low-complexity synthetic video and mocked ASR/vision, not a three-hour real transcription workload.
- Mongo history is append-only with trusted full-state inverse snapshots; automatic compaction is out of scope and snapshots use additional storage.
- MinIO does not implement the requested incomplete multipart lifecycle policy here; worker maintenance performs cleanup. Production S3 backends need their own lifecycle configuration.
- Worker container/font packaging and production deployment have not been fully exercised. External OTLP/Grafana verification and remote CI are not established in the checked repository docs.
- This local Compose setup is not a production deployment. It does not by itself provide production TLS, backups, high availability, or demonstrated multi-tenant capacity.

The authoritative itemized gaps are in [`docs/KNOWN_GAPS.md`](docs/KNOWN_GAPS.md), with architecture details in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## 8. Verification and evidence

### Repository-reported checks (historical documentation)

`docs/PROGRESS.md` records the following as locally passed at the time it was written: 65 unit/property/eval tests with 87.1% overall line coverage; 12 render tests; six persistence/security integration tests; six asynchronous agent integration tests; three upload/vision/render integration tests; an 18-prompt offline evaluation suite; and manual plus creative browser workflows. It also records a local dependency audit without known vulnerabilities. These are reported project results, not freshly rerun by this report-writing task. Remote CI and real-provider creative quality are explicitly not claimed.

`docs/BENCHMARKS.md` records timeline worker round trips of 7.30 ms for 500 operations and 10.30 ms for 2,000 operations on one Windows laptop/browser setup. A 60-second synthetic 540p render benchmark records 7.5–11 seconds wall time across 1/2/4/8 local processes, depending on configuration. The three-hour synthetic 320×180, 1 fps ingest benchmark reports 951 seconds total and 400 seconds to first proxy, with ASR and vision mocked. These are reproducible local measurements, not service-level guarantees or production capacity claims.

### Live feature check summarized for this report

- A simple prompt to trim the demo’s main clip from 90 seconds to 30 seconds returned a reviewable AI draft. Validation passed; one clip was trimmed; no clip removal was proposed.
- The accepted edit was committed and the saved project version advanced to version 2.
- A 540p render completed with two of two video segments and became downloadable.
- A harder prompt requesting three independent vertical Shorts from an original 90-second source did not complete. An attempt failed validation because highlight windows were not contained in the edited primary clip; a subsequent response included an unrecognized `caption` field; another attempt was stopped by provider HTTP 429 rate limiting. No Shorts draft was committed in that check.
- A separate generated 90-second test upload completed most indexing stages, including proxy, audio, waveform, scenes, transcript, diarization and silence analysis. Visual analysis first had a worker source-path problem, which was fixed during the session, and then failed with provider HTTP 401. The UI exposed stage error detail after a UI change. This establishes a credential/provider issue in that run, not that vision is universally unavailable.
- On the separate feature-check project, manual playback, timeline insert, split/undo, marker add/delete, named version, 540p MP4, SRT and VTT export were exercised. AI caption proposal was unavailable because the uploaded asset remained failed after the vision error.

The root web build was recorded as successful in the same session. No complete automated suite was rerun for this report.

## 9. Running the project locally

1. Install the documented Node/pnpm/Python/Docker/FFmpeg prerequisites.
2. Configure `.env` from `.env.example`. Set a server-side `GROQ_API_KEY` for the documented default Groq modes, or explicitly select another supported provider. Do not put provider keys in `VITE_` variables.
3. From the repository root, start infrastructure and the application:

```powershell
pnpm.cmd install
docker compose up -d
pnpm.cmd run doctor
pnpm.cmd dev
```

4. Open [http://localhost:5173](http://localhost:5173). Register or create the local demo workspace with `pnpm.cmd seed` in another terminal. Demo account credentials are documented in the README and intended only for local development.
5. For offline Whisper, install `apps/worker-ml/requirements.txt`, set `ASR_PROVIDER=faster-whisper`, and restart the app. The first model use can download weights.

Useful checks documented by the project include `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm test:media`, `pnpm test:render`, `pnpm test:agent`, `pnpm eval`, `pnpm test:e2e`, and `pnpm build`. Run environment-dependent suites only with their required Docker services, workers, fixtures and provider configuration.

## 10. Repository guide

| Path                                         | Contents                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| `apps/web`                                   | React/Vite editor and UI components                                          |
| `apps/api`                                   | Fastify API, routes, authentication and integration tests                    |
| `apps/worker-media`                          | BullMQ ingest/render processing and provider adapters                        |
| `apps/worker-ml`                             | Python speech-recognition process and dependencies                           |
| `packages/schema`                            | Shared Zod schemas and domain types                                          |
| `packages/timeline-engine`                   | Timeline operations, validation, time and diff logic                         |
| `packages/render-graph`                      | Render planning and FFmpeg graph/compiler                                    |
| `packages/agent`                             | Planner, tools, provider logic and evaluations                               |
| `packages/storage`, `queue`, `observability` | Storage, background job contracts and operational helpers                    |
| `infra`                                      | Local Docker Compose and build configuration                                 |
| `scripts`, `fixtures`, `tests`               | Development, seed, benchmark and automated-test support                      |
| `docs`                                       | Architecture, API, known gaps, progress, specification and benchmark records |

## 11. Overall assessment

Cutline has a coherent local-first architecture and an unusually explicit separation between deterministic timeline/render logic and probabilistic AI analysis. Its strongest product property is reviewability: proposed AI edits use the same validated timeline/history path as manual edits. The local codebase also documents resumable background work, test fixtures and measured performance rather than presenting AI output as guaranteed.

The primary practical risks are provider-dependent analysis and planner reliability, the gap between browser preview and final rendering, single-machine/local infrastructure assumptions, and the unfinished production deployment and scaling work. For a user evaluating it today, the most reliable workflow is to upload representative footage, confirm indexing stages, use simple prompts first, review every draft, and treat the FFmpeg render as the final check. Complex Shorts and visual-analysis workflows should be considered unverified until they succeed with the intended provider credentials and real footage.

## Source documents

- [`README.md`](README.md)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/API.md`](docs/API.md)
- [`docs/KNOWN_GAPS.md`](docs/KNOWN_GAPS.md)
- [`docs/PROGRESS.md`](docs/PROGRESS.md)
- [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md)
- [`docs/SPECIFICATION.txt`](docs/SPECIFICATION.txt)
