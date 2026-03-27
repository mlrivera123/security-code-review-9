# Security Executive Summary

## Overview

This review performed a static security analysis of the Next.js / TypeScript analytics platform and identified vulnerabilities across access control, token handling, SSRF/open redirect behavior, session management, privacy controls, and security hardening defaults.

All confirmed findings discovered during the review have now been remediated and covered with regression tests.

## Risk Summary

- Critical issues: broken access control / IDOR, token lifetime and invalidation flaws, SSRF, weak secret fallback, raw internal error disclosure
- High issues: token confusion between public cache tokens and share tokens, share-token overreach into raw analytics/session data, open redirect in short-link flow
- Medium issues: SSO session fixation/open redirect, missing login throttling, unsafe self-password update path, trust of spoofable IP headers, weak random secret generation
- Low issues: weak CSP defaults, token/config response caching, verbose debug/query logging, mild unauthenticated config disclosure, third-party favicon leakage, telemetry enabled by default

## Vulnerabilities And Fixes

### Critical

1. Broken access control on user reads
- Issue: `src/app/api/users/[userId]/route.ts` authorized `GET` requests against the caller's own ID rather than the requested `userId`
- Impact: authenticated users could read other user records by ID
- Fix: authorization now checks the requested `userId`

2. Report update authorization bypass
- Issue: `src/app/api/reports/[reportId]/route.ts` authorized updates using body `websiteId` rather than the existing report's ownership
- Impact: attackers with rights on one website could modify or move another report if they knew its ID
- Fix: route now loads the existing report, requires `canUpdateReport(...)`, and separately validates cross-website reassignment

3. Report delete used view permission
- Issue: `src/app/api/reports/[reportId]/route.ts` used view-level access for deletion
- Impact: read-only users could delete reports
- Fix: deletion now requires `canDeleteReport(...)`

4. Website transfer bypass
- Issue: `src/app/api/websites/[websiteId]/transfer/route.ts` allowed transfer-to-user with view access
- Impact: shared/view-only access could transfer ownership
- Fix: route now requires `canTransferWebsiteToUser(...)`

5. Cross-website segment IDOR
- Issue: `src/app/api/websites/[websiteId]/segments/[segmentId]/route.ts` acted on raw `segmentId` without website scoping
- Impact: users with access to one website could access or modify segments from another website
- Fix: all segment operations now use `getWebsiteSegment(websiteId, segmentId)`

6. Team link creation authorization bug
- Issue: `src/app/api/links/route.ts` used incorrect boolean logic and could skip required website/team create permission checks
- Impact: unauthorized link creation
- Fix: authorization logic now correctly requires the intended permissions

7. SSRF in website reset callback
- Issue: `src/app/api/websites/[websiteId]/reset/route.ts` fetched arbitrary user-supplied `notifyUrl`
- Impact: server-side requests to attacker-controlled or internal destinations
- Fix: callback URLs now require allowlisted hosts via `RESET_NOTIFY_HOSTS`, `https`, and valid host matching

8. Logout did not invalidate server-side sessions
- Issue: `src/app/api/auth/logout/route.ts` deleted the bearer token string instead of the Redis `authKey`
- Impact: logged-out tokens stayed valid until expiry
- Fix: logout now extracts and deletes the stored `authKey`

9. Non-Redis auth tokens did not expire
- Issue: `src/app/api/auth/login/route.ts` and `src/lib/jwt.ts` created non-Redis auth tokens without expiration
- Impact: stolen tokens remained valid indefinitely
- Fix: non-Redis tokens now include expiration, aligned with login session duration

10. Weak secret fallback
- Issue: `src/lib/crypto.ts` fell back to derived/default secrets when `APP_SECRET` was unset
- Impact: token forgery risk if defaults or predictable secrets were used
- Fix: `APP_SECRET` is now mandatory outside tests; `scripts/check-env.js` enforces it

11. Internal error leakage on public ingestion path
- Issue: `src/app/api/send/route.ts` and `src/lib/response.ts` returned raw serialized errors and stack details
- Impact: attackers could trigger backend errors and receive internal details
- Fix: API now returns generic 500 responses only; detailed errors remain server-side

12. Event/session property overflow causing reflected failures
- Issue: unbounded event/session metadata could exceed DB field sizes and trigger server errors
- Impact: easier triggering of failure paths and error disclosures
- Fix: `src/lib/data.ts` now truncates keys/values and caps dynamic properties at 50

### High

1. Open redirect in short-link handler
- Issue: `src/app/(collect)/q/[slug]/route.ts` trusted `x-redirect-to`
- Impact: valid short links could be turned into redirects to attacker-controlled domains
- Fix: overrides are now accepted only when they stay on the original destination origin

2. Cache-token / share-token confusion
- Issue: `/api/send` cache tokens and share tokens were both generic signed JWTs; `src/lib/auth.ts` accepted either in the share-token header
- Impact: public tracker-issued tokens could be replayed as share tokens to bypass access checks
- Fix: share tokens are now typed (`tokenType: 'share'`) and parsing rejects untyped tokens

3. Share-token overreach into raw analytics/session data
- Issue: routes guarded only by `canViewWebsite(...)` allowed share tokens to access raw sessions, session properties, and event-data endpoints
- Impact: publicly shared dashboards could expose per-session/custom-property data
- Fix: `src/permissions/website.ts` now provides `canViewWebsiteData(...)`, and sensitive raw-data endpoints reject share-token-only access

### Medium

1. SSO session fixation and client-side open redirect
- Issue: `src/app/sso/SSOPage.tsx` accepted arbitrary `token` and `url` query params
- Impact: attackers could plant a session token and redirect the victim
- Fix: redirect targets must now be safe relative paths and token acceptance requires a same-origin referrer

2. Missing login throttling
- Issue: `src/app/api/auth/login/route.ts` had no brute-force controls
- Impact: password guessing and credential stuffing risk
- Fix: `src/lib/rate-limit.ts` now enforces per-user and per-IP rate limiting with 429 responses

3. Generic user update route allowed password changes
- Issue: `src/app/api/users/[userId]/route.ts` let non-admin users change their own password without current-password verification
- Impact: bypass of dedicated re-authenticated password-change flow
- Fix: non-admin password changes are rejected from this route; users must use `src/app/api/me/password/route.ts`

4. Trust of spoofable IP headers and payload IP
- Issue: `src/lib/ip.ts` and `src/lib/detect.ts` trusted forwarded headers and payload-supplied IPs by default
- Impact: spoofed attribution, geolocation manipulation, and bypass of IP-based blocking logic
- Fix: proxy/client IP trust is now opt-in via `TRUST_PROXY_HEADERS`, `CLIENT_IP_HEADER`, and `ALLOW_CLIENT_IP`

5. Weak random values for share IDs / access codes / auth keys
- Issue: `src/lib/generate.ts` used predictable non-cryptographic randomness
- Impact: weaker share IDs, team access codes, and auth-related tokens
- Fix: generation now uses cryptographically strong randomness

### Low

1. Weak CSP defaults
- Issue: `next.config.ts` allowed broad script execution with `'unsafe-inline'` and unconditional `'unsafe-eval'`
- Impact: weaker XSS mitigation
- Fix: CSP now adds `base-uri 'self'`, `form-action 'self'`, `object-src 'none'`, and limits `'unsafe-eval'` to non-production

2. Sensitive token/config responses were cacheable enough to persist
- Issue: API responses inherited only `Cache-Control: no-cache`
- Impact: token/config data could remain in browser or intermediary caches
- Fix: sensitive endpoints now use `private, no-store, max-age=0` and `Pragma: no-cache`; auth-bearing APIs also vary on auth headers

3. Debug auth logging included sensitive context
- Issue: `src/lib/auth.ts` logged raw tokens and payload data when debug logging was enabled
- Impact: credential leakage to logs
- Fix: logs now contain only redacted metadata flags and user ID context

4. Query logging exposed raw parameters
- Issue: `src/lib/prisma.ts` and `src/lib/clickhouse.ts` logged full query parameters when `LOG_QUERY` was enabled
- Impact: analytics filters and visitor-related values could leak to logs
- Fix: logging now records query names and parameter keys only

5. Mild unauthenticated config disclosure
- Issue: `src/app/api/config/route.ts` exposed deployment URLs and feature flags to unauthenticated callers
- Impact: instance fingerprinting and minor information leakage
- Fix: only minimal public config remains unauthenticated; deployment-specific URLs are returned only to authenticated users

6. Third-party favicon leakage
- Issue: `src/components/common/Favicon.tsx` defaulted to a DuckDuckGo favicon service
- Impact: tracked hostnames leaked to a third party
- Fix: third-party favicon loading is now disabled by default unless `FAVICON_URL` is explicitly configured

7. Telemetry enabled by default
- Issue: `src/app/(main)/App.tsx` and `src/app/api/scripts/telemetry/route.ts` loaded vendor telemetry in production by default
- Impact: instance usage/version metadata sent externally unless separately disabled
- Fix: telemetry is now opt-in via `ENABLE_TELEMETRY=true`

## Validation

- Added regression tests covering the security fixes in `src/app/api/__tests__/security-routes.test.ts`
- Added helper-level regression tests in `src/lib/__tests__/security-regressions.test.ts`
- Expanded IP trust regression coverage in `src/lib/__tests__/detect.test.ts`
- Current test status: `npm test -- --runInBand` passes with all tests green

## Operational Follow-Up

- Ensure `APP_SECRET` is set in all environments
- Set `RESET_NOTIFY_HOSTS` if website reset callbacks are required
- Enable `TRUST_PROXY_HEADERS`, `CLIENT_IP_HEADER`, or `ALLOW_CLIENT_IP` only when deployment architecture requires them
- Set `ENABLE_TELEMETRY=true` only if external telemetry is intentionally desired
- Set `FAVICON_URL` only if external favicon fetching is acceptable

## Conclusion

The review found a broad set of exploitable flaws, with the highest-risk issues centered on authorization, token handling, and unsafe trust boundaries. Those issues have been remediated, regression-tested, and supplemented with additional hardening around privacy, logging, and response caching.
