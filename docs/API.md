# API (implemented foundation)

## Agent endpoints

POST /projects/:id/agent/runs accepts {prompt,options?} and returns 202 {runId}.
Options may reference a previous draft or reference asset. GET
/projects/:id/agent/runs lists history; GET /agent/runs/:id returns the structured
plan, actual events, warnings, draft/diff and status. POST /agent/runs/:id/commit
appends one normal op group using the run's base sequence; stale heads return 409.
POST /agent/runs/:id/reject discards a ready draft; /cancel stops pending planning.
Committed groups use normal /undo and /redo. Planning never writes the timeline.

Default LLM_PROVIDER=mock is deterministic offline intent matching and explicitly
labeled. compatible uses LLM_BASE_URL, LLM_MODEL_PLANNER and optional API key with
explicit per-million token prices; local free endpoints can set prices to 0.
Run/project budgets reserve before calls, account returned usage (or conservative
estimates on interrupted calls), and release unused reservations transactionally.

## Render endpoints

POST /projects/:id/renders accepts {seq,preset,range?}, snapshots the requested
sequence into an immutable plan and returns 202 {renderId,status}. Presets are
youtube-1080p, shorts-1080x1920 and draft-540p. GET /projects/:id/renders lists
exports; GET /renders/:id returns actual segment/cache/progress state. POST
/renders/:id/cancel persists cancellation; active FFmpeg processes poll and stop.
GET /renders/:id/download-url requires done status and returns a short-lived URL.
Video segments cache by subgraph/checksums/settings/engine version; audio mixes
continuously and is muxed once. Owners are scoped on every lookup.

## Phase 1 endpoints

POST /auth/register and /auth/login accept JSON email/password (12–256 chars).
They set an httpOnly SameSite=Strict session cookie and return id, email and csrf.
GET /me returns current identity and CSRF token; POST /auth/logout revokes session.
Authenticated mutations require X-CSRF-Token and matching Origin when supplied.

GET/POST /projects list/create; GET/PATCH/DELETE /projects/:id read/rename/tombstone.
All lookups scope by owner. GET /projects/:id/timeline returns {timeline,seq}.
POST /projects/:id/ops accepts {baseSeq,groupId,ops}; stale heads return 409 with
details.currentHead; invalid timelines return 422 with structured issues. Exact
retries of a groupId are idempotent; reuse for different content returns 409.
Internal restoreState operations cannot be submitted through this endpoint.

POST /projects/:id/undo and /redo accept {baseSeq,groupId}. GET/POST
/projects/:id/versions list/name versions; POST /projects/:id/versions/:vid/restore
accepts {baseSeq,groupId}. All three append history and advance seq. Asset cleanup
on project deletion remains phase 2 work. Media/agent/render endpoints are unbuilt.

| Method | Route    | Result                                                            |
| ------ | -------- | ----------------------------------------------------------------- |
| GET    | /health  | 200 process liveness; no dependency assertions                    |
| GET    | /ready   | 200 all dependencies ready; 503 degraded, per-service diagnostics |
| GET    | /metrics | Prometheus process and bounded-route HTTP request counters        |

The API binds to 127.0.0.1:4000 by default. CORS permits only WEB_ORIGIN. Global
request size is 1 MiB and rate limit is 120/minute per IP. Fastify supplies request
IDs and structured request logs. No arbitrary inbound request ID is trusted.

Authentication, user/project/asset/operations/upload/render/agent endpoints and
WebSockets are not implemented. Their schemas and contracts will be documented
alongside the corresponding phases. `/ready` diagnostics are local-development
information and should be restricted at a production ingress.
