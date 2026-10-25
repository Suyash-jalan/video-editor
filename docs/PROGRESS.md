# Progress and resume guide

## Current state

Phase 1 implemented and verified locally: complete typed operation set, portable
timeline engine, exact state inverses, frame snapping, locked/protected clip rules,
asset validation, diffs, Argon2 accounts, cookie sessions/CSRF, owner-scoped project
REST, transactional append-only history, stale-head conflicts, undo/redo, snapshots
after 200 ops, and named versions/restores. Run `pnpm test:integration` against the
Compose replica set. 23 unit/property tests and 6 real Mongo HTTP integration tests
pass. Engine coverage exceeds 99% lines and 95% branches. Phase 2 is next.

Latest verification: Docker services are running; `pnpm run doctor` passed every
check (Node, Docker, FFmpeg, ffprobe, Python, Mongo, Redis, storage, Qdrant).
MinIO source builds succeeded and bootstrap created a private bucket. Mongo uses
host port 27018 because 27017 is occupied by an unrelated service. Global pnpm
11.25.0 is verified. The earlier environmental blockers below are resolved.
Remote CI and browser QA are still unverified; later product phases remain unbuilt.

Docker engine startup was subsequently resolved by the user. Live Compose startup
then revealed that the MinIO Docker Hub image cannot be pulled. Compose now builds
MinIO and mc from pinned upstream source. Build/start verification is in progress.
pnpm was available in the agent runtime but absent from the user's shell; global
installation of version 11.25.0 is complete and verified. These updates supersede the
earlier Docker-engine blocker below.

Phase 0 is in progress. Do not begin phase 1 until the foundation acceptance gate
passes. Repository was initially empty. See KNOWN_GAPS.md for implementation limits.

## Verification report — 2026-10-25 (Asia/Calcutta)

Implemented workspace tooling, CI configuration, local Compose services/bootstrap,
API liveness/readiness/metrics, shared schema skeleton, structured logs, development
status screen, four-process dev launcher, doctor, fixture generator and docs.

Verified locally: dependency installation; typecheck; lint; formatting; seven unit
tests; production web build; Compose configuration validation; production dependency
audit (no known vulnerabilities). Generated and probed a 6.000-second MP4 containing
640x360 H.264 video and AAC audio. Installed FFmpeg 9.0.2 with winget.

Live unrestricted dev smoke test: web returned HTTP 200, /health returned 200, and
/ready correctly returned 503 for unavailable infrastructure. All four processes
started; media worker reported Redis connection failure rather than job readiness.
No browser interaction or remote GitHub CI run has been verified. Coverage is
100% lines / 76.47% branches for the current narrow schema/logger/API test scope;
this does not measure unimplemented packages or infrastructure adapters.

**Gate blocked:** Docker Desktop 4.80.0 fails during its own startup. Backend log:
`initializing Inference manager ... dockerInference ... The file cannot be accessed
by the system`. Docker CLI calls hang; required services cannot start. Do not reset
Docker data as a workaround. Repair Docker Desktop, rerun Compose/doctor, then
verify the gate before implementing phase 1. The host also exposes a Mongo listener
without the required writable rs0; do not modify unrelated databases.

pnpm 11 reserves `doctor` as a built-in. Use **pnpm run doctor** to execute this
project's diagnostics. Fresh terminals should see the installed FFmpeg aliases;
otherwise set FFMPEG_PATH and FFPROBE_PATH to the installed executables. The initial
doctor run inherited the old PATH and therefore reported those tools missing.

- [x] Phase 0: foundations — local checks pass; remote CI not run
- [x] Phase 1: timeline engine and persistence — local acceptance checks pass
- [ ] Phase 2: upload and ingest
- [ ] Phase 3: manual editor
- [ ] Phase 4: renders
- [ ] Phase 5: transcript agent
- [ ] Phase 6: multimodal features
- [ ] Phase 7: hardening and benchmarks

## Run

1. Install Node >=22.12, pnpm 11.25.0, Python (3.12 recommended), Docker Desktop
   with Linux containers, and FFmpeg/ffprobe on PATH.
2. `pnpm install`; optionally copy `.env.example` to `.env`.
3. `docker compose up -d` from the repository root. Init jobs bootstrap rs0 and
   the private MinIO bucket. Wait for bootstrap completion before readiness checks.
4. `pnpm run doctor`; all checks must pass for phase 0 acceptance.
5. `pnpm dev` starts React (http://localhost:5173), API (http://127.0.0.1:4000),
   media and Python foundation processes. Ctrl+C stops the process trees.

## Test

`pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm test:coverage`,
`pnpm build`, `docker compose config --quiet`, `pnpm run doctor`, `pnpm fixtures`.
API tests use dependency injection; doctor performs actual service checks.
Run `pnpm audit --prod --audit-level high` as CI does. No remote CI pass is claimed.

## Next engineer

Resolve environmental failures, run the full gate above and smoke-test `pnpm dev`.
Document actual results here. After phase 0 passes, implement phase 1 schemas,
engine with exact inverse property tests and Mongo persistence/auth. The user's
full specification is preserved in docs/SPECIFICATION.txt. Do not substitute a UI
mock for phase acceptance. Make conventional commits per logical change.
