import type { Transcript, Timeline, CaptionSegment } from '@cutline/schema';
import { clipEnd } from '@cutline/timeline-engine';
export const TPS = 705600000;
export interface Range {
  startTicks: number;
  endTicks: number;
}
export interface Sentence extends Range {
  text: string;
  fillers: number;
}
export function sentences(words: Transcript['words']): Sentence[] {
  const result: Sentence[] = [];
  let current: Sentence | undefined;
  for (const word of words) {
    if (!current || word.startTicks - current.endTicks > TPS) {
      current = {
        startTicks: word.startTicks,
        endTicks: word.endTicks,
        text: '',
        fillers: 0,
      };
      result.push(current);
    }
    current.text = (current.text + ' ' + word.text).trim();
    current.endTicks = word.endTicks;
    if (/^(um|uh|erm)[,.!?]?$/i.test(word.text)) current.fillers++;
    if (/[.!?]$/.test(word.text)) current = undefined;
  }
  return result;
}
const tokens = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean),
  );
export function similarity(a: string, b: string) {
  const x = tokens(a),
    y = tokens(b),
    intersection = [...x].filter((t) => y.has(t)).length;
  return intersection / Math.max(1, x.size + y.size - intersection);
}
export function repeatedTakes(words: Transcript['words'], threshold = 0.85) {
  const lines = sentences(words),
    used = new Set<number>(),
    groups: {
      takes: Sentence[];
      keep: Sentence;
      remove: Range[];
      reason: string;
    }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (used.has(i)) continue;
    const takes = [lines[i]!];
    for (
      let j = i + 1;
      j < lines.length && lines[j]!.startTicks - lines[i]!.endTicks < 120 * TPS;
      j++
    )
      if (
        !used.has(j) &&
        similarity(lines[i]!.text, lines[j]!.text) >= threshold
      ) {
        takes.push(lines[j]!);
        used.add(j);
      }
    if (takes.length > 1) {
      const score = (line: Sentence) =>
        tokens(line.text).size -
        line.fillers * 3 +
        line.startTicks / (100000 * TPS);
      const keep = [...takes].sort((a, b) => score(b) - score(a))[0]!;
      groups.push({
        takes,
        keep,
        remove: takes
          .filter((t) => t !== keep)
          .map((t) => ({
            startTicks: Math.max(0, t.startTicks - Math.round(0.08 * TPS)),
            endTicks: t.endTicks + Math.round(0.08 * TPS),
          })),
        reason:
          'Keep the most complete take with fewer fillers; later takes break ties',
      });
    }
  }
  return groups;
}
export function fillers(words: Transcript['words']): Range[] {
  return words.flatMap((word, i) => {
    const phrase = `${word.text} ${words[i + 1]?.text ?? ''}`
      .toLowerCase()
      .replace(/[,.!?]/g, '');
    if (/^(um|uh|erm|hmm)[,.!?]?$/i.test(word.text))
      return [
        {
          startTicks: Math.max(0, word.startTicks - 0.08 * TPS),
          endTicks: word.endTicks + 0.08 * TPS,
        },
      ];
    if (phrase === 'you know')
      return [
        {
          startTicks: Math.max(0, word.startTicks - 0.08 * TPS),
          endTicks: words[i + 1]!.endTicks + 0.08 * TPS,
        },
      ];
    return [];
  });
}
export function mergeRanges(ranges: Range[]): Range[] {
  const result: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.startTicks - b.startTicks)) {
    const last = result.at(-1);
    if (last && range.startTicks <= last.endTicks)
      last.endTicks = Math.max(last.endTicks, range.endTicks);
    else result.push({ ...range });
  }
  return result;
}
export function captionsFor(
  timeline: Timeline,
  transcripts: Transcript[],
  style: 'clean' | 'bold' = 'clean',
): CaptionSegment[] {
  const track = timeline.tracks
    .filter((t) => t.kind === 'video')
    .sort((a, b) => a.order - b.order)[0];
  if (!track) return [];
  const result: CaptionSegment[] = [];
  for (const clip of timeline.clips
    .filter((c) => c.trackId === track.id)
    .sort((a, b) => a.startTicks - b.startTicks)) {
    const transcript = transcripts.find((t) => t.assetId === clip.assetId);
    let current: CaptionSegment | undefined;
    for (const word of transcript?.words ?? []) {
      if (word.startTicks < clip.inTicks || word.endTicks > clip.outTicks)
        continue;
      const startTicks = Math.round(
          clip.startTicks + (word.startTicks - clip.inTicks) / clip.speed,
        ),
        endTicks = Math.min(
          clipEnd(clip, timeline.settings.fps),
          Math.round(
            clip.startTicks + (word.endTicks - clip.inTicks) / clip.speed,
          ),
        );
      if (endTicks <= startTicks) continue;
      if (
        !current ||
        current.words.map((w) => w.text).join(' ').length + word.text.length >
          42 ||
        startTicks - current.endTicks > 0.8 * TPS
      ) {
        current = {
          id: `caption-${result.length}-${clip.id.slice(0, 80)}`,
          startTicks,
          endTicks,
          words: [],
          style,
        };
        result.push(current);
      }
      current.words.push({ ...word, startTicks, endTicks });
      current.endTicks = endTicks;
    }
  }
  return result;
}
