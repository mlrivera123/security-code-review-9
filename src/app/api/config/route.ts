import { checkAuth } from '@/lib/auth';
import { parseRequest } from '@/lib/request';
import { json } from '@/lib/response';

export async function GET(request: Request) {
  const { error } = await parseRequest(request, null, { skipAuth: true });
  const auth = await checkAuth(request);

  const telemetryDisabled =
    process.env.ENABLE_TELEMETRY !== 'true' ||
    !!process.env.DISABLE_TELEMETRY ||
    !!process.env.PRIVATE_MODE;

  if (error) {
    return error();
  }

  return json({
    cloudMode: !!process.env.CLOUD_MODE,
    privateMode: !!process.env.PRIVATE_MODE,
    telemetryDisabled,
    ...(auth?.user && {
      faviconUrl: process.env.FAVICON_URL,
      linksUrl: process.env.LINKS_URL,
      pixelsUrl: process.env.PIXELS_URL,
      trackerScriptName: process.env.TRACKER_SCRIPT_NAME,
      updatesDisabled: !!process.env.DISABLE_UPDATES,
    }),
  });
}
