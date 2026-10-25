import { spawn } from 'node:child_process';
export function run(
  command: string,
  args: string[],
  options: {
    timeoutMs?: number;
    binary?: boolean;
    cwd?: string;
    signal?: AbortSignal;
  } = {},
) {
  return new Promise<{ stdout: Buffer; stderr: string }>((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(options.cwd ? { cwd: options.cwd } : {}),
    });
    const chunks: Buffer[] = [];
    let stderr = '',
      bytes = 0,
      settled = false;
    let forcedError: Error | undefined;
    const stop = (error: Error) => {
      forcedError = error;
      child.kill();
    };
    const abort = () => {
      stop(new Error('Process canceled'));
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => {
      stop(new Error(`Process timed out: ${command}`));
    }, options.timeoutMs ?? 1800000);
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve({ stdout: Buffer.concat(chunks), stderr });
    }
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 64 * 1024 ** 2) {
        stop(new Error('Process output exceeded 64 MB cap'));
      } else chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-8 * 1024 ** 2);
    });
    child.on('error', finish);
    child.on('close', (code) =>
      finish(
        forcedError ??
          (code === 0
            ? undefined
            : new Error(`${command} exited ${code}: ${stderr.slice(-4000)}`)),
      ),
    );
    if (options.signal?.aborted) abort();
  });
}
export const ffmpeg = (args: string[]) =>
  run(process.env.FFMPEG_PATH ?? 'ffmpeg', [
    '-hide_banner',
    '-nostdin',
    '-y',
    ...args,
  ]);
