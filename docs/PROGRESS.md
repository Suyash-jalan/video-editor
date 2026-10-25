# Progress and resume guide

## Current state

Phase 5 core now passes offline and live-local tests: 18 supported prompt evals,
transcript-injection refusal, protected-clip validation, draft/plan/diff UI,
commit/reject/cancel, one-group undo/redo, run/project budget caps, provider caching,
and recovery after an interrupted API planner. Five real Mongo/Redis agent
integration tests pass. Offline provider is explicitly labeled; compatible-provider
protocol is tested against a local synthetic server, not a paid/live model. Phase 6
creative tools remain to implement. The browser flow now also passes agent draft,
commit, undo/redo, export and MP4 download. 60 unit/property/eval tests pass;
overall measured line coverage is >88%, with >99% on engine and render-graph.

Phase 4 core passes: deterministic render plans/FFmpeg args, golden snapshots,
parallel video segments with content-addressed cache, continuous audio mix,
ASS burn-in, concat/mux, three presets, cancellation and signed downloads. Actual
FFmpeg smoke test verifies 180 contiguous frames / six seconds, A/V start alignment,
and Unicode/hostile caption handling. Real queued integration confirms that editing
the second clip reuses the first segment and re-renders only the changed segment;
cancel remains canceled and cannot download. Render-graph coverage >99% lines and
95% branches. Phase 5 agent implementation is next.

Phase 3 core acceptance now passes locally: real manual-edit Playwright test
(upload, insert, split, undo/redo, named restore, proxy playback) and the production
Comlink worker benchmark both pass. 500/2,000 mixed ops took about 7.3/10.3 ms in
the measured run, with no observed main-thread long tasks during those intervals.
See BENCHMARKS.md for dataset/hardware/scope. Phase 4 rendering is next.

Phase 0 and Phase 1 pass local acceptance checks. Phase 2's core acceptance checks
now pass: resumable/checksummed uploads, actual FFmpeg indexing, visible media and
transcript panels, private proxy playback, and working local faster-whisper.
Phase 3 (manual timeline editor) is next. The product is not finished: render,
agent, creative tools and hardening remain unimplemented. See KNOWN_GAPS.md.
No remote CI execution has been claimed; no Git remote is configured.

- [x] Phase 0: local foundations and diagnostics
- [x] Phase 1: complete operation engine and transactional persistence
- [x] Phase 2: upload/indexing core acceptance (documented limitations remain)
- [x] Phase 3: manual editing core, playback, worker benchmark and E2E
- [x] Phase 4: export core and local acceptance tests
- [x] Phase 5: transcript-driven draft/commit core and offline evals
- [ ] Phase 6: multimodal tools
- [ ] Phase 7: hardening and measured benchmarks

## Run

Install Node >=22.12, pnpm 11.25.0, Docker Desktop Linux containers, Python 3.12,
and FFmpeg/ffprobe. Start Docker Desktop. From the repository root:

```sh
pnpm install
docker compose up -d
pnpm run doctor
pnpm dev
```

Open http://localhost:5173. Create a local account (password >=12 characters), create
a project and upload video/audio/image media. Select an asset for proxy playback
and transcript inspection. Selecting the same file after interruption resumes its
missing parts; browser IndexedDB stores upload IDs and fingerprints.
Mongo uses port 27018; port 27017 belongs to another host service. MinIO builds from
pinned upstream source on first startup. Do not reset Docker data or alter unrelated
services. Global pnpm is installed; pnpm.cmd works around PowerShell script policy.

Default ASR/vision providers are explicitly labeled mocks. Mock ASR returns no
invented speech. For actual CPU transcription, install requirements in a Python
3.12 .venv and set ASR_PROVIDER=faster-whisper in .env; pnpm dev detects .venv.
ASR_MODEL defaults to tiny and downloads weights once. Restart pnpm dev after env
changes. Local Whisper was verified on generated speech with actual word timestamps.

## Verified on 2026-10-25 (Asia/Calcutta)

Phase 0: doctor passes Node/Docker/FFmpeg/ffprobe/Python/Mongo/Redis/storage/Qdrant.
Web/API startup and generated H.264/AAC fixtures verified. Phase 1: 23 unit/property
tests and six real Mongo HTTP integration tests pass; engine coverage >99% lines,

> 95% branches. Includes 409 conflicts, exact undo/redo, named restores, snapshot
> replay, Argon2 sessions, CSRF, and owner isolation.
> Phase 2: real MinIO rejects corrupted parts, retains a completed part across API
> restart, rejects premature completion, and finishes an actual FFmpeg stage DAG.
> Proxy signed download works; scene boundary is detected. Browser account/project/
> upload screens were exercised with synthetic test data. Local faster-whisper
> recognized generated speech. Lint/typecheck/web build and persistence regressions
> pass. Full screenshot/preview QA and additional coverage checks are in progress.

## Test commands

- pnpm lint; pnpm typecheck; pnpm format:check; pnpm test:coverage; pnpm build
- pnpm test:integration (real Mongo replica set; isolated test database)
- pnpm fixtures; pnpm test:media (real Mongo/Redis/MinIO/Qdrant/FFmpeg)
- pnpm run doctor; docker compose config --quiet
- pnpm audit --prod --audit-level high

Integration cleanup drops only uniquely named test databases, never cutline or
unrelated host databases. Media tests use a unique Redis queue prefix.

## Next work

Complete current checks and commit Phase 2. Then implement the manual editor using
the existing engine in a Web Worker and all editing/history endpoints. Keep gates
honest; original specification is in SPECIFICATION.txt. Each source TODO must have
a KNOWN_GAPS entry. Use conventional commits and update this file after each phase.
