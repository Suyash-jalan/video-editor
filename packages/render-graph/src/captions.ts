import type { CaptionSegment } from '@cutline/schema';
function timestamp(ticks: number) {
  const centis = Math.max(0, Math.round(ticks / 7056000));
  const seconds = Math.floor(centis / 100);
  return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.${String(centis % 100).padStart(2, '0')}`;
}
function escape(text: string) {
  return text
    .replace(/\\/g, '＼')
    .replace(/{/g, '｛')
    .replace(/}/g, '｝')
    .replace(/\r?\n/g, '\\N');
}
function dialogues(c: CaptionSegment, start: number, end: number) {
  const line = (from: number, to: number, text: string) =>
    `Dialogue: 0,${timestamp(Math.max(start, from) - start)},${timestamp(Math.min(end, to) - start)},${c.style},,0,0,0,,${text}`;
  if (c.style !== 'bold')
    return [
      line(
        c.startTicks,
        c.endTicks,
        escape(c.words.map((w) => w.text).join(' ')),
      ),
    ];
  return c.words.flatMap((word, index) => {
    const from = index === 0 ? c.startTicks : word.startTicks,
      to = c.words[index + 1]?.startTicks ?? c.endTicks;
    if (from >= end || to <= start || to <= from) return [];
    return [
      line(
        from,
        to,
        c.words
          .map((w, i) =>
            i === index
              ? `{\\c&H00D4FF&}${escape(w.text)}{\\c&HFFFFFF&}`
              : escape(w.text),
          )
          .join(' '),
      ),
    ];
  });
}
export function ass(
  captions: CaptionSegment[],
  startTicks: number,
  endTicks: number,
  width: number,
  height: number,
) {
  const header = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: clean,Noto Sans,${Math.round(Math.min(height * 0.05, width * 0.06))},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,40,40,40,1\nStyle: bold,Noto Sans,${Math.round(Math.min(height * 0.065, width * 0.08))},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,40,40,50,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  return (
    header +
    captions
      .filter((c) => c.startTicks < endTicks && c.endTicks > startTicks)
      .flatMap((c) => dialogues(c, startTicks, endTicks))
      .join('\n') +
    '\n'
  );
}
export function subtitles(captions: CaptionSegment[], format: 'srt' | 'vtt') {
  function time(t: number) {
    const ms = Math.round(t / 705600),
      s = Math.floor(ms / 1000);
    return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}${format === 'srt' ? ',' : '.'}${String(ms % 1000).padStart(3, '0')}`;
  }
  return (
    (format === 'vtt' ? 'WEBVTT\n\n' : '') +
    captions
      .map(
        (c, i) =>
          `${i + 1}\n${time(c.startTicks)} --> ${time(c.endTicks)}\n${c.words
            .map((w) => w.text)
            .join(' ')
            .replace(/\r?\n/g, ' ')}\n`,
      )
      .join('\n')
  );
}
