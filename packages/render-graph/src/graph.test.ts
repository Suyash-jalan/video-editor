import { describe, expect, it } from 'vitest';
import { compile, videoArgs, audioArgs, atempo, ass, subtitles } from './index';
import {
  asset,
  clip,
  fixture,
  F,
  track,
} from '../../timeline-engine/src/fixtures.test-helper';
describe('deterministic render graph', () => {
  it('produces a golden render plan and argument arrays', () => {
    const t = fixture();
    t.clips = [clip('first', 0, 90), clip('second', 90, 90)];
    const plan = compile(t, [asset], 'draft-540p');
    expect(plan.segments.map((s) => [s.startTicks, s.endTicks])).toEqual([
      [0, 90 * F],
      [90 * F, 180 * F],
    ]);
    expect(
      videoArgs(
        plan,
        plan.segments[0]!,
        { a: '/originals/a' },
        'segment.mp4',
        false,
      ),
    ).toMatchSnapshot();
    expect(
      audioArgs(plan, [asset], { a: '/originals/a' }, 'audio.m4a'),
    ).toMatchSnapshot();
    expect(compile(t, [asset], 'draft-540p')).toEqual(plan);
  });
  it('only invalidates affected segment fingerprints after one clip changes', () => {
    const t = fixture();
    t.clips = [clip('a1', 0, 90), clip('a2', 90, 90), clip('a3', 180, 90)];
    const before = compile(t, [asset], 'draft-540p');
    t.clips[1]!.transform.scale = 1.1;
    const after = compile(t, [asset], 'draft-540p');
    expect(
      after.segments.map(
        (s, i) => s.fingerprint === before.segments[i]!.fingerprint,
      ),
    ).toEqual([true, false, true]);
    t.clips[1]!.volumeDb = -12;
    expect(
      compile(t, [asset], 'draft-540p').segments.map((s) => s.fingerprint),
    ).toEqual(after.segments.map((s) => s.fingerprint));
  });
  it('handles fixed segment boundaries, ranges, image overlays, effects and fades', () => {
    const t = fixture();
    t.tracks.push({ ...track('b'), kind: 'broll', order: 1 });
    t.clips = [
      clip('long', 0, 900),
      {
        ...clip('overlay', 450, 60, 'b'),
        assetId: 'image',
        transform: {
          x: 20,
          y: 10,
          scale: 1.2,
          rotation: 10,
          crop: { x: 0, y: 0, width: 100, height: 100 },
        },
        effects: [{ type: 'brightness', amount: 0.1 }],
        fades: { inTicks: F, outTicks: F },
      },
    ];
    const image = { ...asset, id: 'image', kind: 'image' as const };
    const plan = compile(t, [asset, image], 'shorts-1080x1920', {
      startTicks: 30 * F,
      endTicks: 870 * F,
    });
    expect(plan.width).toBe(1080);
    const segment = plan.segments.find((s) =>
      s.clips.some((c) => c.kind === 'image'),
    )!;
    const args = videoArgs(
      plan,
      segment,
      { a: '/a', image: '/image' },
      'out.mp4',
      true,
    );
    expect(args).toContain('-loop');
    expect(args.join(' ')).toContain('geq=');
    expect(args.join(' ')).toContain('rotate=');
    expect(args.join(' ')).toContain('ass=filename=captions.ass');
    expect(() => videoArgs(plan, segment, {}, 'out', false)).toThrow(
      'path missing',
    );
  });
  it('renders empty visual segments and audio-less sources honestly', () => {
    const t = fixture();
    t.tracks = [{ ...track(), kind: 'audio' }];
    const source = { ...asset, kind: 'audio' as const };
    const p = compile(t, [source], 'youtube-1080p');
    expect(p.segments[0]!.clips).toEqual([]);
    expect(videoArgs(p, p.segments[0]!, {}, 'out', false)).toContain('0:v');
    expect(
      audioArgs(p, [{ ...source, hasAudio: false }], {}, 'audio').join(' '),
    ).toContain('amix=inputs=1');
  });
  it('compiles speed-correct audio with fades, gain, denoise and mute', () => {
    const t = fixture();
    t.clips[0]!.speed = 4;
    t.clips[0]!.volumeDb = -3;
    t.clips[0]!.fades = { inTicks: F, outTicks: F };
    t.clips[0]!.effects = [{ type: 'denoise', amount: 0.5 }];
    const p = compile(t, [asset], 'draft-540p'),
      args = audioArgs(p, [asset], { a: '/a' }, 'out');
    expect(args.join(' ')).toContain('atempo=2,atempo=2');
    expect(args.join(' ')).toContain('afftdn');
    expect(args.join(' ')).toContain('afade=t=out');
    expect(atempo(0.25)).toEqual(['atempo=0.5', 'atempo=0.5']);
    expect(atempo(1)).toEqual(['atempo=1']);
    expect(() => audioArgs(p, [asset], {}, 'out')).toThrow();
    t.tracks[0]!.muted = true;
    expect(
      audioArgs(compile(t, [asset], 'draft-540p'), [asset], {}, 'out').join(
        ' ',
      ),
    ).not.toContain('volume=-3dB');
  });
  it('rejects empty, reversed and out-of-bounds render ranges', () => {
    const t = fixture();
    expect(() => compile({ ...t, clips: [] }, [asset], 'draft-540p')).toThrow();
    expect(() =>
      compile(t, [asset], 'draft-540p', { startTicks: F, endTicks: 0 }),
    ).toThrow();
    expect(() =>
      compile(t, [asset], 'draft-540p', { startTicks: 0, endTicks: 400 * F }),
    ).toThrow();
  });
  it('escapes hostile ASS text and exports proper sidecar timestamps', () => {
    const captions = [
      {
        id: 'c',
        startTicks: 0,
        endTicks: 705600000,
        style: 'bold' as const,
        words: [
          {
            text: '{\\pos(1,2)} quotes: ; $()\n你好 😀',
            startTicks: 0,
            endTicks: 705600000,
          },
        ],
      },
    ];
    const result = ass(captions, 0, 705600000, 960, 540);
    expect(result).not.toContain('{\\pos');
    expect(result).toContain('你好');
    expect(result).toContain('\\N');
    expect(subtitles(captions, 'srt')).toContain(
      '00:00:00,000 --> 00:00:01,000',
    );
    expect(subtitles(captions, 'vtt')).toMatch(/^WEBVTT/);
    expect(ass(captions, 2 * 705600000, 3 * 705600000, 960, 540)).not.toContain(
      'Dialogue:',
    );
  });
});
