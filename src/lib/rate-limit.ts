import redis from '@/lib/redis';

const RATE_LIMIT_STORE = 'rate-limit-store';

type RateLimitEntry = {
  count: number;
  resetAt: number;
};

function getMemoryStore() {
  if (!globalThis[RATE_LIMIT_STORE]) {
    globalThis[RATE_LIMIT_STORE] = new Map<string, RateLimitEntry>();
  }

  return globalThis[RATE_LIMIT_STORE] as Map<string, RateLimitEntry>;
}

async function getEntry(key: string) {
  const now = Date.now();

  if (redis.enabled) {
    const entry = (await redis.client.get(`rate:${key}`)) as RateLimitEntry | null;

    if (!entry || entry.resetAt <= now) {
      return null;
    }

    return entry;
  }

  const store = getMemoryStore();
  const entry = store.get(key);

  if (!entry || entry.resetAt <= now) {
    store.delete(key);
    return null;
  }

  return entry;
}

async function setEntry(key: string, entry: RateLimitEntry) {
  const now = Date.now();

  if (redis.enabled) {
    const entryKey = `rate:${key}`;

    await redis.client.set(entryKey, entry);
    await redis.client.expire(entryKey, Math.max(1, Math.ceil((entry.resetAt - now) / 1000)));
    return;
  }

  getMemoryStore().set(key, entry);
}

export async function getRateLimit(key: string, limit: number) {
  const entry = await getEntry(key);

  return {
    blocked: !!entry && entry.count >= limit,
    remaining: entry ? Math.max(0, limit - entry.count) : limit,
    resetAt: entry?.resetAt,
  };
}

export async function incrementRateLimit(key: string, limit: number, windowSeconds: number) {
  const now = Date.now();
  const resetAt = now + windowSeconds * 1000;
  const existing = await getEntry(key);
  const current = !existing ? { count: 0, resetAt } : existing;
  const next = { count: current.count + 1, resetAt: current.resetAt };

  await setEntry(key, next);

  return {
    blocked: next.count >= limit,
    remaining: Math.max(0, limit - next.count),
    resetAt: next.resetAt,
  };
}

export async function resetRateLimit(key: string) {
  if (redis.enabled) {
    await redis.client.del(`rate:${key}`);
    return;
  }

  getMemoryStore().delete(key);
}
