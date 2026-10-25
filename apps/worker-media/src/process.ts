import { spawn } from 'node:child_process';
export function run(
  command: string,
  args: string[],
  options: { timeoutMs?: number; binary?: boolean } = {},
) {
  return new Promise<{ stdout: Buffer; stderr: string }>((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let stderr = '',
      bytes = 0,
      settled = false;
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`Process timed out: ${command}`));
    }, options.timeoutMs ?? 1800000);
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ stdout: Buffer.concat(chunks), stderr });
    }
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 64 * 1024 ** 2) {
        child.kill();
        finish(new Error('Process output exceeded 64 MB cap'));
      } else chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-8 * 1024 ** 2);
    });
    child.on('error', finish);
    child.on('close', (code) =>
      finish(
        code === 0
          ? undefined
          : new Error(`${command} exited ${code}: ${stderr.slice(-4000)}`),
      ),
    );
  });
}
export const ffmpeg = (args: string[]) =>
  run(process.env.FFMPEG_PATH ?? 'ffmpeg', [
    '-hide_banner',
    '-nostdin',
    '-y',
    ...args,
  ]);
