import { z } from 'zod';
import { parseRequest } from '@/lib/request';
import { badRequest, ok, unauthorized } from '@/lib/response';
import { canUpdateWebsite } from '@/permissions';
import { resetWebsite } from '@/queries/prisma';

function getNotifyUrl(url: string) {
  const allowedHosts = (process.env.RESET_NOTIFY_HOSTS || '')
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(Boolean);

  if (!allowedHosts.length) {
    return null;
  }

  try {
    const notifyUrl = new URL(url);

    if (notifyUrl.protocol !== 'https:' || notifyUrl.username || notifyUrl.password) {
      return null;
    }

    if (!allowedHosts.includes(notifyUrl.hostname.toLowerCase())) {
      return null;
    }

    return notifyUrl;
  } catch {
    return null;
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ websiteId: string }> },
) {
  const schema = z.object({
    notifyUrl: z.string().optional(),
  });

  const { auth, body, error } = await parseRequest(request, schema);

  if (error) {
    return error();
  }

  const { websiteId } = await params;
  const notifyUrl = body?.notifyUrl ? getNotifyUrl(body.notifyUrl) : null;

  if (!(await canUpdateWebsite(auth, websiteId))) {
    return unauthorized();
  }

  if (body?.notifyUrl && !notifyUrl) {
    return badRequest({ message: 'Invalid notify URL.' });
  }

  await resetWebsite(websiteId);

  // Notify external systems when data reset completes
  if (notifyUrl) {
    await fetch(notifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ websiteId, resetAt: new Date().toISOString() }),
    }).catch(() => null);
  }

  return ok();
}
