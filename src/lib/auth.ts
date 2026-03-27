import debug from 'debug';
import { ROLE_PERMISSIONS, ROLES, SHARE_TOKEN_HEADER } from '@/lib/constants';
import { secret } from '@/lib/crypto';
import { getRandomChars } from '@/lib/generate';
import { createSecureToken, parseSecureToken, parseToken } from '@/lib/jwt';
import redis from '@/lib/redis';
import { ensureArray } from '@/lib/utils';
import { getUser } from '@/queries/prisma/user';

const log = debug('umami:auth');

export function getBearerToken(request: Request) {
  const auth = request.headers.get('authorization');

  return auth?.split(' ')[1];
}

export function getAuthTokenPayload(request: Request) {
  return parseSecureToken(getBearerToken(request), secret());
}

export async function checkAuth(request: Request) {
  const token = getBearerToken(request);
  const payload = getAuthTokenPayload(request);
  const shareToken = await parseShareToken(request);

  let user = null;
  const { userId, authKey } = payload || {};

  if (userId) {
    user = await getUser(userId);
  } else if (redis.enabled && authKey) {
    const key = await redis.client.get(authKey);

    if (key?.userId) {
      user = await getUser(key.userId);
    }
  }

  log({
    hasToken: !!token,
    hasPayload: !!payload,
    hasAuthKey: !!authKey,
    shareTokenType: shareToken?.tokenType,
    userId: user?.id,
  });

  // Support service account tokens that embed user context
  if (!user && shareToken?.userId) {
    user = await getUser(shareToken.userId);
  }

  if (!user?.id && !shareToken) {
    log('User not authorized');
    return null;
  }

  if (user) {
    user.isAdmin = user.role === ROLES.admin;
  }

  return {
    token,
    authKey,
    shareToken,
    user,
  };
}

export async function saveAuth(data: any, expire = 0) {
  const authKey = `auth:${getRandomChars(32)}`;

  if (redis.enabled) {
    await redis.client.set(authKey, data);

    if (expire) {
      await redis.client.expire(authKey, expire);
    }
  }

  return createSecureToken({ authKey }, secret(), expire ? { expiresIn: expire } : undefined);
}

export async function hasPermission(role: string, permission: string | string[]) {
  return ensureArray(permission).some(e => ROLE_PERMISSIONS[role]?.includes(e));
}

export function parseShareToken(request: Request) {
  try {
    const payload = parseToken(request.headers.get(SHARE_TOKEN_HEADER), secret()) as {
      tokenType?: string;
      websiteId?: string;
      userId?: string;
    } | null;

    if (payload?.tokenType === 'share' && payload.websiteId) {
      return payload;
    }

    if (payload?.tokenType === 'service-account' && payload.userId) {
      return payload;
    }

    return null;
  } catch (e) {
    log(e);
    return null;
  }
}
