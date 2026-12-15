import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
if (existsSync('.env')) loadEnvFile('.env');
for (const kind of ['LLM', 'ASR', 'VISION']) {
  if (
    (process.env[`${kind}_PROVIDER`] ?? 'groq') === 'groq' &&
    !process.env.GROQ_API_KEY
  )
    throw new Error(
      'Set GROQ_API_KEY in .env before starting the AI editor. See .env.example.',
    );
}
const venvPython = resolve(
  process.platform === 'win32'
    ? '.venv/Scripts/python.exe'
    : '.venv/bin/python',
);
if (!process.env.PYTHON_PATH && existsSync(venvPython))
  process.env.PYTHON_PATH = venvPython;
const pnpmCli = process.env.npm_execpath;
if (!pnpmCli) throw new Error('Run this command with pnpm dev.');
const commands = [
  [process.execPath, [pnpmCli, '--filter', '@cutline/api', 'dev']],
  [process.execPath, [pnpmCli, '--filter', '@cutline/web', 'dev']],
  [process.execPath, [pnpmCli, '--filter', '@cutline/worker-media', 'dev']],
];
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) {
    if (!child.pid) continue;
    if (process.platform === 'win32')
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    else {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch (error) {
        if (error.code !== 'ESRCH') console.error(error);
      }
    }
  }
}
for (const [command, args] of commands) {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: process.env,
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  children.push(child);
  child.once('error', (error) => {
    console.error(error);
    stop(1);
  });
  child.once('exit', (code) => {
    if (!stopping) stop(code ?? 1);
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop(0));
