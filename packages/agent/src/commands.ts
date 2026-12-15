import { type CommandIntent, type Decision, type Op } from '@cutline/schema';
import type { Context } from './planner';

const actionFor: Partial<
  Record<CommandIntent['intent'], Decision['actions'][number]>
> = {
  trim_to_range: 'timeline_edit',
  split: 'timeline_edit',
  delete_range: 'timeline_edit',
  remove_silences: 'remove_silences',
  remove_filler_words: 'remove_fillers',
  add_captions: 'captions',
  change_speed: 'timeline_edit',
  change_volume: 'timeline_edit',
  add_marker: 'timeline_edit',
  move_clip: 'timeline_edit',
  clarify: 'clarify',
  unsupported: 'unsupported',
};

export function decisionActions(decision: Decision): Decision['actions'] {
  return [
    ...new Set([
      ...decision.actions,
      ...(decision.commands ?? []).map((command) => actionFor[command.intent]!),
    ]),
  ];
}

export function commandOperations(
  context: Context,
  commands: CommandIntent[],
): Op[] {
  const primary = context.timeline.tracks
    .filter((track) => track.kind === 'video')
    .sort((a, b) => a.order - b.order)[0];
  const ops: Op[] = [];
  for (const command of commands) {
    if (command.intent === 'delete_range') {
      ops.push({
        type: 'rippleDelete',
        startTicks: command.startTicks,
        endTicks: command.endTicks,
      });
    } else if (command.intent === 'add_marker') {
      const id = `agent-marker-${command.timeTicks}-${command.label.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 32)}`;
      ops.push({
        type: 'addMarker',
        marker: { id, timeTicks: command.timeTicks, label: command.label },
      });
    } else if (
      command.intent === 'trim_to_range' ||
      command.intent === 'split' ||
      command.intent === 'change_speed' ||
      command.intent === 'change_volume'
    ) {
      const clip = context.timeline.clips.find((item) =>
        command.clipId
          ? item.id === command.clipId
          : item.trackId === primary?.id,
      );
      if (!clip)
        throw new Error(
          `${command.intent} needs an existing primary video clip`,
        );
      if (command.intent === 'trim_to_range') {
        if (command.startTicks >= command.endTicks)
          throw new Error('Trim range end must follow its start');
        ops.push(
          {
            type: 'trimClip',
            clipId: clip.id,
            edge: 'start',
            toTicks: command.startTicks,
          },
          {
            type: 'trimClip',
            clipId: clip.id,
            edge: 'end',
            toTicks: command.endTicks,
          },
        );
      } else if (command.intent === 'split') {
        if (command.phrase) {
          const transcript = context.transcripts.find(
              (item) => item.assetId === clip.assetId,
            ),
            word = transcript?.words.find((item) =>
              item.text.toLowerCase().includes(command.phrase!.toLowerCase()),
            );
          if (!word)
            throw new Error(`No transcript match for “${command.phrase}”`);
          const atTicks =
            clip.startTicks +
            Math.round((word.startTicks - clip.inTicks) / clip.speed);
          ops.push({
            type: 'splitClip',
            clipId: clip.id,
            atTicks,
            rightClipId:
              command.rightClipId ?? `agent-split-${clip.id}-${atTicks}`,
          });
        } else {
          ops.push({
            type: 'splitClip',
            clipId: clip.id,
            atTicks: command.atTicks,
            rightClipId:
              command.rightClipId ??
              `agent-split-${clip.id}-${command.atTicks}`,
          });
        }
      } else if (command.intent === 'change_speed') {
        ops.push({
          type: 'setClipProps',
          clipId: clip.id,
          props: { speed: command.speed },
        });
      } else {
        ops.push({
          type: 'setClipProps',
          clipId: clip.id,
          props: { volumeDb: command.volumeDb },
        });
      }
    } else if (command.intent === 'move_clip') {
      const clip = context.timeline.clips.find((item) =>
          command.clipId
            ? item.id === command.clipId
            : item.trackId === primary?.id,
        ),
        trackId = command.trackId ?? primary?.id;
      if (!clip || !trackId)
        throw new Error('Move clip needs an existing clip and target track');
      ops.push({
        type: 'moveClip',
        clipId: clip.id,
        trackId,
        startTicks: command.startTicks,
      });
    }
  }
  return ops;
}
