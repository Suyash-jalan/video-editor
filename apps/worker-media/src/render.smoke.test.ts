import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compile, videoArgs, audioArgs, ass } from '@cutline/render-graph';
import {
  fixture,
  clip,
  asset,
  F,
} from '../../../packages/timeline-engine/src/fixtures.test-helper';
import { run } from './process';
describe.skipIf(process.env.RUN_RENDER_SMOKE !== '1')(
  'actual FFmpeg render compilation',
  () => {
    it('renders segments with captions and speed/audio, joins without seams, verifies streams/duration', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'cutline-smoke-'));
      try {
        const t = fixture();
        t.clips = [
          clip('one', 0, 90),
          { ...clip('two', 90, 90), inTicks: 90 * F, outTicks: 180 * F },
        ];
        t.clips[0]!.effects = [
          {
            type: 'duck',
            gainDb: -12,
            ranges: [{ startTicks: 0, endTicks: 30 * F }],
          },
        ];
        t.captions = [
          {
            id: 'caption',
            startTicks: 0,
            endTicks: 30 * F,
            style: 'clean',
            words: [
              { text: "Safe: ' ; $() 你好", startTicks: 0, endTicks: 30 * F },
            ],
          },
        ];
        const plan = compile(
            t,
            [{ ...asset, durationTicks: 180 * F }],
            'draft-540p',
          ),
          paths = { a: resolve('fixtures/generated/foundation.mp4') };
        for (const segment of plan.segments) {
          const folder = join(directory, String(segment.index));
          await import('node:fs/promises').then((fs) => fs.mkdir(folder));
          await writeFile(
            join(folder, 'captions.ass'),
            ass(
              segment.captions,
              segment.startTicks,
              segment.endTicks,
              plan.width,
              plan.height,
            ),
          );
          await run(
            process.env.FFMPEG_PATH ?? 'ffmpeg',
            videoArgs(
              plan,
              segment,
              paths,
              join(directory, `${segment.index}.mp4`),
              segment.captions.length > 0,
            ),
            { cwd: folder },
          );
        }
        await run(
          process.env.FFMPEG_PATH ?? 'ffmpeg',
          audioArgs(plan, [asset], paths, join(directory, 'audio.m4a')),
        );
        await writeFile(
          join(directory, 'list.txt'),
          "file '0.mp4'\nfile '1.mp4'\n",
        );
        await run(process.env.FFMPEG_PATH ?? 'ffmpeg', [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          join(directory, 'list.txt'),
          '-i',
          join(directory, 'audio.m4a'),
          '-map',
          '0:v',
          '-map',
          '1:a',
          '-c',
          'copy',
          '-t',
          '6',
          join(directory, 'out.mp4'),
        ]);
        const probe = JSON.parse(
          (
            await run(process.env.FFPROBE_PATH ?? 'ffprobe', [
              '-v',
              'error',
              '-show_format',
              '-show_streams',
              '-of',
              'json',
              join(directory, 'out.mp4'),
            ])
          ).stdout.toString(),
        ) as {
          format: { duration: string };
          streams: {
            codec_type: string;
            start_time: string;
            duration: string;
          }[];
        };
        expect(probe.streams.map((s) => s.codec_type).sort()).toEqual([
          'audio',
          'video',
        ]);
        expect(Math.abs(Number(probe.format.duration) - 6)).toBeLessThanOrEqual(
          1 / 30,
        );
        expect(
          Math.abs(
            Number(probe.streams[0]!.start_time) -
              Number(probe.streams[1]!.start_time),
          ),
        ).toBeLessThanOrEqual(1 / 30);
        // Decode frame timestamps across the join to catch gaps/duplicates in PTS.
        const frames = (
          await run(process.env.FFPROBE_PATH ?? 'ffprobe', [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_entries',
            'frame=best_effort_timestamp_time',
            '-of',
            'csv=p=0',
            join(directory, 'out.mp4'),
          ])
        ).stdout
          .toString()
          .trim()
          .split(/\r?\n/)
          .map((s) => Number(s.split(',')[0]))
          .filter(Number.isFinite);
        expect(frames).toHaveLength(180);
        for (let i = 1; i < frames.length; i++)
          expect(frames[i]! - frames[i - 1]!).toBeCloseTo(1 / 30, 4);
        expect(
          (await readFile(join(directory, 'out.mp4'))).length,
        ).toBeGreaterThan(1000);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }, 60000);
  },
);
