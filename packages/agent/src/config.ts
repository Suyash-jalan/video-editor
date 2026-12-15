import { CompatibleLLM, MockLLM } from './provider';

export function plannerConfig() {
  const name = process.env.LLM_PROVIDER ?? 'groq';
  const groq = name === 'groq';
  if (!['groq', 'compatible', 'mock'].includes(name))
    throw new Error('LLM_PROVIDER must be groq, compatible or mock');
  const key = groq ? process.env.GROQ_API_KEY : process.env.LLM_API_KEY;
  if (groq && !key)
    throw new Error('Set GROQ_API_KEY in .env to enable AI editing.');
  const url = groq
    ? 'https://api.groq.com/openai/v1'
    : process.env.LLM_BASE_URL;
  const model =
    process.env.LLM_MODEL_PLANNER || (groq ? 'openai/gpt-oss-120b' : '');
  const inputPrice = Number(
    process.env.LLM_INPUT_PRICE_PER_MILLION ?? (groq ? 0.15 : 0),
  );
  const outputPrice = Number(
    process.env.LLM_OUTPUT_PRICE_PER_MILLION ?? (groq ? 0.6 : 0),
  );
  const maxTokens = Number(process.env.LLM_MAX_OUTPUT_TOKENS ?? 4096);
  if (
    ![inputPrice, outputPrice].every((n) => Number.isFinite(n) && n >= 0) ||
    !Number.isSafeInteger(maxTokens) ||
    maxTokens < 1
  )
    throw new Error('Invalid planner token limits or prices');
  if (name !== 'mock' && (!url || !model))
    throw new Error('Planner needs a base URL and model');
  if (
    name === 'compatible' &&
    (process.env.LLM_INPUT_PRICE_PER_MILLION === undefined ||
      process.env.LLM_OUTPUT_PRICE_PER_MILLION === undefined)
  )
    throw new Error(
      'Compatible provider needs explicit input/output token prices (0 for a free local model)',
    );
  const provider =
    name === 'mock'
      ? new MockLLM()
      : new CompatibleLLM({
          url: url!,
          model,
          ...(key ? { key } : {}),
          inputPrice,
          outputPrice,
          maxTokens,
        });
  provider.name = name;
  return { provider, name, model, inputPrice, outputPrice, maxTokens };
}
