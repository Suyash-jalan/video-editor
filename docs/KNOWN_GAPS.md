# Known gaps

Phase 1 is implemented and verified locally. This file tracks remaining source TODOs.

Resolved: phase 1 contracts/engine, sessions/CSRF, project persistence, optimistic
concurrency, snapshots, undo/redo and named versions. The historical phase 1 row
below is superseded. `apps/api/src/projects.ts` has a phase 2 TODO for durable
media/vector cleanup; deletion currently tombstones the project.

Docker, MinIO source builds and all doctor dependency checks now pass. Global pnpm
11.25.0 is installed and verified. Mongo uses host port 27018 to avoid an existing
service. FFmpeg fixture output and live web/API startup are verified.
Remote CI and browser QA remain unverified.

| Phase | Gap / source                                                                                                                                                                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Live Docker infrastructure, fixture generation, full dev startup and doctor must be verified on this host; Docker engine was stopped and FFmpeg/ffprobe unavailable at inspection. Remote CI has not run. |
| 1     | `packages/schema/src/index.ts`: complete timeline/op/persistence/version contracts. Timeline engine, op log, auth, snapshots, versions, concurrency and undo/redo remain unimplemented.                   |
| 2     | `packages/schema/src/index.ts`: upload/ingest/WS contracts. Storage, queue and provider implementations, resumable uploads and complete ingest DAG remain unimplemented.                                  |
| 2     | `apps/worker-media/src/index.ts`: ingest processors, retries, cancellation.                                                                                                                               |
| 2     | `apps/worker-ml/main.py`, `requirements.txt`: durable job consumer, pinned ML dependencies and local ASR.                                                                                                 |
| 2     | `scripts/make-fixtures.mjs`: speech, repeated-take sidecars and edge-case fixtures. Current generator produces color/sine only.                                                                           |
| 3     | Full editor, playback, Web Worker reducer, manual editing, shortcuts, token integration and UI benchmark.                                                                                                 |
| 4     | `apps/worker-media/src/index.ts`: render processors/cache; render-graph compiler, audio mix and export pipeline.                                                                                          |
| 5     | `packages/schema/src/index.ts`: agent/tool contracts; providers, planners, validators, draft flow and evals.                                                                                              |
| 6     | Creative tools, vision, reframing, B-roll, music ducking, Shorts and reference analysis.                                                                                                                  |
| 7     | `packages/observability/src/index.ts`: OTel propagation, job metrics and dashboards; measured benchmarks, load tests and hardening.                                                                       |

Scheduled upload expiry, bucket lifecycle policies and deletion retention will be
implemented with uploads in phase 2. Cookie sessions/CSRF and owner-scoped endpoints
are phase 1 work; there are currently no user data endpoints. Op-log compaction is
explicitly out of scope. No performance or production-readiness claim is made.
