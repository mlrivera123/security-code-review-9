import redis from '@/lib/redis';

interface Bucket {
  count: number;
  resetAt: number;
}

// In-memory fallback for deployments without Redis.
// Note: this is per-process; use Redis for multi-instance deployments.
const memoryStore = new Map<string, Bucket>();
const MAX_MEMORY_KEYS = 10000;

function gcMemoryStore(now: number) {
  if (memoryStore.size < MAX_MEMORY_KEYS) return;

  for (const [key, bucket] of memoryStore) {
    if (bucket.resetAt <= now) {
      memoryStore.delete(key);
    }
  }

  // If still full after GC, evict oldest half (prevent unbounded growth under attack)
  if (memoryStore.size >= MAX_MEMORY_KEYS) {
    const keys = Array.from(memoryStore.keys()).slice(0, MAX_MEMORY_KEYS / 2);
    for (const key of keys) {
      memoryStore.delete(key);
    }
  }
}

async function checkMemory(key: string, limit: number, windowSec: number): Promise<boolean> {
  const now = Date.now();
  gcMemoryStore(now);

  const bucket = memoryStore.get(key);

  if (!bucket || bucket.resetAt <= now) {
    memoryStore.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return true;
  }

  if (bucket.count >= limit) {
    return false;
  }

  bucket.count++;
  return true;
}

async function checkRedis(key: string, limit: number, windowSec: number): Promise<boolean> {
  const redisKey = `ratelimit:${key}`;

  const count = await redis.client.incr(redisKey);

  if (count === 1) {
    await redis.client.expire(redisKey, windowSec);
  }

  return count <= limit;
}

/**
 * Fixed-window rate limiter.
 * Returns true if the request is allowed, false if rate-limited.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSec: number,
): Promise<boolean> {
  try {
    if (redis.enabled) {
      return await checkRedis(key, limit, windowSec);
    }
    return await checkMemory(key, limit, windowSec);
  } catch {
    // Fail open on rate-limiter errors to avoid breaking the service
    return true;
  }
}

export function tooManyRequests() {
  return Response.json(
    {
      error: {
        message: 'Too many requests',
        code: 'too-many-requests',
        status: 429,
      },
    },
    { status: 429, headers: { 'Retry-After': '60' } },
  );
}
