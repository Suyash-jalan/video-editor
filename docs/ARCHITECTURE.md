# Architecture

Cutline runs locally as a React/Vite editor, Fastify API, BullMQ media/render workers, and isolated Python ASR subprocesses. Mongo is a single-node replica set for transactions; MinIO holds private original and derived media; Redis carries durable queues and events; Qdrant holds explicitly labeled local-hash vectors.

```mermaid
flowchart LR
 Web[Editor + Comlink timeline worker] --> API[Fastify sessions / CSRF / owner scoping]
 Web --> S3[(Private multipart storage)]
 API --> Mongo[(Op log / snapshots / assets / drafts)]
 API --> Redis[(BullMQ + events)]
 Redis --> Workers[Node ingest / render workers]
 Workers --> Python[Isolated local Whisper process]
 Workers --> FFmpeg[FFmpeg / ffprobe]
 Workers --> S3
 Workers --> Vector[(Qdrant)]
```

## Timeline and history

Time uses integer ticks at 705,600,000 ticks per second, with rational FPS. The portable timeline engine applies immutable operations, checks frame alignment, asset bounds, locks, protected clips and overlap rules, and returns an exact inverse. One group advances the server sequence once. Mongo transactions append the operation group and update the optimistic project head; a stale base receives 409. Exact retries are idempotent. Undo, redo, and named-version restores append new groups. Snapshots every 200 operations reduce replay. Current inverse groups retain a full trusted state snapshot; this costs storage but preserves exact restoration. Public endpoints reject restoreState. Compaction is out of scope.

## Upload and indexing

The browser hashes 8 MiB parts and uploads three concurrently to private signed S3 URLs. Server records and IndexedDB fingerprints support resume. Storage verifies SHA-256 parts and the final object size. Each durable ingest stage records status, elapsed time, and output keys; retries preserve completed outputs. Probe, proxy and audio are required. Transcription, diarization, vision, waveforms, scenes, silence analysis, embeddings and summaries are optional: their failures surface as structured warnings, while a ready proxy keeps the asset editable. Asset capabilities gate commands that need captions, audio analysis, or visual search. Expired uploads and project tombstones are maintained by workers.

Actual stages include probe, CFR proxy, extracted audio, waveforms, a bounded thumbnail sprite, scene cuts, and silence analysis. Local Whisper runs in an isolated Python subprocess, with ten-minute overlapping chunks and bounded local parallelism. Default mock ASR returns empty words; seeded synthetic fixtures explicitly install canned transcripts. Single-speaker fallback, local-hash vectors and extractive summaries are labeled. A compatible vision adapter samples bounded scene frames, validates JSON, caches frame responses, and reserves a conservative token allowance before calls. Real-provider visual quality is unverified.

## Agent drafts

```mermaid
flowchart LR
 Request --> Context[Scoped summaries and bounded media data]
 Context --> Planner[Mock rules or compatible structured LLM]
 Planner --> Tools[Deterministic transcript / creative tools]
 Tools --> Validate[Engine + budgets + constraints]
 Validate --> Draft[Plan / diff / preview]
 Draft --> Commit[One normal op group]
 Draft --> Reject
 Validate --> Repair[At most three attempts]
 Repair --> Planner
```

Media text is untrusted data, never tool authority. The planner selects strict typed commands; deterministic tools generate operations. This simplifies the requested open-ended function-call loop. Provider calls use bounded retries, typed failure categories, per-provider circuit breakers and a process-local per-project concurrency limit. Invalid decisions receive at most two repair calls and are retained in Mongo for evaluation curation. Every proposal is validated and remains separate from saved history until accepted. Budget reservations survive interruption, and startup recovery requeues pending runs. Follow-up drafts can reference an earlier draft at the same base sequence. The UI supports operation-level rejection with dependency revalidation; experimental semantic edits require an explicit server feature flag.

Shorts are separate projects with independently accepted/rejected drafts and their own undo history. Metadata is cloned and asset IDs remapped; immutable media objects are shared within one owner. A deleted source project retains its tombstone, metadata and storage quota until dependent projects no longer reference its original prefix. Maintenance then finishes cleanup. Center crop is explicitly labeled as a fallback; no face tracking is claimed.

## Rendering

A validated immutable sequence, or explicitly requested draft preview, compiles into a deterministic plan. Video segments split at clip and 15-second boundaries. Cache keys include the segment subgraph, source checksums, settings, preset and engine version. Segment jobs render originals, transformations, overlays, ASS captions and fades. Audio is mixed once, with gains, denoise, speech-based ducking, fades, loudness processing and explicit stereo output. Silent output bypasses loudness measurement; non-finite samples are sanitized. Finalize concatenates video, muxes audio, adds faststart and stores the MP4. Cancellation stops FFmpeg, waits for process closure, and removes temporary files.

The browser uses pooled proxy elements and WebAudio, so preview approximates final rendering. Server-rendered draft preview is authoritative. Draft previews default to the changed range plus a two-second margin and reuse segment caching. A superseding prompt cancels a pending preview render. Bold captions highlight words through timed ASS events. SRT/VTT exports retain timestamped words but not ASS styling.

## Operations

W3C trace headers pass from HTTP requests into ingest, agent and render queues. OpenTelemetry exports are opt-in through OTEL_EXPORTER_OTLP_ENDPOINT. Prometheus exposes process metrics, request counts and HTTP duration histograms. An authenticated project dashboard reports durable stage timings, errors, cache use, and segment/queue latency percentiles. It limits its scope to 100 renders and 1000 assets. New render segments persist timings; old records have no fabricated samples. Provider concurrency limits and circuit state are in memory per process and are not a distributed global quota.

All external media commands use argument arrays with shell:false, bounded output, timeouts and cancellation. Auth uses Argon2 and expiring httpOnly SameSite=Strict sessions. Mutations require CSRF and allowed Origin. Local service ports bind to loopback; production deployment needs ingress, HTTPS, secret management, backups and separate capacity/security review.
