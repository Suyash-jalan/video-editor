import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const directory = resolve('fixtures/generated');
mkdirSync(directory, { recursive: true });
const args = [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'color=c=0x994466:s=640x360:r=30:d=3',
  '-f',
  'lavfi',
  '-i',
  'color=c=0xeeeeee:s=640x360:r=30:d=3',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=440:sample_rate=48000:duration=6',
  '-filter_complex',
  "[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a]volume=enable='between(t,2,3)':volume=0[a]",
  '-map',
  '[v]',
  '-map',
  '[a]',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-threads',
  '1',
  '-g',
  '30',
  '-sc_threshold',
  '0',
  '-c:a',
  'aac',
  '-movflags',
  '+faststart',
  resolve(directory, 'foundation.mp4'),
];
const result = spawnSync(process.env.FFMPEG_PATH ?? 'ffmpeg', args, {
  stdio: 'inherit',
  windowsHide: true,
});
if (result.error || result.status !== 0) {
  console.error(result.error?.message ?? 'FFmpeg fixture generation failed');
  process.exit(1);
}
writeFileSync(
  resolve(directory, 'README.txt'),
  'Synthetic six-second color/sine fixture. Silence from 2 to 3 seconds. No actual speech or ASR ground truth.\n',
);
console.log(`Generated ${directory}`);
// TODO(phase-2): Add repeated-take transcript sidecars, speech and edge-case fixtures.
