# Progress and resume guide

## Current state

Cutline now provides local accounts/projects, resumable private uploads, durable indexing, a manual multitrack editor, reversible agent drafts, licensed project-library B-roll/music, captions, independent Short projects, final MP4 exports, diagnostics and measured benchmarks. README.md contains current startup and demo instructions.

The original reliability work is organized into six phases in docs/RELIABILITY_PLAN.md. All six implementation cores are now present: optional ingest capabilities, shared provider handling, bounded planner repair, typed commands, 61 offline evaluation cases, and draft operation review/render previews. The final verification status is recorded in the reliability plan and the turn summary; Docker-backed integration, browser, live provider and production checks remain distinct from the unit/coverage and offline evaluation gates. Broader product limitations are itemized in KNOWN_GAPS.md.

## Latest checks

- Doctor passes Node, Docker engine, FFmpeg, ffprobe, Python, Mongo, Redis, storage and Qdrant.
- 65 unit/property/eval tests pass; measured line coverage 87.1% overall, 99.24% timeline-engine and 95.41% render-graph.
- 12 real/golden render tests pass, including rotated phone metadata, still images, VFR, 44.1 kHz audio, silent output, Unicode captions, contiguous frames and A/V streams/duration.
- Six real persistence/security integration tests, six real asynchronous agent integration tests and three upload/vision/render integration tests pass.
- The 18-prompt offline evaluation suite passes. Real-provider quality is not inferred from this.
- Runtime dependency audit reports no known vulnerabilities after the tracing package patch.
- Both final browser workflows pass: manual editing and the complete creative demo, including actual playback in every saved Short and four MP4 downloads.

## Start / demo

```powershell
pnpm.cmd install
docker compose up -d
pnpm.cmd run doctor
pnpm.cmd dev
```

Open http://localhost:5173. In a second terminal run pnpm.cmd seed. Sign in with demo@cutline.local / cutline-demo-local and open the synthetic creative demo. Upload your own recording for real media; enable ASR_PROVIDER=faster-whisper in .env for actual speech recognition. See README.md and .env.example.

## Verify

```text
pnpm lint
pnpm typecheck
pnpm format:check
pnpm test:coverage
pnpm build
pnpm test:integration
pnpm test:agent
pnpm test:media
pnpm test:render
pnpm eval
pnpm test:e2e
pnpm audit --prod --audit-level moderate
```

Run dev workers and seed before the creative browser test. Test cleanup drops only uniquely named test databases and isolated queue prefixes. It never drops the user database. Benchmarks use separate databases/processes and preserve actual measurements in docs/BENCHMARKS.md.

## Local Docker recovery on 2026-10-26

Docker Desktop initially failed on inaccessible Windows AF_UNIX runtime endpoints. Its run directory and the verified single-empty-socket docker-secrets-engine directory were renamed to dated backups; settings-store.json was backed up and optional EnableDockerAI set false. No Docker data VHDX, images, containers, volumes or media were reset. The user reopened Docker Desktop; Compose and doctor then passed. Backups remain outside the project and should not be deleted by project cleanup.

## Remaining acceptance

Use KNOWN_GAPS.md as the authoritative incomplete list. Do not claim the original full specification, real-provider creative acceptance, production capacity or remote CI is complete. Architecture and API docs describe implemented behavior, and the specification remains preserved in SPECIFICATION.txt.
