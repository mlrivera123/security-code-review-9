import { z } from 'zod';
import { saveAuth } from '@/lib/auth';
import { ROLES } from '@/lib/constants';
import { secret } from '@/lib/crypto';
import { getIpAddress } from '@/lib/ip';
import { createSecureToken } from '@/lib/jwt';
import { checkPassword } from '@/lib/password';
import { getRateLimit, incrementRateLimit, resetRateLimit } from '@/lib/rate-limit';
import redis from '@/lib/redis';
import { parseRequest } from '@/lib/request';
import { json, tooManyRequests, unauthorized } from '@/lib/response';
import { getAllUserTeams, getUserByUsername } from '@/queries/prisma';

const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_ATTEMPT_WINDOW = 15 * 60;

export async function POST(request: Request) {
  const schema = z.object({
    username: z.string(),
    password: z.string(),
    remember: z.number().int().min(0).optional(),
  });

  const { body, error } = await parseRequest(request, schema, { skipAuth: true });

  if (error) {
    return error();
  }

  const { username, password, remember } = body;
  const normalizedUsername = username.trim().toLowerCase();
  const clientIp = getIpAddress(request.headers);
  const keys = [`login:user:${normalizedUsername}`];

  if (clientIp) {
    keys.push(`login:ip:${clientIp}`);
  }

  const limits = await Promise.all(keys.map(key => getRateLimit(key, LOGIN_ATTEMPT_LIMIT)));

  if (limits.some(limit => limit.blocked)) {
    return tooManyRequests({ message: 'Too many login attempts. Try again later.' });
  }

  const user = await getUserByUsername(username, { includePassword: true });

  if (!user || !checkPassword(password, user.password)) {
    await Promise.all(
      keys.map(key => incrementRateLimit(key, LOGIN_ATTEMPT_LIMIT, LOGIN_ATTEMPT_WINDOW)),
    );

    return unauthorized({ code: 'incorrect-username-password' });
  }

  await Promise.all(keys.map(key => resetRateLimit(key)));

  const { id, role, createdAt } = user;
  const expire = remember ? remember * 86400 : 86400;

  let token: string;

  if (redis.enabled) {
    token = await saveAuth({ userId: id, role }, expire);
  } else {
    token = createSecureToken({ userId: user.id, role }, secret(), { expiresIn: expire });
  }

  const teams = await getAllUserTeams(id);

  return json({
    token,
    user: { id, username, role, createdAt, isAdmin: role === ROLES.admin, teams },
  });
}
