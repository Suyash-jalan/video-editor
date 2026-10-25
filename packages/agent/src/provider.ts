import { decisionSchema, type Decision } from '@cutline/schema';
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
  ): Promise<{ text: string; usage: Usage }>;
}
export function offlineDecision(request: string): Decision {
  const actions: Decision['actions'] = [],
    prompt = request.toLowerCase();
  if (/tighten|hook|opening/.test(prompt)) actions.push('tighten_hook');
  if (/repeat|duplicate take|best take/.test(prompt))
    actions.push('remove_repeated');
  if (/silence|silent|pause/.test(prompt)) actions.push('remove_silences');
  if (/filler|\bum\b|\buh\b/.test(prompt)) actions.push('remove_fillers');
  if (/caption|subtitle/.test(prompt)) actions.push('captions');
  if (/chapter/.test(prompt)) actions.push('chapters');
  if (/highlight/.test(prompt)) actions.push('highlights');
  if (/shorts|short videos|vertical/.test(prompt)) actions.push('shorts');
  if (/b.?roll/.test(prompt)) actions.push('broll');
  if (/clean.*audio|audio.*clean|denoise|noise/.test(prompt))
    actions.push('audio_cleanup');
  if (/music|duck/.test(prompt)) actions.push('music');
  if (/reference|style/.test(prompt)) actions.push('reference');
  const duration = prompt.match(
    /(?:into|under|to|length of|duration of)\s*(?:an?\s*)?(\d+(?:\.\d+)?)\s*[- ]?\s*(minutes?|mins?|seconds?|secs?)/,
  );
  const targetDurationSec = duration
    ? Number(duration[1]) * (duration[2]!.startsWith('min') ? 60 : 1)
    : undefined;
  if (targetDurationSec) actions.push('target_duration');
  const count = Number(
    prompt.match(/(?:generate|make|create)\s+(\d+)\s+short/)?.[1] ??
      (prompt.includes('three shorts') ? 3 : 3),
  );
  return decisionSchema.parse({
    actions: [...new Set(actions)],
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
  async complete(messages: Message[], signal?: AbortSignal) {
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
        signal: signal ?? AbortSignal.timeout(30000),
      },
    );
    if (!response.ok)
      throw new Error(`Planner provider returned HTTP ${response.status}`);
    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('Planner provider returned no structured text');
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
  }
}
