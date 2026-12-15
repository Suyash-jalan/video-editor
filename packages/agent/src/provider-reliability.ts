export type ProviderErrorKind =
  'auth' | 'rate_limit' | 'transient' | 'invalid_output' | 'unsupported';

export class ProviderFailure extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ProviderFailure';
  }
}

export function providerHttpFailure(response: Response, label: string) {
  if (response.ok) return;
  const status = response.status,
    retryAfter = response.headers.get('retry-after');
  let retryAfterMs: number | undefined;
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const date = Date.parse(retryAfter);
    retryAfterMs = Number.isFinite(seconds)
      ? seconds * 1000
      : Number.isFinite(date)
        ? Math.max(0, date - Date.now())
        : undefined;
  }
  const kind: ProviderErrorKind =
    status === 401 || status === 403
      ? 'auth'
      : status === 429
        ? 'rate_limit'
        : status >= 500
          ? 'transient'
          : 'unsupported';
  const message =
    kind === 'auth'
      ? `${label}: invalid credentials or model access (HTTP ${status}). Check the server-side provider key and model permissions.`
      : kind === 'rate_limit'
        ? `${label}: provider rate limit reached (HTTP 429). Wait for the retry window or check account quota.`
        : kind === 'transient'
          ? `${label}: temporary provider problem (HTTP ${status}). The request may be retried.`
          : `${label}: provider rejected the request (HTTP ${status}); check model and request support.`;
  throw new ProviderFailure(kind, message, status, retryAfterMs);
}

const breakers = new Map<string, { failures: number; openUntil: number }>();
const activeByProject = new Map<string, number>();
const waiters = new Map<string, (() => void)[]>();

async function acquire(projectKey: string, cap: number) {
  for (;;) {
    const active = activeByProject.get(projectKey) ?? 0;
    if (active < cap) {
      activeByProject.set(projectKey, active + 1);
      return () => {
        const current = activeByProject.get(projectKey) ?? 1;
        activeByProject.set(projectKey, Math.max(0, current - 1));
        waiters.get(projectKey)?.shift()?.();
      };
    }
    await new Promise<void>((resolve) => {
      const queue = waiters.get(projectKey) ?? [];
      queue.push(resolve);
      waiters.set(projectKey, queue);
    });
  }
}

function classify(error: unknown): ProviderFailure {
  if (error instanceof ProviderFailure) return error;
  if (error instanceof DOMException && error.name === 'AbortError')
    return new ProviderFailure('unsupported', 'Provider request was canceled');
  if (error instanceof DOMException && error.name === 'TimeoutError')
    return new ProviderFailure('transient', 'Provider request timed out');
  if (error instanceof TypeError)
    return new ProviderFailure(
      'transient',
      `Temporary provider network problem: ${error.message}`,
    );
  return new ProviderFailure(
    'unsupported',
    error instanceof Error ? error.message : String(error),
  );
}

export async function withProviderReliability<T>(
  provider: string,
  task: () => Promise<T>,
  options: {
    projectId?: string;
    concurrency?: number;
    attempts?: number;
    signal?: AbortSignal;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
  } = {},
): Promise<T> {
  const now = options.now ?? Date.now,
    sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    random = options.random ?? Math.random,
    breaker = breakers.get(provider);
  if (breaker && breaker.openUntil > now())
    throw new ProviderFailure(
      'transient',
      `${provider} circuit is open after repeated failures. Retry after ${Math.ceil((breaker.openUntil - now()) / 1000)} seconds.`,
    );
  const attempts = Math.max(1, options.attempts ?? 3),
    projectKey = `${provider}:${options.projectId ?? 'global'}`,
    configuredConcurrency =
      options.concurrency ??
      Number(process.env.PROVIDER_PROJECT_CONCURRENCY ?? 2);
  if (!Number.isSafeInteger(configuredConcurrency) || configuredConcurrency < 1)
    throw new Error('PROVIDER_PROJECT_CONCURRENCY must be a positive integer');
  const concurrency = configuredConcurrency;
  for (let attempt = 0; attempt < attempts; attempt++) {
    options.signal?.throwIfAborted();
    const release = await acquire(projectKey, concurrency);
    let released = false;
    const releaseOnce = () => {
      if (released) return;
      released = true;
      release();
    };
    try {
      const result = await task();
      breakers.delete(provider);
      return result;
    } catch (error) {
      const failure = classify(error);
      const retryable =
        failure.kind === 'rate_limit' || failure.kind === 'transient';
      if (!retryable) throw failure;
      if (attempt === attempts - 1) {
        const current = breakers.get(provider) ?? { failures: 0, openUntil: 0 };
        current.failures++;
        if (current.failures >= 5) current.openUntil = now() + 60_000;
        breakers.set(provider, current);
        throw failure;
      }
      const delay = Math.min(
        30_000,
        failure.retryAfterMs ??
          2 ** attempt * 1000 + Math.floor(random() * 501),
      );
      releaseOnce();
      await sleep(delay);
      continue;
    } finally {
      // A retry releases before backoff; successful and terminal paths release here.
      releaseOnce();
    }
  }
  throw new ProviderFailure('transient', 'Provider attempts exhausted');
}

export function resetProviderReliabilityForTests() {
  breakers.clear();
  activeByProject.clear();
  waiters.clear();
}
