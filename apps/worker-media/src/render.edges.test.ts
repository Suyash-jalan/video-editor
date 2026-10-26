import { describe, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { compile, videoArgs, audioArgs } from '@cutline/render-graph';
import {
  fixture,
  clip,
  asset,
  F,
} from '../../../packages/timeline-engine/src/fixtures.test-helper';
import { run } from './process';
describe.skipIf(process.env.RUN_RENDER_SMOKE !== '1')(
  'real render source edge cases',
  () => {
    for (const kind of ['phone', 'image', 'vfr', 'audio'] as const)
      it(`renders ${kind} originals with valid CFR video and 48kHz audio`, async () => {
        const directory = await mkdtemp(join(tmpdir(), 'cutline-edge-')),
          ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg',
          source = join(
            directory,
            kind === 'image'
              ? 'original.png'
              : kind === 'audio'
                ? 'original.wav'
                : 'original.mp4',
          );
        try {
          if (kind === 'phone')
            await run(ffmpeg, [
              '-y',
              '-display_rotation:v:0',
              '90',
              '-i',
              resolve('fixtures/generated/foundation.mp4'),
              '-c',
              'copy',
              source,
            ]);
          if (kind === 'image')
            await run(ffmpeg, [
              '-y',
              '-i',
              resolve('fixtures/generated/foundation.mp4'),
              '-frames:v',
              '1',
              '-threads',
              '1',
              source,
            ]);
          if (kind === 'vfr')
            await run(ffmpeg, [
              '-y',
              '-f',
              'lavfi',
              '-i',
              'testsrc2=size=320x180:rate=30:duration=3',
              '-vf',
              "select='not(mod(n,2))+not(mod(n,5))'",
              '-fps_mode',
              'vfr',
              '-c:v',
              'libx264',
              '-threads',
              '1',
              source,
            ]);
          if (kind === 'audio')
            await run(ffmpeg, [
              '-y',
              '-f',
              'lavfi',
              '-i',
              'sine=frequency=440:sample_rate=44100:duration=3',
              source,
            ]);
          const timeline = fixture();
          timeline.clips = [clip('edge', 0, 60)];
          if (kind === 'audio') timeline.tracks[0]!.kind = 'audio';
          const input = {
            ...asset,
            kind:
              kind === 'image'
                ? ('image' as const)
                : kind === 'audio'
                  ? ('audio' as const)
                  : ('video' as const),
            durationTicks: 180 * F,
            hasAudio: kind === 'phone' || kind === 'audio',
          };
          if (kind === 'phone')
            timeline.clips[0]!.transform.crop = {
              x: 0,
              y: 0,
              width: 360,
              height: 640,
            };
          const plan = compile(timeline, [input], 'draft-540p'),
            paths = { a: source };
          await run(
            ffmpeg,
            videoArgs(
              plan,
              plan.segments[0]!,
              paths,
              join(directory, 'video.mp4'),
              false,
            ),
            { cwd: directory },
          );
          await run(
            ffmpeg,
            audioArgs(plan, [input], paths, join(directory, 'audio.m4a')),
          );
          await run(ffmpeg, [
            '-y',
            '-i',
            join(directory, 'video.mp4'),
            '-i',
            join(directory, 'audio.m4a'),
            '-map',
            '0:v',
            '-map',
            '1:a',
            '-c',
            'copy',
            '-t',
            '2',
            join(directory, 'output.mp4'),
          ]);
          const probe = JSON.parse(
            (
              await run(process.env.FFPROBE_PATH ?? 'ffprobe', [
                '-v',
                'error',
                '-show_streams',
                '-show_format',
                '-of',
                'json',
                join(directory, 'output.mp4'),
              ])
            ).stdout.toString(),
          ) as {
            format: { duration: string };
            streams: {
              codec_type: string;
              width?: number;
              height?: number;
              sample_rate?: string;
              avg_frame_rate?: string;
            }[];
          };
          expect(
            probe.streams.find((s) => s.codec_type === 'video'),
          ).toMatchObject({ width: 960, height: 540, avg_frame_rate: '30/1' });
          expect(
            probe.streams.find((s) => s.codec_type === 'audio')!.sample_rate,
          ).toBe('48000');
          expect(Math.abs(Number(probe.format.duration) - 2)).toBeLessThan(0.1);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      }, 30000);
  },
);
