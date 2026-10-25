# Decisions

## D013 — Bounded intent planner and explicit draft commit

The planner returns a schema-constrained action list; deterministic tools derive
actual operations from project-scoped transcripts/analysis. This narrows the model
surface compared with arbitrary tool loops. MockLLM recognizes documented edit
intents only and is labeled as offline rules. Compatible endpoints have no default
model/base URL and require explicit prices (0 allowed for free local inference).
Media context is labeled untrusted, size-capped and never parsed as user intent.
Budget reservations and conservative pre-call usage persist across interruption;
provider responses cache by full request/model/prompt version. Three repair
attempts are bounded by budgets. Drafts are never timeline writes. Commit claims
the run state, uses normal optimistic op history with actor=agent, and is idempotent.
Graceful shutdown leaves pending planning queued and startup repairs queued work;
a local synthetic provider test proves restart recovery without paid credentials.

## D012 — Manual editor and preview

Comlink runs the shared pure engine in a real Web Worker. Editing first applies to
a client draft, then commits to the transactional endpoint. A 409 reloads state;
we do not guess a rebase. Current/next media slots preload proxies, a master rAF
clock drives seeking with drift correction, WebAudio gain nodes mix track audio,
and a canvas draws captions. Browser preview is approximate: crop/effects/fade
parity and reverse audio are not claimed. The final renderer is authoritative.
Visible clip DOM is limited by the horizontal viewport. Exact locked/protected
validation remains on the shared engine/server. Keyboard and history edits use
the same public operation endpoint. Benchmark results are measured, not targets.

## D011 — Indexing providers and durable stage graph

Each ingest stage is a BullMQ job with a stable asset/stage id. Mongo stage state
and derived object keys make retries idempotent; a stage schedules dependency-ready
children, and replay of a completed stage repairs interrupted scheduling. Proxy,
audio, waveform and scenes can run independently after probe. ASR uses Python
faster-whisper in an isolated subprocess, ten-minute audio windows with half-second
overlap and midpoint stitching, two CPU threads. Distributing each window across
machines remains scaling work. Defaults are explicit mocks (ASR invents no words,
vision says no inference). Local-hash vectors are not claimed as semantic model
embeddings. Summaries are bounded hierarchical extractive text, not LLM summaries.

MinIO does not implement bucket CORS configuration or the requested S3 incomplete
multipart lifecycle action in this build. Compose sets browser CORS; durable worker
maintenance aborts expired uploads and deletes tombstoned project objects/vectors.
Upload names never become paths or shell fragments; generated IDs form keys.
SHA-256 part headers are included in presigned signatures and verified by storage.

## D010 — Timeline representation, inverses and sequencing

Timeline has explicit clips and settings arrays/objects in addition to tracks,
captions and markers. FPS is rational. Commit snaps source and timeline edges to
project frames; invalid results reject atomically. One op group advances seq once.
Pure engine calls leave version unchanged; persistence sets the committed sequence.
Internal restoreState is a group inverse containing exact prior state, rejected on
the public operation endpoint. This preserves ordering and optional fields through
complex ripple edits. Alternative: many granular internal inverse variants; state
inverses are simpler to prove but consume more history space. Group size and input
limits bound requests; future optimization can replace inverses without changing
the public operation contract. Group replay is snapshot plus log tail.

Global ripple cuts all tracks and moves global captions/markers. Track-scoped ripple
moves only that track; captions/markers stay fixed. Words intersecting a global cut
are removed, never fabricated. Locked tracks/protected clips reject affected edits.
Undo uses trusted inverse state and may restore locked state. Independent track
property edits commute; edits to the same clip generally do not. Clients reload on
409 rather than attempting an unproven automatic rebase. Named restore appends a
normal history group and is itself undoable.

## D009 — Avoid the host Mongo port conflict

Publish this project's Mongo on loopback port 27018 (container port remains 27017).
An existing host service owns 27017. Update MONGO_URL defaults consistently rather
than stopping or reconfiguring unrelated databases. Existing .env overrides must
also use 27018 for this Compose project.

## D008 — Build MinIO locally from upstream source

Docker Hub denied access to the original MinIO image during live startup. Build
server and bootstrap client from pinned upstream release tags using the checked-in
multi-stage Dockerfile. Do not depend on an unverified third-party image mirror.
The first Compose startup now downloads Go build dependencies and compiles MinIO;
subsequent runs reuse Docker's build cache. These historical releases are for local
development, not a production storage deployment or security-maintenance guarantee.

## D001 — Local monorepo and explicit phase gates

Use pnpm workspaces, TypeScript, Fastify and React/Vite with Python ML processes.
Alternatives: Nx/Turborepo and hosted application scaffolds. Direct scripts keep
the initial dependency graph smaller and support the requested Windows-local setup.
This product is local-only at this stage; no Sites hosting or publication is needed.

## D002 — Readiness differs from liveness

`/health` reports the API process; `/ready` probes a writable Mongo replica set,
Redis, the private S3 bucket, and Qdrant, returning 503 on dependency failures.
Alternative: return a generic healthy response. Separate checks prevent reporting
unavailable infrastructure as working. Unit tests inject dependency probes and are
not evidence of live infrastructure integration.

## D003 — Local infrastructure and credentials

Compose binds published service ports to loopback. Mongo uses a single-node rs0;
local clients use directConnection because the replica advertises its container
hostname. Redis persists via AOF. MinIO creates a private bucket using an idempotent
bootstrap service. Credentials in the example are for local development only.
Alternatives: managed services and embedded databases; these would diverge from the
required integration environment. Production authentication/network hardening is
not supplied by this development Compose file.

## D004 — Honest foundation and provider rollout

Phase 0 exposes only service status, not a simulated editor. Worker processes log
that processors are not registered. Mock providers will be explicit and labeled in
phase 2/5; no indexing or AI outputs are currently produced. Model identifiers live
in configuration. Python 3.11/3.12 is recommended for later native ML dependencies;
the current standard-library process also runs on this host's Python 3.14.

## D005 — Safe tick representation

Use integer numbers bounded by Number.MAX_SAFE_INTEGER with the requested
705,600,000 ticks/second. This permits about 147 days before overflow. Phase 1 must
validate intermediate arithmetic and rational frame rates as well as inputs.

## D006 — Development design tokens

The foundation screen uses centralized CSS custom properties for warm-neutral
surfaces and a magenta accent. Tailwind token integration belongs to phase 3.

## D007 — Explicit script invocation for diagnostics

pnpm 11 has a built-in doctor command that takes precedence over package scripts.
Use `pnpm run doctor`; all docs and CI use that spelling. Alternative: downgrade
pnpm just to reclaim the command. Explicit invocation avoids that toolchain change.
Build-script permission uses pnpm 11's allowBuilds map and permits only esbuild.
