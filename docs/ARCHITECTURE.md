# Architecture

```mermaid
flowchart LR
  Web[React editor] --> API[Fastify API and WS gateway]
  API --> Mongo[(Mongo rs0: assets, op log, versions)]
  API --> S3[(MinIO: original and derived media)]
  API --> Redis[(Redis: jobs and events)]
  Redis --> Media[Node media workers]
  Redis --> ML[Python analysis workers]
  Media --> S3
  ML --> Vector[(Qdrant)]
```

Only the foundation process/service probes are implemented. Later phases fill in
this topology. Schema, timeline-engine and render-graph must remain portable,
deterministic and free of Node/DOM runtime dependencies. The initial schema uses
Zod only. Server libraries belong in observability/storage/queue and app packages.

Timeline is the source of truth. Immutable operations generate exact inverses;
Mongo transactions append op groups and update heads with optimistic sequencing.
Snapshots every 200 operations accelerate replay. Restores and undo append new
groups; history is never erased. Op-log compaction is out of scope.

Agent tools read bounded, untrusted media data and only propose validated timeline
operations. Drafts require user commit, and commit uses the normal operation path.
Render plans consume an immutable timeline version and originals. Video segments
cache by subgraph/checksums/preset/engine version; audio is mixed continuously
before final mux. These are design contracts, not implemented capabilities yet.

Local volumes persist until explicitly removed. `docker compose down` preserves
them; `down -v` deletes them and must only be used for disposable environments.
Production backup, retention and deployment configuration remain later work.
