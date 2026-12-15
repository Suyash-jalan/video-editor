import { decisionSchema, type Decision } from '@cutline/schema';
import {
  providerHttpFailure,
  withProviderReliability,
} from './provider-reliability';
export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUSD: number;
  estimated: boolean;
}
export interface LLMProvider {
  name: string;
  complete(
    messages: Message[],
    signal?: AbortSignal,
    scope?: { projectId?: string },
  ): Promise<{ text: string; usage: Usage }>;
}
export class ProviderRequestError extends Error {}
export class UnsupportedEditError extends Error {
  constructor(request: string) {
    const limitation =
      /backgrou?nd|backgroud|colou?r|grading|green\s*screen/i.test(request)
        ? 'Background effects, background replacement and colour grading are not supported by the offline planner.'
        : 'The offline planner could not match that instruction to a supported edit.';
    super(
      `${limitation} No changes were made. Try "Clean audio" or "Remove silences". Captions and repeated-take edits require a timestamped transcript. A configured language model can interpret more wording, but cannot add unsupported editing capabilities.`,
    );
    this.name = 'UnsupportedEditError';
  }
}
const numberWords: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fortyfive: 45,
  sixty: 60,
  ninety: 90,
};
function parseTimeSeconds(input: string): number | undefined {
  const value = input.trim().toLowerCase().replace(/\s+/g, ' '),
    clock = value.match(/^(\d{1,2}:)?\d{1,2}:\d{1,2}$/);
  if (clock) {
    const parts = value.split(':').map(Number);
    return parts.length === 3
      ? parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
      : parts[0]! * 60 + parts[1]!;
  }
  const relative = value.match(
    /^(\d+|one|two|three|five|ten)\s+(minutes?|mins?|hours?|hrs?)\s+in$/,
  );
  if (relative) {
    const amount = Number(relative[1]) || numberWords[relative[1]!];
    if (amount !== undefined)
      return (
        amount *
        (relative[2]!.startsWith('hour') || relative[2]!.startsWith('hr')
          ? 3600
          : 60)
      );
  }
  const word = value.match(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty five|sixty|ninety)\s+(seconds?|secs?|minutes?|mins?)\b/,
    ),
    numeric = value.match(
      /\b(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|s|m)\b/,
    ),
    match = numeric ?? word;
  if (!match) return undefined;
  const numericAmount = Number(match[1]),
    amount = Number.isNaN(numericAmount)
      ? numberWords[match[1]!.replaceAll(' ', '')]
      : numericAmount;
  if (amount === undefined) return undefined;
  return amount * (match[2]!.startsWith('min') || match[2] === 'm' ? 60 : 1);
}
export function offlineDecision(request: string): Decision {
  const actions: Decision['actions'] = [],
    commands: NonNullable<Decision['commands']> = [],
    prompt = request.toLowerCase();
  if (
    /remove (an? )?(object|person|logo)|restyl|change (the )?visual style|backgrou?nd|colou?r grading/.test(
      prompt,
    )
  )
    return decisionSchema.parse({
      actions: ['unsupported'],
      commands: [
        {
          intent: 'unsupported',
          reason: /backgrou?nd|colou?r grading/.test(prompt)
            ? 'Background replacement and colour grading are not supported.'
            : 'Object removal and visual restyling are not available.',
          alternatives: ['Trim a range', 'Add captions', 'Remove silences'],
        },
      ],
    });
  if (/tighten|hook\s+(?:up|in|opening)/.test(prompt))
    actions.push('tighten_hook');
  if (/repeat|duplicate take|best take/.test(prompt))
    actions.push('remove_repeated');
  if (/silence|silent|pause/.test(prompt)) actions.push('remove_silences');
  if (/filler|\bums?\b|\buhs?\b/.test(prompt)) actions.push('remove_fillers');
  if (/capt?ions?|capshuns?|subtitle/.test(prompt)) actions.push('captions');
  if (/chapter/.test(prompt)) actions.push('chapters');
  if (/highlight/.test(prompt)) actions.push('highlights');
  if (/shorts|short videos|vertical/.test(prompt)) actions.push('shorts');
  if (/b.?roll/.test(prompt)) actions.push('broll');
  if (/clean.*audio|audio.*clean|denoise|noise/.test(prompt))
    actions.push('audio_cleanup');
  if (/music|duck/.test(prompt)) actions.push('music');
  if (/reference|style/.test(prompt)) actions.push('reference');
  const trimRange = prompt.match(
      /\btrimm?\b.*?\bfrom\s+(.+?)\s+to\s+(.+?)(?:[,.]|$)/,
    ),
    firstRange = prompt.match(
      /\btrimm?\b.*?\bfirst\s+(.+?\s+(?:seconds?|secs?|minutes?|mins?|s|m))\b/,
    ),
    splitAt = prompt.match(/\bsplit\b.*?\bat\s+(.+?)(?:\s+and\b|[,.]|$)/),
    deleteRange = prompt.match(
      /\b(?:delete|cut out|chop out)\b.*?\bfrom\s+(.+?)\s+to\s+(.+?)(?:[,.]|$)/,
    ),
    speed = prompt.match(/\bspeed\b.*?(?:\b(?:to|at)\s*)?(\d+(?:\.\d+)?)\s*x/),
    volume = prompt.match(/\bvolume\b.*?\b(?:to|at)\s*(-?\d+(?:\.\d+)?)\s*db/),
    marker = prompt.match(
      /\bmarker\b.*?\bat\s+(.+?)(?:\s+(?:called|labeled)\s+(.+))?$/,
    ),
    move = prompt.match(/\bmove\b.*?\b(?:to|at)\s+(.+?)(?:[,.]|$)/);
  if (trimRange) {
    const start = parseTimeSeconds(trimRange[1]!),
      end = parseTimeSeconds(trimRange[2]!);
    if (start !== undefined && end !== undefined)
      commands.push({
        intent: 'trim_to_range',
        startTicks: Math.round(start * 705600000),
        endTicks: Math.round(end * 705600000),
      });
  } else if (firstRange) {
    const end = parseTimeSeconds(firstRange[1]!);
    if (end !== undefined)
      commands.push({
        intent: 'trim_to_range',
        startTicks: 0,
        endTicks: Math.round(end * 705600000),
      });
  }
  if (splitAt) {
    const at = parseTimeSeconds(splitAt[1]!);
    if (at !== undefined)
      commands.push({ intent: 'split', atTicks: Math.round(at * 705600000) });
    else
      commands.push({
        intent: 'split',
        atTicks: 0,
        phrase: splitAt[1]!
          .replace(/^the (?:word|phrase) /, '')
          .replace(/["']/g, ''),
      });
  }
  if (deleteRange) {
    const start = parseTimeSeconds(deleteRange[1]!),
      end = parseTimeSeconds(deleteRange[2]!);
    if (start !== undefined && end !== undefined)
      commands.push({
        intent: 'delete_range',
        startTicks: Math.round(start * 705600000),
        endTicks: Math.round(end * 705600000),
      });
  }
  if (speed) commands.push({ intent: 'change_speed', speed: Number(speed[1]) });
  if (volume)
    commands.push({ intent: 'change_volume', volumeDb: Number(volume[1]) });
  if (marker) {
    const time = parseTimeSeconds(marker[1]!);
    if (time !== undefined)
      commands.push({
        intent: 'add_marker',
        timeTicks: Math.round(time * 705600000),
        label: marker[2]?.trim() || 'Marker',
      });
  }
  if (/\bmove\b.*\bclip\b/.test(prompt) && move) {
    const time = parseTimeSeconds(move[1]!);
    if (time !== undefined)
      commands.push({
        intent: 'move_clip',
        startTicks: Math.round(time * 705600000),
      });
  }
  const duration = prompt.match(
    /(?:into|under|to|length of|duration of)\s*(?:an?\s*)?(\d+(?:\.\d+)?)\s*[- ]?\s*(minutes?|mins?|seconds?|secs?)/,
  );
  const targetDurationSec = duration
    ? Number(duration[1]) * (duration[2]!.startsWith('min') ? 60 : 1)
    : undefined;
  if (targetDurationSec) actions.push('target_duration');
  if (!actions.length && !commands.length) {
    if (/\btrimm?\b/.test(prompt))
      return decisionSchema.parse({
        actions: ['clarify'],
        commands: [
          {
            intent: 'clarify',
            question: 'Which time range should I trim?',
            options: [
              'Trim the first 5 seconds',
              'Trim the first 10 seconds',
              'Choose a start and end time',
            ],
          },
        ],
      });
    if (/\bspeed\b|\bvolume\b/.test(prompt))
      return decisionSchema.parse({
        actions: ['clarify'],
        commands: [
          {
            intent: 'clarify',
            question: 'What speed or volume value should I use?',
            options: [
              'Set speed to 0.5x',
              'Set speed to 1.5x',
              'Keep current value',
            ],
          },
        ],
      });
    if (
      /\b(make it better|make it amazing|improve this|make it engaging|fix this|make this good)\b/.test(
        prompt,
      )
    )
      return decisionSchema.parse({
        actions: ['clarify'],
        commands: [
          {
            intent: 'clarify',
            question: 'What change should I make?',
            options: ['Add captions', 'Remove silences', 'Trim a range'],
          },
        ],
      });
    return decisionSchema.parse({
      actions: ['unsupported'],
      commands: [
        {
          intent: 'unsupported',
          reason:
            'I could not match that request to a supported editing command.',
          alternatives: [
            'Trim a range',
            'Split a clip',
            'Add captions',
            'Remove silences',
          ],
        },
      ],
    });
  }
  const count = Number(
    prompt.match(/(?:generate|make|create)\s+(\d+)\s+short/)?.[1] ??
      (prompt.includes('three shorts') ? 3 : 3),
  );
  return decisionSchema.parse({
    actions: [...new Set(actions)],
    ...(commands.length ? { commands } : {}),
    hookSeconds: Number(prompt.match(/first\s+(\d+)\s+second/)?.[1] ?? 15),
    ...(targetDurationSec ? { targetDurationSec } : {}),
    count,
    aspect: /9:16|shorts|vertical/.test(prompt) ? '9:16' : 'original',
  });
}
export class MockLLM implements LLMProvider {
  name = 'mock';
  async complete(messages: Message[]) {
    const input = JSON.parse(
      messages.filter((m) => m.role === 'user').at(-1)!.content,
    ) as { request: string };
    const text = JSON.stringify(offlineDecision(input.request));
    return {
      text,
      usage: {
        inputTokens: Math.ceil(JSON.stringify(messages).length / 4),
        outputTokens: Math.ceil(text.length / 4),
        costUSD: 0,
        estimated: true,
      },
    };
  }
}
export class CompatibleLLM implements LLMProvider {
  name = 'compatible';
  constructor(
    private options: {
      url: string;
      model: string;
      key?: string;
      inputPrice: number;
      outputPrice: number;
      maxTokens: number;
    },
  ) {}
  async complete(
    messages: Message[],
    signal?: AbortSignal,
    scope?: { projectId?: string },
  ) {
    return withProviderReliability(
      this.name,
      async () => {
        const response = await fetch(
          `${this.options.url.replace(/\/$/, '')}/chat/completions`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(this.options.key
                ? { authorization: `Bearer ${this.options.key}` }
                : {}),
            },
            body: JSON.stringify({
              model: this.options.model,
              messages,
              temperature: 0.1,
              max_tokens: this.options.maxTokens,
              response_format: { type: 'json_object' },
            }),
            signal: signal
              ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
              : AbortSignal.timeout(30000),
          },
        );
        providerHttpFailure(response, 'Planner provider');
        const data = (await response.json()) as {
          choices?: {
            message?: { content?: string };
            finish_reason?: string;
          }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const text = data.choices?.[0]?.message?.content;
        if (data.choices?.[0]?.finish_reason === 'length')
          throw new ProviderRequestError(
            'Planner response was truncated. Increase LLM_MAX_OUTPUT_TOKENS and the run token budget.',
          );
        if (!text)
          throw new Error('Planner provider returned no structured text');
        const inputTokens =
            data.usage?.prompt_tokens ??
            Math.ceil(JSON.stringify(messages).length / 4),
          outputTokens =
            data.usage?.completion_tokens ?? Math.ceil(text.length / 4);
        return {
          text,
          usage: {
            inputTokens,
            outputTokens,
            costUSD:
              (inputTokens * this.options.inputPrice +
                outputTokens * this.options.outputPrice) /
              1e6,
            estimated: !data.usage,
          },
        };
      },
      {
        ...(scope?.projectId ? { projectId: scope.projectId } : {}),
        ...(signal ? { signal } : {}),
      },
    );
  }
}
