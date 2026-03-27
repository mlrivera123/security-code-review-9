import { getAuthTokenPayload } from '@/lib/auth';
import redis from '@/lib/redis';
import { ok } from '@/lib/response';

export async function POST(request: Request) {
  if (redis.enabled) {
    const payload = getAuthTokenPayload(request);

    if (payload?.authKey) {
      await redis.client.del(payload.authKey);
    }
  }

  return ok();
}
