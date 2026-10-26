import { ticksToSeconds } from '@cutline/timeline-engine';
import type { Asset } from '@cutline/schema';
import { presets, type RenderPlan, type RenderSegment } from './plan';
const sec = (ticks: number) =>
  ticksToSeconds(Math.round(ticks))
    .toFixed(9)
    .replace(/0+$/, '')
    .replace(/\.$/, '');
const ratio = (plan: RenderPlan) =>
  `${plan.fps.numerator}/${plan.fps.denominator}`;
export function videoArgs(
  plan: RenderPlan,
  segment: RenderSegment,
  paths: Record<string, string>,
  output: string,
  withCaptions: boolean,
) {
  const length = segment.endTicks - segment.startTicks,
    w = plan.width,
    h = plan.height;
  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=black:s=${w}x${h}:r=${ratio(plan)}:d=${sec(length)}`,
  ];
  for (const item of segment.clips) {
    if (!paths[item.clip.assetId])
      throw new Error('Original asset path missing');
    if (item.kind === 'image') args.push('-loop', '1');
    args.push('-i', paths[item.clip.assetId]!);
  }
  const filters: string[] = [];
  let base = '0:v';
  segment.clips.forEach((item, i) => {
    const c = item.clip,
      t = c.transform,
      scaleW = Math.max(2, Math.round((w * t.scale) / 2) * 2),
      scaleH = Math.max(2, Math.round((h * t.scale) / 2) * 2),
      chain: string[] = [];
    chain.push(
      `trim=start=${sec(item.sourceStartTicks)}:end=${sec(item.sourceEndTicks)}`,
      `setpts=(PTS-STARTPTS)/${c.speed}`,
      `fps=${ratio(plan)}`,
    );
    if (t.crop)
      chain.push(
        `crop=${t.crop.width}:${t.crop.height}:${t.crop.x}:${t.crop.y}`,
      );
    chain.push(
      `scale=${scaleW}:${scaleH}:force_original_aspect_ratio=decrease`,
      `pad=${scaleW}:${scaleH}:(ow-iw)/2:(oh-ih)/2`,
      `setsar=1`,
      `format=rgba`,
    );
    if (t.rotation)
      chain.push(
        `rotate=${t.rotation}*PI/180:ow=rotw(${t.rotation}*PI/180):oh=roth(${t.rotation}*PI/180):c=black@0`,
      );
    for (const effect of c.effects)
      if (effect.type === 'brightness')
        chain.push(`eq=brightness=${effect.amount}`);
    if (c.fades.inTicks || c.fades.outTicks) {
      const incoming = c.fades.inTicks
          ? `min(1,max(0,(T+${sec(item.elapsedTicks)})/${sec(c.fades.inTicks)}))`
          : '1',
        outgoing = c.fades.outTicks
          ? `min(1,max(0,(${sec(item.totalTicks)}-T-${sec(item.elapsedTicks)})/${sec(c.fades.outTicks)}))`
          : '1';
      chain.push(
        `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${incoming}*${outgoing}'`,
      );
    }
    chain.push(`setpts=PTS+${sec(item.offsetTicks)}/TB`);
    filters.push(`[${i + 1}:v]${chain.join(',')}[v${i}]`);
    filters.push(
      `[${base}][v${i}]overlay=x=(W-w)/2+${(t.x * plan.width) / plan.timeline.settings.width}:y=(H-h)/2+${(t.y * plan.height) / plan.timeline.settings.height}:eof_action=pass:enable='gte(t,${sec(item.offsetTicks)})*lt(t,${sec(item.offsetTicks + item.durationTicks)})'[o${i}]`,
    );
    base = `o${i}`;
  });
  if (withCaptions) {
    filters.push(`[${base}]ass=filename=captions.ass[captioned]`);
    base = 'captioned';
  }
  if (filters.length)
    args.push('-filter_complex', filters.join(';'), '-map', `[${base}]`);
  else args.push('-map', '0:v');
  args.push(
    '-an',
    '-frames:v',
    String(
      Math.round(
        (length * plan.fps.numerator) / (705600000 * plan.fps.denominator),
      ),
    ),
    '-c:v',
    'libx264',
    '-preset',
    plan.preset === 'draft-540p' ? 'ultrafast' : 'medium',
    '-crf',
    String(presets[plan.preset].crf),
    '-pix_fmt',
    'yuv420p',
    '-r',
    ratio(plan),
    '-g',
    String(Math.round(plan.fps.numerator / plan.fps.denominator)),
    '-sc_threshold',
    '0',
    '-threads',
    '2',
    '-movflags',
    '+faststart',
    output,
  );
  return args;
}
export function atempo(speed: number): string[] {
  const filters: string[] = [];
  while (speed > 2) {
    filters.push('atempo=2');
    speed /= 2;
  }
  while (speed < 0.5) {
    filters.push('atempo=0.5');
    speed /= 0.5;
  }
  filters.push(`atempo=${speed}`);
  return filters;
}
export function audioArgs(
  plan: RenderPlan,
  assets: Asset[],
  paths: Record<string, string>,
  output: string,
) {
  const assetMap = new Map(assets.map((a) => [a.id, a])),
    tracks = new Map(plan.timeline.tracks.map((t) => [t.id, t]));
  const clips = plan.timeline.clips.filter(
    (c) =>
      !tracks.get(c.trackId)!.muted &&
      assetMap.get(c.assetId)!.hasAudio &&
      c.startTicks < plan.endTicks,
  );
  const args = [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `anullsrc=r=48000:cl=stereo:d=${sec(plan.endTicks)}`,
    ],
    filters: string[] = [],
    labels = ['[0:a]'];
  clips.forEach((c, i) => {
    if (!paths[c.assetId]) throw new Error('Original asset path missing');
    args.push('-i', paths[c.assetId]!);
    const duration = (c.outTicks - c.inTicks) / c.speed,
      chain = [
        `atrim=start=${sec(c.inTicks)}:end=${sec(c.outTicks)}`,
        'asetpts=PTS-STARTPTS',
        ...atempo(c.speed),
        'aformat=sample_rates=48000:channel_layouts=stereo',
        `volume=${c.volumeDb + tracks.get(c.trackId)!.gainDb}dB`,
      ];
    if (c.effects.some((e) => e.type === 'denoise')) chain.push('afftdn');
    for (const effect of c.effects)
      if (effect.type === 'duck' && effect.ranges.length) {
        const active = effect.ranges
          .map(
            (r) =>
              `between(t+${sec(c.startTicks)},${sec(r.startTicks)},${sec(r.endTicks)})`,
          )
          .join('+');
        chain.push(
          `volume='if(gt(${active},0),${10 ** (effect.gainDb / 20)},1)':eval=frame`,
        );
      }
    if (c.fades.inTicks)
      chain.push(`afade=t=in:st=0:d=${sec(c.fades.inTicks)}`);
    if (c.fades.outTicks)
      chain.push(
        `afade=t=out:st=${sec(Math.max(0, duration - c.fades.outTicks))}:d=${sec(c.fades.outTicks)}`,
      );
    chain.push(
      `adelay=${Math.round((c.startTicks * 48000) / 705600000)}S:all=1`,
    );
    filters.push(`[${i + 1}:a]${chain.join(',')}[a${i}]`);
    labels.push(`[a${i}]`);
  });
  filters.push(
    `${labels.join('')}amix=inputs=${labels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=start=${sec(plan.startTicks)}:end=${sec(plan.endTicks)},asetpts=PTS-STARTPTS${clips.length ? ",loudnorm=I=-14:TP=-1:LRA=11,aeval='if(isnan(val(0))+isinf(val(0)),0,val(0))|if(isnan(val(1))+isinf(val(1)),0,val(1))':c=stereo" : ''}[audio]`,
  );
  return [
    ...args,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[audio]',
    '-vn',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-channel_layout',
    'stereo',
    '-t',
    sec(plan.endTicks - plan.startTicks),
    output,
  ];
}
