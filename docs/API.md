# API

API base: http://127.0.0.1:4000. The web development proxy exposes the same routes under /api. Cookie authentication and owner scoping apply to all project/media/agent/render routes. Mutations require X-CSRF-Token and a matching Origin when supplied. IDs are opaque strings; agent and render route IDs are UUIDs. Errors contain error, with validation issues or conflict details when relevant.

## Accounts and projects

- POST /auth/register or /auth/login: {email,password}; password 12–256 characters. Returns {id,email,csrf} and an httpOnly SameSite=Strict cookie.
- GET /me; POST /auth/logout.
- GET/POST /projects; POST body {name}. GET/PATCH/DELETE /projects/:id. Delete creates a durable tombstone; it refuses while ingest or renders are active.
- GET /projects/:id/timeline: {timeline,seq}.
- POST /projects/:id/ops: {baseSeq,groupId,ops}. Stale heads return 409. Reusing an identical group is idempotent; different content under that ID conflicts. Internal restoreState is forbidden.
- POST /projects/:id/undo or /redo: {baseSeq,groupId}.
- GET/POST /projects/:id/versions; POST body {name}. POST /projects/:id/versions/:vid/restore: {baseSeq,groupId}.

## Media

- POST /projects/:id/uploads: {name,size,contentType}; returns multipart metadata and 8 MiB part size.
- GET /uploads/:id: persisted state plus storage-confirmed parts.
- POST /uploads/:id/parts/:n/url: {checksum}, a base64 SHA-256 digest.
- POST /uploads/:id/complete; DELETE /uploads/:id aborts.
- GET /projects/:id/assets; GET /assets/:id. Asset payloads include derived `capabilities` and structured `warnings` describing failed optional stages.
- GET /assets/:id/proxy-url: private signed URL, or 409 if unavailable.
- GET /assets/:id/derived-urls: optional waveform and thumbnail signed URLs.
- GET /assets/:id/transcript; GET /assets/:id/scenes.
- GET /assets/:id/search?q=...: bounded word matches.
- POST /assets/:id/retry: retries failed indexing jobs.
- POST /assets/:id/stages/:stage/retry: retries a specific failed stage. Required probe/proxy/audio failures keep the asset failed; optional analysis failures appear as warnings and do not prevent editing once required stages finish. Per-stage status includes pending/running/done/failed/skipped.
- GET /projects/:id/events upgrades to an authenticated WebSocket. It sends a current snapshot on subscription and typed ingest/render/agent/operation events. Clients reconnect and reconcile with current state.

Original upload defaults: 20 GB per file, 4 concurrent uploads and 100 GB retained original quota per owner. Failed, expired and interrupted uploads retain recoverable state until maintenance cleanup. Unknown/unlicensed library media is excluded from automatic B-roll/music selection.

## Agent

- POST /projects/:id/agent/runs: {prompt,options?}. Options: draftRunId, referenceAssetId, excludedActions. Returns 202 {runId,status}.
- GET /projects/:id/agent/runs; GET /agent/runs/:id.
- POST /agent/runs/:id/commit, /reject, /cancel.
- POST /agent/runs/:id/operations/reject: `{index}` rejects one proposed operation and revalidates the rest; operations that depend on a rejected operation are rejected automatically.
- POST /agent/runs/:id/shorts/:shortId/commit or /reject. Each accepted Short becomes a separate project; commit is idempotent. Rejected Shorts cannot later be committed. Committed edits are reversed through project history.

Runs include plan, status, usage, warnings, events, operations, a draft and diff when ready, plus optional Shorts, highlights and a reference profile. A reference is analyzed as data and cannot appear in output. All operations use the same engine and persistence validation as manual edits. The offline provider is labeled mock. Compatible providers require explicit model, endpoint and token prices. Costs from missing usage metadata are conservatively estimated and marked.

## Export and diagnostics

- POST /projects/:id/renders: {preset,seq,range?,draftRunId?}. Presets: youtube-1080p, shorts-1080x1920, draft-540p. Range uses startTicks/endTicks. A draftRunId must belong to this owner/project at the requested base sequence and uses draft-540p only. If a draft range is omitted, the API derives a changed range with a two-second margin and clamps it to project duration.
- GET /projects/:id/renders; GET /renders/:id.
- POST /renders/:id/cancel; GET /renders/:id/download-url after completion.
- GET /projects/:id/export-notes?seq=N: SRT, VTT, source/license notes and preview limitations. Asset notes cap at 1000 with an explicit truncated flag.
- GET /projects/:id/diagnostics: scoped stage, render, cache and latency measurements; most recent 100 renders and first 1000 assets.

At most two active exports per owner. Video segments are cached; audio remains continuous. Signed downloads expire. General rate limit is 600 requests/minute per IP, with stricter auth/agent limits. Default body cap is 1 MiB, not the media upload size; media goes directly to private storage.

## Health

GET /health is liveness independent of service connectivity. GET /ready returns real dependency status and 503 when degraded. GET /metrics exposes Prometheus process/request/duration metrics. These are local operational endpoints and should be restricted behind a production ingress.
