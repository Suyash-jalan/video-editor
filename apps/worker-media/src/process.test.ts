import { expect, it } from 'vitest';
import { run } from './process';
it('uses argument arrays without shell interpretation', async () => {
  const text = 'quotes: ; $(echo injected) 你好';
  expect(
    (
      await run(process.execPath, [
        '-e',
        'process.stdout.write(process.argv[1])',
        text,
      ])
    ).stdout.toString(),
  ).toBe(text);
});
it('waits for a canceled child to close before rejecting', async () => {
  const controller = new AbortController(),
    process = run('node', ['-e', 'setTimeout(()=>{},10000)'], {
      signal: controller.signal,
    });
  setTimeout(() => controller.abort(), 50);
  await expect(process).rejects.toThrow('canceled');
});
it('times out and surfaces child errors', async () => {
  await expect(
    run(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], {
      timeoutMs: 50,
    }),
  ).rejects.toThrow('timed out');
  await expect(
    run(process.execPath, ['-e', 'process.exit(2)']),
  ).rejects.toThrow('exited 2');
});
