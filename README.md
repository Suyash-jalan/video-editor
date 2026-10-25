# Cutline

A video editor where natural-language requests become real, editable timeline
operations. **Under construction: phase 0 foundations only.** There is no usable
editor, upload, AI edit or export yet. See [progress](docs/PROGRESS.md) and
[known gaps](docs/KNOWN_GAPS.md) for the current gate and resume instructions.

## Quickstart

Install Node >=22.12, pnpm 11.25.0, Python (3.12 recommended), Docker Desktop with
Linux containers, and FFmpeg/ffprobe. Start Docker Desktop first.

```sh
pnpm install
docker compose up -d
pnpm run doctor
pnpm dev
```

Open http://localhost:5173 for actual dependency status. API listens on
http://127.0.0.1:4000. Optional `.env` overrides are documented in `.env.example`.
Local defaults need no paid keys. Worker processes currently connect/start but do
not process media or ML jobs. Stop development with Ctrl+C.

MinIO and its bootstrap client build from pinned upstream source because their
previous Docker Hub images are unavailable. The first `docker compose up -d` may
take several minutes for compilation; later starts reuse the local images.
If PowerShell cannot find pnpm, run `npm.cmd install --global pnpm@11.25.0`, then
open a new terminal. Using `pnpm.cmd` also avoids PowerShell script-policy issues.

```mermaid
flowchart LR
  React --> Fastify
  Fastify --> Mongo[(Mongo rs0)]
  Fastify --> Redis[(Redis)]
  Fastify --> MinIO[(MinIO)]
  Redis --> Workers[Media + ML workers]
  Workers --> Qdrant[(Qdrant)]
```

## Commands

| Command                    | Purpose                                           |
| -------------------------- | ------------------------------------------------- |
| pnpm dev                   | Run four app processes with local defaults        |
| pnpm run doctor            | Check runtime tools and real service connectivity |
| pnpm fixtures              | Generate a six-second color/sine MP4 via FFmpeg   |
| pnpm test:coverage         | Unit tests and coverage report                    |
| pnpm lint / pnpm typecheck | Source and type checks                            |
| pnpm format:check          | Formatting check                                  |
| pnpm build                 | Production web build                              |
| docker compose logs        | Inspect service/init-job failures                 |

The remaining monorepo packages intentionally have no implementation yet. Their
work is tracked by phase; no fake success API routes exist. `pnpm seed` is not yet
available because asset ingestion and project persistence are not implemented.

## Troubleshooting

- Docker named-pipe/daemon errors: start Docker Desktop, select Linux containers,
  then retry `docker compose up -d`.
- Unavailable Mongo or storage: inspect `docker compose logs mongo-init minio-init`;
  initialization may still be running. Run doctor again after init completes.
- Missing FFmpeg: install a build with libx264/AAC; set FFMPEG_PATH/FFPROBE_PATH if
  executables are outside PATH. Commands use argument arrays, not shell filters.
- Python command missing: set PYTHON_PATH to the interpreter executable.
- Port conflict: stop the conflicting local service or adjust configuration and
  Compose ports together. Do not use production data with this local stack.

See [architecture](docs/ARCHITECTURE.md), [API](docs/API.md), and
[decisions](docs/DECISIONS.md). Original requested scope is in docs/SPECIFICATION.txt.
