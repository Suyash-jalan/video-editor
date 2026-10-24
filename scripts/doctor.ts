import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { configSchema } from '../apps/api/src/config';
import { checkDependencies } from '../apps/api/src/readiness';
if (existsSync('.env')) loadEnvFile('.env');
let failures = 0;
function result(name: string, ok: boolean, fix: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${fix}`}`);
  if (!ok) failures++;
}
const [nodeMajor = 0, nodeMinor = 0] = process.versions.node
  .split('.')
  .map(Number);
result(
  'Node >=22.12',
  nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 12),
  'Install Node 22.12+',
);
for (const [name, command, args, fix] of [
  [
    'Docker engine',
    'docker',
    ['info'],
    'Start Docker Desktop with Linux containers, then docker compose up -d',
  ],
  [
    'FFmpeg',
    process.env.FFMPEG_PATH ?? 'ffmpeg',
    ['-version'],
    'Install FFmpeg and add it to PATH (or set FFMPEG_PATH)',
  ],
  [
    'ffprobe',
    process.env.FFPROBE_PATH ?? 'ffprobe',
    ['-version'],
    'Install ffprobe and add it to PATH (or set FFPROBE_PATH)',
  ],
  [
    'Python',
    process.env.PYTHON_PATH ?? 'python',
    ['--version'],
    'Install Python 3.11/3.12 for phase 2 ML dependencies',
  ],
] as const) {
  const check = spawnSync(command, [...args], {
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  result(name, check.status === 0, fix);
}
const config = configSchema.parse(process.env);
const services = await checkDependencies(config);
for (const [name, status] of Object.entries(services))
  result(
    name,
    status.ok,
    `${status.detail ?? 'unreachable'}; run docker compose up -d and inspect docker compose logs`,
  );
console.log(
  `${failures === 0 ? 'Ready.' : `${failures} check(s) failed. Phase 0 gate is not passed.`}`,
);
process.exitCode = failures ? 1 : 0;
