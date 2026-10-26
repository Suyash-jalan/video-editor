import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { resolve } from 'node:path';
import { configSchema } from '../apps/api/src/config';
import { checkDependencies } from '../apps/api/src/readiness';
import { allowedWebOrigins } from '../apps/api/src/origin';
if (existsSync('.env')) loadEnvFile('.env');
const venvPython = resolve(
  process.platform === 'win32'
    ? '.venv/Scripts/python.exe'
    : '.venv/bin/python',
);
if (!process.env.PYTHON_PATH && existsSync(venvPython))
  process.env.PYTHON_PATH = venvPython;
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
if (process.env.ASR_PROVIDER === 'faster-whisper') {
  const deps = spawnSync(
    process.env.PYTHON_PATH ?? 'python',
    [
      '-c',
      'import faster_whisper, av; print(faster_whisper.__version__, av.__version__)',
    ],
    { encoding: 'utf8', timeout: 30000, windowsHide: true },
  );
  result(
    'Local ASR Python dependencies',
    deps.status === 0,
    'Install apps/worker-ml/requirements.txt in the selected Python environment',
  );
}
const services = await checkDependencies(config);
for (const [name, status] of Object.entries(services))
  result(
    name,
    status.ok,
    `${status.detail ?? 'unreachable'}; run docker compose up -d and inspect docker compose logs`,
  );
for (const origin of allowedWebOrigins(config.WEB_ORIGIN)) {
  let allowed = false;
  try {
    const response = await fetch(
      `${config.S3_ENDPOINT}/${config.S3_BUCKET}/cors-probe`,
      {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers':
            'content-type,x-amz-checksum-sha256',
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    allowed =
      response.ok &&
      response.headers.get('access-control-allow-origin') === origin;
  } catch {
    /* Connectivity failure is reported with the same actionable CORS check. */
  }
  result(
    `Storage upload CORS ${origin}`,
    allowed,
    'Apply the storage origin configuration with docker compose up -d --no-deps minio; then retry the upload',
  );
}
console.log(
  `${failures === 0 ? 'Ready.' : `${failures} check(s) failed. Fix these before starting the app.`}`,
);
process.exitCode = failures ? 1 : 0;
