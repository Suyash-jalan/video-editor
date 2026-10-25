import { chromium } from '@playwright/test';
import { writeFile, mkdir } from 'node:fs/promises';
import { cpus, totalmem, platform, arch } from 'node:os';
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  await page.goto(`${process.env.WEB_URL ?? 'http://localhost:5173'}/bench`);
  await page.getByRole('button', { name: 'Run benchmark' }).click();
  await page
    .getByTestId('benchmark-result')
    .filter({ hasText: 'timestamp' })
    .waitFor({ timeout: 60000 });
  const result = JSON.parse(
    await page.getByTestId('benchmark-result').innerText(),
  ) as {
    results: {
      ops: number;
      applyMs: number;
      maxMainThreadLongTaskMs: number | null;
      droppedFrames: number;
      framesObserved: number;
    }[];
  };
  const report = {
    ...result,
    hardware: {
      platform: platform(),
      arch: arch(),
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      totalMemoryGB: totalmem() / 1024 ** 3,
    },
  };
  await mkdir('.local/bench', { recursive: true });
  await writeFile(
    '.local/bench/timeline.json',
    JSON.stringify(report, null, 2),
  );
  await writeFile(
    'docs/BENCHMARKS.md',
    `# Benchmarks\n\n## Timeline Web Worker — ${new Date().toISOString()}\n\nCommand: pnpm bench:timeline (pnpm dev running)\n\nHardware: ${report.hardware.cpu}, ${report.hardware.logicalCpus} logical CPUs, ${report.hardware.totalMemoryGB.toFixed(1)} GB RAM, ${report.hardware.platform}/${report.hardware.arch}.\n\n| Mixed ops | Worker round-trip ms | Max main long-task ms | Estimated dropped frames | Observed frames |\n| --- | --- | --- | --- | --- |\n${result.results.map((r) => `| ${r.ops} | ${r.applyMs.toFixed(2)} | ${r.maxMainThreadLongTaskMs ?? 'unsupported'} | ${r.droppedFrames} | ${r.framesObserved} |`).join('\n')}\n\nDataset: one 60-second synthetic timeline clip, mixed clip gain/track mute/marker ops; real production Comlink worker. Headless Chromium. Long-task sampling covers the operation interval, not full editor rendering or every interaction. Raw results: .local/bench/timeline.json. No three-hour ingest or multi-worker render claims yet.\n`,
  );
  console.log(JSON.stringify(report, null, 2));
  if (
    result.results.some(
      (r) =>
        r.maxMainThreadLongTaskMs === null || r.maxMainThreadLongTaskMs > 50,
    )
  )
    process.exitCode = 1;
} finally {
  await browser.close();
}
