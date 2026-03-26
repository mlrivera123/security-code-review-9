import { type NextRequest, NextResponse } from 'next/server';

const frameAncestors = process.env.ALLOWED_FRAME_URLS || '';

export const config = {
  matcher: [
    /*
     * Apply CSP nonce to all page routes, excluding:
     * - API routes (JSON responses, have their own CORS headers)
     * - Static files (_next/static, _next/image)
     * - Tracker script and collect routes
     * - Public assets
     */
    {
      source:
        '/((?!api|_next/static|_next/image|script\\.js|telemetry\\.js|p/|q/|favicon|site\\.webmanifest|.*\\.(?:ico|png|svg|jpg|jpeg|gif|webp|json|mmdb)).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};

export function middleware(request: NextRequest) {
  const nonce = crypto.randomUUID().replace(/-/g, '');

  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' https: data:`,
    `connect-src 'self' https:`,
    `font-src 'self' data:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'self' ${frameAncestors}`.trim(),
  ].join('; ');

  // Forward nonce to the app so Next.js can attach it to generated <script> tags
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  response.headers.set('Content-Security-Policy', csp);

  return response;
}
