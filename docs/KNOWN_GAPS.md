# Known gaps

The app is not finished. Core Phase 1 and Phase 2 acceptance tests pass locally.

Phase 5 core is implemented and verified; its historical schema/provider row below
is superseded. `packages/agent/src/planner.ts` explicitly defers creative actions to
phase 6. Compatible LLM protocol is covered by a synthetic local HTTP provider;
no live hosted-model quality or costs are claimed. Complete function-call tool
orchestration is simplified to structured intent JSON plus deterministic tools.

Phase 4 core is verified (real render/cache/cancel tests). The phase 4 row below is
superseded. Remaining render hardening includes more VFR/rotation/sample-rate edge
fixtures, full image/speed/fade combinations, two-pass loudness calibration, and
testing the packaged worker image. Unicode font fallbacks are included in that
image; the current host FFmpeg smoke test uses installed fonts. Browser preview
and final output are approximate rather than frame-identical.

Phase 3 core also passes its browser test and worker benchmark. Remaining editor
polish: waveform/thumbnail visualization, track gain/marker creation controls,
full edge/word snapping UI, scene browsing and exact preview/export parity. J steps
back rather than playing reverse audio. Effects/crop/fades need final-render
verification. The benchmark does not stress every DOM editing interaction.

| Phase | Remaining work / explicit limitations                                                                                                                                                                                                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2     | packages/storage/src/index.ts: MinIO rejects S3 AbortIncompleteMultipartUpload lifecycle actions. Worker maintenance aborts expired uploads from durable DB records; deploy a backend-specific bucket lifecycle policy for other S3 backends.                                                                 |
| 2     | scripts/make-fixtures.mjs: only color/sine fixture is cross-platform. scripts/make-speech.ps1 generates actual speech on Windows; cross-platform speech/edge-case fixtures and transcript sidecars remain.                                                                                                    |
| 3     | Full manual timeline UI, pooled multi-track preview, worker state, shortcuts, inspector, named versions UI, benchmark #1 and scripted manual-edit E2E.                                                                                                                                                        |
| 4     | apps/worker-media/src/index.ts: render workers; render-graph compiler, segment cache, continuous audio mix, export presets/cancel/download.                                                                                                                                                                   |
| 5     | packages/schema/src/index.ts: planner/tool schemas; agent providers, deterministic tools, draft/commit/reject UI, evals and budgets.                                                                                                                                                                          |
| 6     | Actual vision descriptions, speaker separation beyond single-speaker fallback, sentence-transformer embeddings, creative tools, reframing, B-roll, music, Shorts, and reference analysis. Current mock vision explicitly says no inference occurred; local-hash vectors and extractive summaries are labeled. |
| 7     | packages/observability/src/index.ts: OTel propagation, job metrics/dashboard; benchmark datasets/results, load/security hardening, dependency review and final docs.                                                                                                                                          |
| 7     | apps/worker-media/src/index.ts: ASR chunks run in two local Python threads, not independently distributed BullMQ chunk jobs. Other ingest stages are independent durable DAG jobs.                                                                                                                            |
| 7     | apps/worker-ml/main.py: independent distributed Python consumer/service. Current actual ASR runs as an isolated Python subprocess inside a durable Node stage job; the long-lived Python process reports its status honestly.                                                                                 |

No performance claims or production readiness are asserted. Remote CI has not run.
Original media is private; project deletion is a durable tombstone processed by
maintenance. Projects cannot be deleted while indexing. Automatic op-log compaction
is out of scope. State inverses use more storage than granular inverse operations.
