# Progress and resume guide

## Current state

Phase 0 is in progress. Do not begin phase 1 until the foundation acceptance gate
passes. Repository was initially empty. See KNOWN_GAPS.md for implementation limits.

- [ ] Phase 0: foundations — source implemented; verification in progress
- [ ] Phase 1: timeline engine and persistence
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
4. `pnpm doctor`; all checks must pass for phase 0 acceptance.
5. `pnpm dev` starts React (http://localhost:5173), API (http://127.0.0.1:4000),
   media and Python foundation processes. Ctrl+C stops the process trees.

## Test

`pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm test:coverage`,
`pnpm build`, `docker compose config --quiet`, `pnpm doctor`, `pnpm fixtures`.
API tests use dependency injection; doctor performs actual service checks.
Run `pnpm audit --prod --audit-level high` as CI does. No remote CI pass is claimed.

## Next engineer

Resolve environmental failures, run the full gate above and smoke-test `pnpm dev`.
Document actual results here. After phase 0 passes, implement phase 1 schemas,
engine with exact inverse property tests and Mongo persistence/auth. The user's
full specification is preserved in docs/SPECIFICATION.txt. Do not substitute a UI
mock for phase acceptance. Make conventional commits per logical change.
