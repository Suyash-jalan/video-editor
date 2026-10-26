# Benchmarks

## Timeline Web Worker — 2026-10-25T12:20:16.672Z

Command: pnpm bench:timeline (pnpm dev running)

Hardware: 12th Gen Intel(R) Core(TM) i5-12500H, 16 logical CPUs, 15.7 GB RAM, win32/x64.

| Mixed ops | Worker round-trip ms | Max main long-task ms | Estimated dropped frames | Observed frames |
| --------- | -------------------- | --------------------- | ------------------------ | --------------- |
| 500       | 7.30                 | 0                     | 0                        | 2               |
| 2000      | 10.30                | 0                     | 0                        | 2               |

Dataset: one 60-second synthetic timeline clip, mixed clip gain/track mute/marker ops; real production Comlink worker. Headless Chromium. Long-task sampling covers the operation interval, not full editor rendering or every interaction. Raw results: .local/bench/timeline.json. Later sections record the separate ingest and render measurements.

## Render process scaling and queue latency — 2026-10-25T16:20:26.325Z

Command: pnpm bench:render. 60-second 540p timeline, twelve 5-second segments, synthetic color/sine originals, cold per-owner cache, one render per process count; single-machine process scaling. CPU: 12th Gen Intel(R) Core(TM) i5-12500H; 16 logical CPUs, 15.7 GB RAM. Includes downloads, continuous audio, concat, upload, and polling; startup excluded. One measured run per configuration, no confidence intervals.

| Processes | Wall ms | Speedup | Efficiency | Queue p50/p95/p99 ms | Segment p50/p95/p99 ms |
| --------- | ------- | ------- | ---------- | -------------------- | ---------------------- |
| 1         | 10993   | 1.00    | 1.00       | 3244/5759/5759       | 503/697/697            |
| 2         | 9078    | 1.21    | 0.61       | 1967/3270/3270       | 687/736/736            |
| 4         | 7499    | 1.47    | 0.37       | 1076/2311/2311       | 1069/1235/1235         |
| 8         | 8704    | 1.26    | 0.16       | 18/2178/2178         | 2164/2205/2205         |

Queue samples are the twelve concurrently submitted video segment jobs in each run; this is a bounded local burst, not a production capacity claim. Raw: .local/bench/render.json.

## Three-hour asynchronous ingest — 2026-10-25T16:41:41.534Z

Command: pnpm bench:ingest. Input: 10800.0 s, 44.1 MiB, generated 320x180 1-fps color with looped actual Windows TTS speech (or BENCH_INPUT override; see raw probe). CPU 12th Gen Intel(R) Core(TM) i5-12500H; 16 logical CPUs, 15.7 GB RAM. Two real durable stage workers. ASR=mock, vision=mock. Mock stages do not perform recognition or semantic inference.

Total wall 951.35 s; first proxy usable 400.42 s. Busy-job occupancy 72.0% (sum of stage wall time divided by two worker slots and total wall; includes I/O, not CPU utilization).

| Stage       | Wall seconds |
| ----------- | ------------ |
| probe       | 0.61         |
| proxy       | 397.40       |
| audio       | 941.97       |
| waveform    | 21.95        |
| scenes      | 1.07         |
| vision      | 0.01         |
| transcript  | 3.10         |
| diarization | 0.02         |
| silences    | 3.20         |
| embeddings  | 0.10         |
| summaries   | 0.02         |

Raw probe, providers and timings: .local/bench/ingest.json. This is a low-complexity synthetic scalability check, not a three-hour real-ASR or 1080p production benchmark.

[Render scaling chart](render-scaling.svg). The recorded baseline predates the final silent-audio/stereo hardening; run the scripts again for a new post-change sample.
