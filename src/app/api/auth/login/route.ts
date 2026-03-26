import { z } from 'zod';
import { saveAuth } from '@/lib/auth';
import { ROLES } from '@/lib/constants';
import { secret } from '@/lib/crypto';
import { getIpAddress } from '@/lib/ip';
import { createSecureToken } from '@/lib/jwt';
import { checkPassword, hashPassword, needsRehash } from '@/lib/password';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';
import redis from '@/lib/redis';
import { parseRequest } from '@/lib/request';
import { json, unauthorized } from '@/lib/response';
import { getAllUserTeams, getUserByUsername, updateUser } from '@/queries/prisma';

export async function POST(request: Request) {
  const schema = z.object({
    username: z.string(),
    password: z.string(),
    remember: z.number().int().min(0).max(30).optional(),
  });

  const { body, error } = await parseRequest(request, schema, { skipAuth: true });

  if (error) {
    return error();
  }

  const { username, password, remember } = body;

  // Rate limit: 5 attempts per IP per minute, 20 per username per 15 min
  const ip = getIpAddress(request.headers) || 'unknown';

  if (!(await checkRateLimit(`login:ip:${ip}`, 5, 60))) {
    return tooManyRequests();
  }

  if (!(await checkRateLimit(`login:user:${username}`, 20, 900))) {
    return tooManyRequests();
  }

  const user = await getUserByUsername(username, { includePassword: true });

  if (!user || !checkPassword(password, user.password)) {
    return unauthorized({ code: 'incorrect-username-password' });
  }

  // Transparently upgrade legacy hashes (e.g., bcrypt rounds < 12) on successful login
  if (needsRehash(user.password)) {
    await updateUser(user.id, { password: hashPassword(password) });
  }

  const { id, role, createdAt } = user;

  let token: string;

  if (redis.enabled) {
    // extend session lifetime for "remember me" requests
    const expire = remember ? remember * 86400 : 86400;
    token = await saveAuth({ userId: id, role }, expire);
  } else {
    token = createSecureToken({ userId: user.id, role }, secret());
  }

  const teams = await getAllUserTeams(id);

  return json({
    token,
    user: { id, username, role, createdAt, isAdmin: role === ROLES.admin, teams },
  });
}
