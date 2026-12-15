# Cutline Reliability Work Plan

## Current system summary (15 lines)

1. Multipart uploads are written to private MinIO/S3 and create a `processing` asset when completed.
2. BullMQ schedules ingest stages with stable asset/stage job IDs and Mongo-backed stage state.
3. Current stages are probe, proxy, audio, waveform, transcript, diarization, scenes, vision, silences, embeddings, and summaries.
4. Probe discovers media streams, duration, dimensions, frame rate, rotation, and media kind.
5. Proxy creates a CFR 960×540 H.264 editing copy; render uses the original source.
6. Audio extraction creates mono ASR audio and normalized stereo playback audio when source audio exists.
7. Stage state is stored under `asset.meta.stages`; generated object keys live under `asset.meta.outputs`.
8. Probe, proxy, and audio are required; other ingest stages are optional and represented as warnings/skips.
9. The scheduler marks an asset ready after required stages finish even if optional analysis fails.
10. The media API exposes asset capabilities and warnings plus asset-wide and per-stage retry/reanalysis routes.
11. The web library displays stage warnings and retries an individual failed stage.
12. Planner providers are configured in `packages/agent`; mock, Groq, and compatible structured chat providers are supported.
13. Groq speech and vision adapters live in `apps/worker-media`; planner, speech, and vision requests share bounded reliability handling.
14. The planner parses a Zod decision, constructs deterministic operations, applies timeline-engine validation, and stores a reviewable draft.
15. Draft commit appends one normal operation group; rejection leaves the saved timeline unchanged.

## Baseline checks (before implementation)

Ran `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage`, and `pnpm eval` on 2026-12-15.

- `pnpm lint`: passed (exit 0).
- `pnpm typecheck`: passed (exit 0).
- `pnpm test:coverage`: passed; 77 passed, 21 skipped, 98 total; 88.88% line coverage. Integration/media/render suites requiring configured services were skipped by the baseline Vitest invocation.
- `pnpm eval`: passed; 18/18 offline prompts.

## Planned files by phase

| Phase                   | Planned files                                                                                                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Optional ingest      | `packages/schema/src/media.ts`, `apps/worker-media/src/index.ts`, worker tests, `apps/api/src/media.ts`, API tests, `apps/web/src/MediaLibrary.tsx`, `apps/web/src/Library.tsx`, `apps/web/src/AgentPanel.tsx`, docs |
| 2. Provider reliability | New shared provider reliability module under `packages/agent/src`, `packages/agent/src/provider.ts`, `apps/worker-media/src/groq-asr.ts`, `apps/worker-media/src/vision.ts`, config, doctor, tests, docs             |
| 3. Planner repair       | `packages/schema/src/agent.ts`, `packages/agent/src/planner.ts`, provider/agent orchestration, failure persistence, tests, docs                                                                                      |
| 4. Command catalog      | schema, deterministic tools/planner, agent API/UI, feature flags/config, tests, docs                                                                                                                                 |
| 5. Evaluations          | JSON evaluation cases, eval runner/scripts/package scripts, failure-to-case converter, docs                                                                                                                          |
| 6. Draft review/render  | `apps/api/src/renders.ts`, agent API service, web review/timeline/preview components, tests, docs                                                                                                                    |

## Phase checklist

- [x] Phase 1 — Optional ingest failures and asset capabilities.
- [x] Phase 2 — Shared provider errors, retries, circuit breaker, concurrency, doctor.
- [x] Phase 3 — Strict schemas, layered validation, bounded repair, persisted failures.
- [x] Phase 4 — Explicit command catalog, clarify/unsupported, experimental feature gates.
- [x] Phase 5 — 60+ offline cases, live-eval runner, failure-case conversion.
- [x] Phase 6 — Changed-range draft renders, stale cancellation, per-operation review, ghosts, exact-output UX.

## Completion notes

To be updated after each phase. Keep baseline and final results distinct. Provider credentials and real-provider quality are not assumed or claimed.

### Phase 1 completion

- Required ingest stages are probe, proxy, and audio. `processing` changes to `ready` once these complete; failure of one of them produces `failed`.
- Optional failures remain visible as structured `asset.warnings`; dependent optional stages are marked skipped so a vision 401 yields one primary warning.
- Asset API responses include derived `capabilities`; manual editing requires a ready proxy, captions/fillers require transcript completion, and silence/visual search follow their analysis stages.
- Added `POST /assets/:id/stages/:stage/retry`; the existing broad retry and reanalysis routes remain available.
- UI displays stage warnings with retry controls and disables unavailable example commands with reasons.
- Focused checks: typecheck and lint passed; 3 ingest-state tests passed. Full integration with Mongo/MinIO remains environment-gated.

### Phases 2–6 completion

- Phase 2: planner/ASR/vision share typed provider failures, bounded retries with jitter and Retry-After, a 60-second circuit after five terminal transient failures, and a process-local per-project semaphore. Doctor probes configured providers with short requests. No backup provider is configured, and multiple processes do not share concurrency state.
- Phase 3: strict decisions and nested plans reject unknown fields; small frame overruns are clamped and logged, larger invalid decisions get at most two repair attempts. Each invalid response is recorded in `agent_failures` with bounded prompt/output/error fields; later repair text is attached to its attempt.
- Phase 4: strict typed commands cover common deterministic edits and return explicit clarify/unsupported outcomes. Semantic/autonomous edits are guarded by `CUTLINE_EXPERIMENTAL_AUTONOMOUS_EDITS`, off by default. Unit coverage includes commands, capability gates, and injection examples.
- Phase 5: `fixtures/eval/agent-cases.json` contains 61 offline cases. `pnpm eval` passed 61/61 and writes detailed local results to `docs/EVALS.md`; `pnpm eval:live` is implemented but was not run, so no real-provider score is reported. `pnpm eval:failures` converts stored failures into review drafts.
- Phase 6: changed draft ranges render with a two-second margin through the existing segment cache; the UI can poll progress, cancel a preview when a new draft starts, reject operations and their now-invalid dependents, and ghost removed clips. Draft output is labeled as authoritative FFmpeg output. Manual edits are held while a draft is active to preserve its base sequence.
- Final verification: `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage`, `pnpm eval`, and `pnpm build` passed. Coverage reported 108 passed and 21 skipped; skipped integration/render suites require configured services or explicit integration runners. Changed implementation/docs files pass Prettier. Repository-wide `pnpm format:check` still flags two pre-existing report markdown files; they were left untouched. The localhost request timed out; a fresh `pnpm dev` attempt found ports 5173 and 4000 already occupied and Redis unavailable at 6379, so full runtime behavior could not be confirmed without disturbing existing processes. Docker-backed integration, media, render, agent, browser suites and live provider probes were not rerun; no live provider result is claimed.
