import {
  plannerConfig,
  withProviderReliability,
  providerHttpFailure,
} from '../packages/agent/src/index';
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
try {
  const config = plannerConfig();
  result(`AI planner (${config.name}, ${config.model})`, true, '');
} catch (error) {
  result('AI planner configuration', false, String(error));
}
for (const kind of ['ASR', 'VISION']) {
  if ((process.env[`${kind}_PROVIDER`] ?? 'groq') === 'groq')
    result(
      `${kind} Groq credentials`,
      Boolean(process.env.GROQ_API_KEY),
      'Set GROQ_API_KEY in .env',
    );
}
async function probe(name: string, call: () => Promise<void>) {
  try {
    await call();
    result(`${name} provider probe`, true, '');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error),
      category = /HTTP 401|HTTP 403|invalid credentials/i.test(message)
        ? 'invalid credentials/model access'
        : /HTTP 429|rate limit/i.test(message)
          ? 'rate limited; retry after the provider window'
          : message;
    result(`${name} provider probe`, false, category);
  }
}
const configuredPlanner = process.env.LLM_PROVIDER ?? 'groq';
const plannerProbeReady =
  (configuredPlanner === 'groq' && Boolean(process.env.GROQ_API_KEY)) ||
  (configuredPlanner === 'compatible' &&
    Boolean(
      process.env.LLM_BASE_URL &&
      process.env.LLM_MODEL_PLANNER &&
      process.env.LLM_INPUT_PRICE_PER_MILLION !== undefined &&
      process.env.LLM_OUTPUT_PRICE_PER_MILLION !== undefined,
    ));
if (plannerProbeReady) {
  await probe('Planner', async () => {
    const config = plannerConfig(),
      response = await config.provider.complete(
        [
          {
            role: 'system',
            content: 'Return exactly this JSON object: {"ok":true}',
          },
          {
            role: 'user',
            content: 'Health check. Return the requested JSON only.',
          },
        ],
        AbortSignal.timeout(15000),
        { projectId: 'doctor-probe' },
      );
    if (!JSON.parse(response.text).ok)
      throw new Error('Planner returned an invalid probe response');
  });
}
const configuredAsr = process.env.ASR_PROVIDER ?? 'groq';
if (configuredAsr === 'groq' && process.env.GROQ_API_KEY) {
  const { groqTranscribe } = await import('../apps/worker-media/src/groq-asr');
  await probe('Speech', async () => {
    await groqTranscribe(
      'fixtures/generated/foundation.mp4',
      'doctor-asset',
      'doctor-probe',
    );
  });
}
const configuredVision = process.env.VISION_PROVIDER ?? 'groq';
const visionReady =
  (configuredVision === 'groq' && Boolean(process.env.GROQ_API_KEY)) ||
  (configuredVision === 'compatible' &&
    Boolean(process.env.VISION_BASE_URL && process.env.VISION_MODEL));
if (visionReady) {
  await probe('Vision', async () => {
    const image = spawnSync(
      process.env.FFMPEG_PATH ?? 'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        'fixtures/generated/foundation.mp4',
        '-frames:v',
        '1',
        '-vf',
        'scale=256:256:force_original_aspect_ratio=decrease',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        'pipe:1',
      ],
      { timeout: 15000, windowsHide: true },
    );
    if (image.status !== 0 || !image.stdout.length)
      throw new Error('Could not prepare the local vision probe frame');
    const groq = configuredVision === 'groq',
      url = groq
        ? 'https://api.groq.com/openai/v1'
        : process.env.VISION_BASE_URL!,
      model = process.env.VISION_MODEL || 'qwen/qwen3.8-27b',
      key = groq ? process.env.GROQ_API_KEY : process.env.VISION_API_KEY;
    await withProviderReliability(
      groq ? 'groq' : 'vision-compatible',
      async () => {
        const response = await fetch(
          `${url.replace(/\/$/, '')}/chat/completions`,
          {
            method: 'POST',
            headers: {
              ...(key ? { authorization: `Bearer ${key}` } : {}),
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              model,
              max_tokens: 16,
              temperature: 0,
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: 'Reply with the single word OK.' },
                    {
                      type: 'image_url',
                      image_url: {
                        url: `data:image/jpeg;base64,${image.stdout.toString('base64')}`,
                      },
                    },
                  ],
                },
              ],
            }),
            signal: AbortSignal.timeout(15000),
          },
        );
        providerHttpFailure(response, 'Vision provider');
        const body = (await response.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        if (!body.choices?.[0]?.message?.content)
          throw new Error('Vision provider returned no response content');
      },
      { projectId: 'doctor-probe' },
    );
  });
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
