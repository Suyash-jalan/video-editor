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
import { creative, highlights } from './creative';
import { ProviderRequestError } from './provider';
import { commandOperations, decisionActions } from './commands';
export interface Context {
  selections?: Decision['selections'];
  scenes?:
    | {
        assetId: string;
        startTicks: number;
        endTicks: number;
        description?: string;
      }[]
    | undefined;
  timeline: Timeline;
  assets: Asset[];
  transcripts: Transcript[];
  analyses: { assetId: string; silences?: Range[] }[];
  referenceAssetId?: string;
}
export function clampDecisionRanges(
  context: Context,
  decision: Decision,
  onClamp: (detail: string) => void = () => undefined,
): Decision {
  const maxFrameTicks = Math.ceil(
    (2 * TPS * context.timeline.settings.fps.denominator) /
      context.timeline.settings.fps.numerator,
  );
  const clampRange = <
    T extends { assetId: string; startTicks: number; endTicks: number },
  >(
    item: T,
    bounds: { startTicks: number; endTicks: number },
    label: string,
  ) => {
    const startTicks = Math.max(bounds.startTicks, item.startTicks),
      endTicks = Math.min(bounds.endTicks, item.endTicks),
      startOverrun = Math.max(0, bounds.startTicks - item.startTicks),
      endOverrun = Math.max(0, item.endTicks - bounds.endTicks);
    if (startOverrun > maxFrameTicks || endOverrun > maxFrameTicks) return item;
    if (startTicks !== item.startTicks || endTicks !== item.endTicks) {
      onClamp(
        `${label} ${item.assetId}: clamped ${item.startTicks}–${item.endTicks} to ${startTicks}–${endTicks}`,
      );
      return { ...item, startTicks, endTicks } as T;
    }
    return item;
  };
  const primary = context.timeline.tracks
    .filter((track) => track.kind === 'video')
    .sort((a, b) => a.order - b.order)[0];
  const cuts = decision.cuts?.map((cut) => {
    const asset = context.assets.find((item) => item.id === cut.assetId);
    if (!asset || !primary) return cut;
    const clips = context.timeline.clips.filter(
      (clip) => clip.trackId === primary.id && clip.assetId === cut.assetId,
    );
    const candidate = clips.find(
      (clip) => cut.endTicks >= clip.inTicks && cut.startTicks <= clip.outTicks,
    );
    return clampRange(
      cut,
      candidate
        ? {
            startTicks: candidate.inTicks,
            endTicks: Math.min(candidate.outTicks, asset.durationTicks),
          }
        : { startTicks: 0, endTicks: asset.durationTicks },
      'cut range',
    );
  });
  const selections = decision.selections?.map((selection) => {
    const asset = context.assets.find((item) => item.id === selection.assetId);
    return asset
      ? clampRange(
          selection,
          { startTicks: 0, endTicks: asset.durationTicks },
          'selection',
        )
      : selection;
  });
  return {
    ...decision,
    ...(cuts ? { cuts } : {}),
    ...(selections ? { selections } : {}),
  };
}
export function planFor(
  prompt: string,
  decision: Decision,
  provider: string,
): AgentPlan {
  return planSchema.parse({
    goal: prompt,
    assumptions: [
      ...(decision.rationale ? [decision.rationale] : []),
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
  const parsed = decisionSchema.parse(raw),
    decision = { ...parsed, actions: decisionActions(parsed) },
    ops: Op[] = commandOperations(context, parsed.commands ?? []),
    warnings: string[] = [],
    timeline = context.timeline;
  if (!decision.actions.length)
    throw new ProviderRequestError(
      'The planner did not select a supported edit command.',
    );
  if (parsed.commands?.some((command) => command.intent === 'clarify'))
    throw new ProviderRequestError(
      'The request needs clarification before an edit can be proposed.',
    );
  if (parsed.commands?.some((command) => command.intent === 'unsupported'))
    throw new ProviderRequestError(
      'The requested edit is unsupported by the available tools.',
    );
  const experimentalActions: Decision['actions'] = [
    'shorts',
    'highlights',
    'semantic_cut',
    'broll',
    'remove_repeated',
    'tighten_hook',
  ];
  if (
    process.env.CUTLINE_EXPERIMENTAL_AUTONOMOUS_EDITS !== 'true' &&
    decision.actions.some((action) => experimentalActions.includes(action))
  )
    throw new ProviderRequestError(
      'This autonomous edit is experimental and disabled by default. Set CUTLINE_EXPERIMENTAL_AUTONOMOUS_EDITS=true on the server to enable it.',
    );
  if (decision.actions.includes('unsupported'))
    throw new ProviderRequestError(
      decision.rationale ||
        'This request cannot be completed with the available footage and editing tools.',
    );
  const primary = timeline.tracks
    .filter((t) => t.kind === 'video')
    .sort((a, b) => a.order - b.order)[0];
  if (!primary)
    throw new Error(
      'Insert footage on a video track before asking for an edit',
    );
  const primaryClips = timeline.clips.filter(
      (clip) => clip.trackId === primary.id,
    ),
    hasTranscript =
      primaryClips.length > 0 &&
      primaryClips.every((clip) =>
        context.transcripts.some(
          (transcript) =>
            transcript.assetId === clip.assetId && transcript.words.length > 0,
        ),
      ),
    hasSilenceAnalysis =
      primaryClips.length > 0 &&
      primaryClips.every((clip) =>
        context.analyses.some(
          (analysis) =>
            analysis.assetId === clip.assetId &&
            analysis.silences !== undefined,
        ),
      );
  if (decision.actions.includes('captions') && !hasTranscript)
    throw new Error(
      'Captions are unavailable because this footage has no completed timestamped transcript.',
    );
  if (decision.actions.includes('remove_fillers') && !hasTranscript)
    throw new Error(
      'Filler-word removal is unavailable because this footage has no completed timestamped transcript.',
    );
  if (decision.actions.includes('remove_silences') && !hasSilenceAnalysis)
    throw new Error(
      'Silence removal is unavailable because audio analysis has not completed.',
    );
  const cuts: Range[] = [];
  if (decision.actions.includes('semantic_cut')) {
    if (!decision.cuts?.length)
      throw new Error('semantic_cut needs explicit source ranges and reasons');
    for (const cut of decision.cuts) {
      const asset = context.assets.find((a) => a.id === cut.assetId);
      if (
        !asset ||
        cut.assetId === context.referenceAssetId ||
        cut.endTicks <= cut.startTicks ||
        cut.endTicks > asset.durationTicks
      )
        throw new Error('AI cut references an invalid asset or source range');
      if (
        !timeline.clips.some(
          (c) =>
            c.trackId === primary.id &&
            c.assetId === cut.assetId &&
            cut.startTicks >= c.inTicks &&
            cut.endTicks <= c.outTicks,
        )
      )
        throw new Error(
          'AI cut must be contained in an inserted primary video clip',
        );
    }
  }
  for (const clip of primaryClips) {
    if (clip.assetId === context.referenceAssetId)
      throw new Error('Reference media cannot become output footage');
    const words =
        context.transcripts.find((t) => t.assetId === clip.assetId)?.words ??
        [],
      analysis = context.analyses.find((a) => a.assetId === clip.assetId);
    const ranges: Range[] = [];
    if (decision.actions.includes('semantic_cut'))
      ranges.push(
        ...(decision.cuts ?? []).filter((cut) => cut.assetId === clip.assetId),
      );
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
      const count = Math.max(1, Math.ceil(decision.targetDurationSec / 60)),
        windows = highlights(
          { ...context, timeline: draft },
          count,
          Math.min(15, decision.targetDurationSec / count),
          decision.targetDurationSec / count,
        );
      const removed: Range[] = [];
      let cursor = 0;
      for (const window of windows) {
        if (window.startTicks > cursor)
          removed.push({ startTicks: cursor, endTicks: window.startTicks });
        cursor = window.endTicks;
      }
      if (cursor < current)
        removed.push({ startTicks: cursor, endTicks: current });
      const edits: Op[] = removed
        .reverse()
        .map((range) => ({ type: 'rippleDelete', ...range }));
      ops.push(...edits);
      draft = applyGroup(draft, edits, context.assets).timeline;
      warnings.push(
        'Target duration uses heuristic sentence windows, with evenly spaced fallback when no transcript is available',
      );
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
  draft = applyGroup(timeline, ops, context.assets).timeline;
  if (decision.actions.includes('timeline_edit')) {
    if (!decision.operations?.length && !ops.length)
      throw new Error('timeline_edit needs explicit operations');
    const allowed = new Set([
      'splitClip',
      'trimClip',
      'moveClip',
      'setClipProps',
      'updateCaptionSegment',
      'setCaptionStyle',
      'setProjectSettings',
      'addMarker',
    ]);
    for (const operation of decision.operations ?? []) {
      if (!allowed.has(operation.type))
        throw new Error(`AI operation ${operation.type} is not allowed`);
    }
    ops.push(...(decision.operations ?? []));
    draft = applyGroup(timeline, ops, context.assets).timeline;
  }
  const additions = creative(
    {
      ...context,
      timeline: draft,
      ...(decision.selections ? { selections: decision.selections } : {}),
    },
    decision,
  );
  ops.push(...additions.ops);
  warnings.push(...additions.warnings);
  draft = additions.timeline;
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
    shorts: additions.shorts,
    highlights: additions.highlights,
    reference: additions.reference,
  };
}
