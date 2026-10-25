import {
  decisionSchema,
  planSchema,
  type AgentPlan,
  type Asset,
  type Decision,
  type Op,
  type Timeline,
  type Transcript,
} from '@cutline/schema';
import {
  applyGroup,
  duration,
  snapToFrame,
  validate,
} from '@cutline/timeline-engine';
import {
  captionsFor,
  fillers,
  mergeRanges,
  repeatedTakes,
  TPS,
  type Range,
} from './tools';
export interface Context {
  timeline: Timeline;
  assets: Asset[];
  transcripts: Transcript[];
  analyses: { assetId: string; silences?: Range[] }[];
  referenceAssetId?: string;
}
export function planFor(
  prompt: string,
  decision: Decision,
  provider: string,
): AgentPlan {
  return planSchema.parse({
    goal: prompt,
    assumptions: [
      `Planner provider: ${provider}${provider === 'mock' ? ' (deterministic offline rules, not a live language model)' : ''}`,
      'Original footage is preserved; edits are proposed as one undoable group',
      'Cuts follow the first video track and ripple all linked tracks',
    ],
    steps: decision.actions.map((action, i) => ({
      id: String(i + 1),
      intent: action,
      toolNeeds: [
        action === 'remove_repeated'
          ? 'find_repeated_takes'
          : action === 'captions'
            ? 'get_transcript_range'
            : action,
        'propose_ops',
      ],
      expectedEffect: `Propose ${action.replaceAll('_', ' ')} timeline operations`,
    })),
    constraints: {
      ...(decision.targetDurationSec
        ? { targetDurationSec: decision.targetDurationSec }
        : {}),
      aspect: decision.aspect,
    },
    risks: [
      'Proxy preview approximates the final render',
      'Locked/protected material causes validation failure rather than a forced edit',
    ],
  });
}
export function propose(context: Context, raw: unknown, maxOps = 500) {
  const decision = decisionSchema.parse(raw),
    ops: Op[] = [],
    warnings: string[] = [],
    timeline = context.timeline;
  const primary = timeline.tracks
    .filter((t) => t.kind === 'video')
    .sort((a, b) => a.order - b.order)[0];
  if (!primary)
    throw new Error(
      'Insert footage on a video track before asking for an edit',
    );
  const cuts: Range[] = [];
  for (const clip of timeline.clips.filter((c) => c.trackId === primary.id)) {
    if (clip.assetId === context.referenceAssetId)
      throw new Error('Reference media cannot become output footage');
    const words =
        context.transcripts.find((t) => t.assetId === clip.assetId)?.words ??
        [],
      analysis = context.analyses.find((a) => a.assetId === clip.assetId);
    const ranges: Range[] = [];
    if (
      decision.actions.includes('remove_repeated') ||
      decision.actions.includes('tighten_hook')
    )
      ranges.push(...repeatedTakes(words).flatMap((group) => group.remove));
    if (
      decision.actions.includes('remove_silences') ||
      decision.actions.includes('tighten_hook')
    )
      ranges.push(
        ...(analysis?.silences ?? [])
          .filter((r) => r.endTicks - r.startTicks > 0.5 * TPS)
          .map((r) => ({
            startTicks: r.startTicks + 0.1 * TPS,
            endTicks: r.endTicks - 0.1 * TPS,
          })),
      );
    if (
      decision.actions.includes('remove_fillers') ||
      decision.actions.includes('tighten_hook')
    )
      ranges.push(...fillers(words));
    for (const range of ranges) {
      const start = Math.max(clip.inTicks, range.startTicks),
        end = Math.min(clip.outTicks, range.endTicks);
      if (end <= start) continue;
      const from = snapToFrame(
          clip.startTicks + (start - clip.inTicks) / clip.speed,
          timeline.settings.fps,
        ),
        to = snapToFrame(
          clip.startTicks + (end - clip.inTicks) / clip.speed,
          timeline.settings.fps,
        );
      if (to <= from) continue;
      if (
        decision.actions.includes('tighten_hook') &&
        !decision.actions.some((a) =>
          ['remove_repeated', 'remove_silences', 'remove_fillers'].includes(a),
        ) &&
        from >= decision.hookSeconds * TPS
      )
        continue;
      cuts.push({
        startTicks: from,
        endTicks:
          decision.actions.includes('tighten_hook') &&
          !decision.actions.some((a) =>
            ['remove_repeated', 'remove_silences', 'remove_fillers'].includes(
              a,
            ),
          )
            ? Math.min(
                to,
                snapToFrame(decision.hookSeconds * TPS, timeline.settings.fps),
              )
            : to,
      });
    }
    if (
      !words.length &&
      decision.actions.some((a) =>
        [
          'remove_repeated',
          'remove_fillers',
          'captions',
          'tighten_hook',
        ].includes(a),
      )
    )
      warnings.push(
        `No transcript words for asset ${clip.assetId}; speech-based edits cannot be inferred`,
      );
  }
  for (const range of mergeRanges(cuts)
    .filter((r) => r.endTicks > r.startTicks)
    .reverse())
    ops.push({ type: 'rippleDelete', ...range });
  let draft = applyGroup(timeline, ops, context.assets).timeline;
  if (
    decision.actions.includes('target_duration') &&
    decision.targetDurationSec
  ) {
    const end = snapToFrame(
        decision.targetDurationSec * TPS,
        timeline.settings.fps,
      ),
      current = duration(draft);
    if (current > end) {
      const op: Op = {
        type: 'rippleDelete',
        startTicks: end,
        endTicks: current,
      };
      ops.push(op);
      draft = applyGroup(draft, [op], context.assets).timeline;
    } else if (current < end * 0.9)
      throw new Error(
        'Requested duration exceeds available edited footage; no footage will be invented',
      );
  }
  if (decision.actions.includes('captions')) {
    const captions = captionsFor(draft, context.transcripts);
    if (captions.length) {
      if (draft.captions.length)
        ops.push({
          type: 'removeCaptionSegments',
          ids: draft.captions.map((c) => c.id),
        });
      for (let offset = 0; offset < captions.length; offset += 2500)
        ops.push({
          type: 'addCaptionSegments',
          segments: captions.slice(offset, offset + 2500),
        });
    } else
      warnings.push('No timestamped words available for caption generation');
  }
  const unsupported = decision.actions.filter((a) =>
    [
      'chapters',
      'highlights',
      'shorts',
      'broll',
      'audio_cleanup',
      'music',
      'reference',
    ].includes(a),
  );
  // TODO(phase-6): Extend deterministic tools for creative and multimodal actions.
  if (unsupported.length)
    throw new Error(
      `Creative actions are not implemented yet: ${unsupported.join(', ')}`,
    );
  if (ops.length > maxOps)
    throw new Error(
      `Proposed ${ops.length} operations exceeds the per-run limit ${maxOps}`,
    );
  if (ops.some((op) => op.type === 'restoreState' || op.type === 'removeTrack'))
    throw new Error('Planner proposed a disallowed operation');
  draft = applyGroup(timeline, ops, context.assets).timeline;
  const issues = validate(draft, context.assets);
  if (issues.length) throw new Error(JSON.stringify(issues));
  if (
    decision.targetDurationSec &&
    Math.abs(duration(draft) / TPS - decision.targetDurationSec) >
      Math.max(1, decision.targetDurationSec * 0.1)
  )
    throw new Error('Target duration constraint was not met');
  return {
    ops,
    draft,
    warnings: [...new Set(warnings)],
    cutCount: cuts.length,
    durationTicks: duration(draft),
  };
}
