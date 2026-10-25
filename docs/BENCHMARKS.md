# Benchmarks

## Timeline Web Worker — 2026-10-25T12:20:16.672Z

Command: pnpm bench:timeline (pnpm dev running)

Hardware: 12th Gen Intel(R) Core(TM) i5-12500H, 16 logical CPUs, 15.7 GB RAM, win32/x64.

| Mixed ops | Worker round-trip ms | Max main long-task ms | Estimated dropped frames | Observed frames |
| --------- | -------------------- | --------------------- | ------------------------ | --------------- |
| 500       | 7.30                 | 0                     | 0                        | 2               |
| 2000      | 10.30                | 0                     | 0                        | 2               |

Dataset: one 60-second synthetic timeline clip, mixed clip gain/track mute/marker ops; real production Comlink worker. Headless Chromium. Long-task sampling covers the operation interval, not full editor rendering or every interaction. Raw results: .local/bench/timeline.json. No three-hour ingest or multi-worker render claims yet.
