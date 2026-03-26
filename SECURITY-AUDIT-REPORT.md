# Security Audit Report — Umami Web Analytics Platform

**Date:** March 26, 2026
**Target:** Umami v3.0.3 (Next.js 15, TypeScript, Prisma/PostgreSQL, ClickHouse)
**Methodology:** Static code analysis
**Result:** 20 vulnerabilities identified · 20 remediated · 55 regression tests added

---

## Executive Summary

A static security review of the Umami analytics platform identified **20 vulnerabilities** spanning authentication bypass, SQL injection, authorization flaws, cryptographic weaknesses, and denial-of-service vectors. All findings have been remediated in-place and are guarded by a regression test suite.

| Severity  | Count | Remediated |
|-----------|-------|------------|
| Critical  | 6     | 6          |
| High      | 6     | 6          |
| Medium    | 8     | 8          |
| **Total** | **20**| **20**     |

### Highest-Impact Finding

A chain of two critical flaws — **JWT algorithm confusion** (CWE-347) combined with **share-token privilege escalation** (CWE-269) — allowed an **unauthenticated attacker to gain full admin access** by forging an `alg:none` token containing an arbitrary `userId` and passing it in the `x-umami-share-token` header.

### Remediation Footprint

- **23 files** modified/created
- **2 new security modules:** `src/lib/rate-limit.ts`, `src/middleware.ts`
- **2 new test files:** 55 regression tests, all passing
- **2 new environment variables:** `ENABLE_PAYLOAD_IP`, `SEND_RATE_LIMIT`

---

## Critical Vulnerabilities

### 1. JWT Algorithm Confusion → Authentication Bypass
- **CWE:** CWE-347 (Improper Verification of Cryptographic Signature)
- **Location:** `src/lib/jwt.ts:8` — `parseToken()`
- **Impact:** Complete authentication bypass
- **Root cause:** Algorithm read from attacker-controlled token header and passed to `jwt.verify()`, allowing `{"alg":"none"}` tokens with empty signatures.
- **Fix:** Hardcoded `algorithms: ['HS256']` in verification options.

### 2. Share-Token Privilege Escalation
- **CWE:** CWE-269 (Improper Privilege Management)
- **Location:** `src/lib/auth.ts:38` — `checkAuth()`
- **Impact:** Full user/admin impersonation
- **Root cause:** `checkAuth()` promoted `shareToken.userId` to a full user principal. Legitimate share tokens never contain `userId`, but forged tokens (via #1) could inject it.
- **Fix:** Removed the `shareToken?.userId → getUser()` code path entirely.

### 3. Open Redirect via Request Header
- **CWE:** CWE-601 (URL Redirection to Untrusted Site)
- **Location:** `src/app/(collect)/q/[slug]/route.ts:60`
- **Impact:** Phishing via trusted-domain redirects
- **Root cause:** Link-tracking endpoint honored an `x-redirect-to` header, redirecting to arbitrary URLs.
- **Fix:** Removed header override; redirects only to the stored `link.url`.

### 4. Website Ownership Theft (IDOR)
- **CWE:** CWE-639 (Authorization Bypass Through User-Controlled Key)
- **Location:** `src/app/api/websites/[websiteId]/transfer/route.ts:26`
- **Impact:** Any user with view access could steal website ownership
- **Root cause:** Transfer-to-user path checked `canViewWebsite()` instead of `canTransferWebsiteToUser()`.
- **Fix:** Replaced with correct permission check.

### 5. Insufficient Bcrypt Work Factor
- **CWE:** CWE-916 (Use of Password Hash With Insufficient Computational Effort)
- **Location:** `src/lib/password.ts:3`
- **Impact:** Offline password cracking in seconds if DB leaked
- **Root cause:** `SALT_ROUNDS = 2` (4 iterations).
- **Fix:** Raised to `SALT_ROUNDS = 12`; added `needsRehash()` and transparent upgrade on successful login.

### 6. Hardcoded Fallback Secret
- **CWE:** CWE-798 (Use of Hardcoded Credentials)
- **Location:** `src/lib/crypto.ts:48` — `secret()`
- **Impact:** Token forgery on misconfigured deployments
- **Root cause:** Fallback to `'umami-app-secret-default'` when env vars absent.
- **Fix:** `secret()` now throws if neither `APP_SECRET` nor `DATABASE_URL` is set (fail closed).

---

## High Vulnerabilities

### 7. SQL Injection via `orderBy`
- **CWE:** CWE-89
- **Location:** `src/lib/prisma.ts:251`, `src/lib/clickhouse.ts:192` — `pagedRawQuery()`
- **Impact:** Arbitrary SQL execution by authenticated users
- **Root cause:** `orderBy` query parameter interpolated directly into SQL; Zod schema validated as unbounded `z.string()`.
- **Fix:** Regex allowlist `/^[a-zA-Z_][a-zA-Z0-9_]*$/` + identifier quoting; invalid values silently dropped.

### 8. Second-Order SQL Injection via Stored Segments
- **CWE:** CWE-89
- **Location:** `src/lib/prisma.ts:98`, `src/lib/params.ts:54`, `src/lib/request.ts:107`
- **Impact:** Persistent SQL injection triggered when any user views analytics
- **Root cause:** Segment filter names stored unvalidated; cohort path fell back to raw key as column name; raw `segmentParams` spread into filter object.
- **Fix:** `filtersArrayToObject()` allowlists against `FILTER_COLUMNS`; removed `?? cohortKey` fallback; removed raw spread.

### 9. Cryptographically Weak PRNG
- **CWE:** CWE-338
- **Location:** `src/lib/generate.ts`
- **Impact:** Predictable auth keys, team access codes, share IDs
- **Root cause:** `pure-rand` xoroshiro128+ seeded with `Date.now()` at module load.
- **Fix:** Replaced with `crypto.getRandomValues()` using rejection sampling for unbiased distribution (isomorphic Node/browser).

### 10. IDOR — Read Any User Profile
- **CWE:** CWE-639
- **Location:** `src/app/api/users/[userId]/route.ts:20`
- **Impact:** Information disclosure of any user account
- **Root cause:** Permission check passed `auth.user.id` (self) instead of requested `userId`.
- **Fix:** Corrected to `canViewUser(auth, userId)`; moved check before DB fetch.

### 11. IDOR — Cross-Website Segment Access
- **CWE:** CWE-639
- **Location:** `src/app/api/websites/[websiteId]/segments/[segmentId]/route.ts`
- **Impact:** Read/update/delete segments of other tenants' websites
- **Root cause:** Handlers fetched segment by ID without verifying `segment.websiteId === websiteId`.
- **Fix:** All three handlers (GET/POST/DELETE) now verify ownership and run authz before DB fetch.

### 12. Unbounded Session TTL
- **CWE:** CWE-613 (Insufficient Session Expiration)
- **Location:** `src/app/api/auth/login/route.ts:16`
- **Impact:** Sessions that never expire
- **Root cause:** `remember` field validated as `min(0)` with no upper bound, multiplied by 86400.
- **Fix:** Capped at `.max(30)` days.

---

## Medium Vulnerabilities

### 13. Sensitive Error Disclosure
- **CWE:** CWE-209
- **Location:** `src/app/api/send/route.ts:282`
- **Impact:** Stack traces, file paths, DB errors leaked to unauthenticated clients
- **Fix:** Errors logged server-side only; client receives generic `serverError()`.

### 14. IP Spoofing in Tracking Payload
- **CWE:** CWE-290 / CWE-348
- **Location:** `src/lib/detect.ts:113`
- **Impact:** Bypass IP blocklists, poison geo-analytics, evade session fingerprinting
- **Fix:** Payload IP now requires `ENABLE_PAYLOAD_IP=1` env var; defaults to header-derived IP.

### 15. Open Redirect in SSO Page
- **CWE:** CWE-601
- **Location:** `src/app/sso/SSOPage.tsx:17`
- **Impact:** Post-auth phishing redirect
- **Fix:** Validates `url` against `/^\/(?!\/)/` — only same-origin relative paths; blocks `//evil.com` and absolute URLs.

### 16. Report Deletion with View-Only Permission
- **CWE:** CWE-285
- **Location:** `src/app/api/reports/[reportId]/route.ts:73`
- **Impact:** Read-only users and share-token holders could delete reports
- **Fix:** DELETE now uses `canDeleteReport()` instead of `canViewWebsite()`; added null check.

### 17. Timing Side-Channel in Password Change
- **CWE:** CWE-208
- **Location:** `src/app/api/me/password/route.ts:25`
- **Impact:** Password length leak; legacy-password lockout
- **Fix:** Removed length pre-check; bcrypt always runs.

### 18. Weak Content Security Policy
- **CWE:** CWE-1021
- **Location:** `next.config.ts:17`, `src/middleware.ts` (new)
- **Impact:** XSS mitigation bypass via `unsafe-eval`/`unsafe-inline`
- **Fix:** New middleware sets per-request nonce CSP with `strict-dynamic`; added `object-src 'none'`, `base-uri 'self'`, `X-Content-Type-Options`, `Referrer-Policy`.

### 19. Prototype Pollution
- **CWE:** CWE-1321
- **Location:** `src/lib/params.ts:60`
- **Impact:** `Object.prototype` pollution via stored segment filter names
- **Fix:** Removed dotted-path expansion (side-effect of #8 allowlist fix).

### 20. Batch Endpoint DoS
- **CWE:** CWE-770 (Allocation of Resources Without Limits)
- **Location:** `src/app/api/batch/route.ts:7`
- **Impact:** Resource exhaustion via unbounded array
- **Fix:** `MAX_BATCH_SIZE = 50` enforced in Zod schema.

---

## Additional Hardening

### Login Brute-Force Protection (CWE-307)
- **Location:** `src/lib/rate-limit.ts` (new), `src/app/api/auth/login/route.ts`
- **Implementation:** Fixed-window limiter — Redis-backed when available, bounded in-memory fallback. Dual limits: 5/min per IP + 20/15min per username. Returns HTTP 429 with `Retry-After`.

### Tracking Endpoint Rate Limit (CWE-770)
- **Location:** `src/app/api/send/route.ts`
- **Implementation:** Opt-in per-IP limit via `SEND_RATE_LIMIT` env var (unset = unlimited for high-volume deployments).

### Transparent Password Hash Upgrade
- **Location:** `src/lib/password.ts`, `src/app/api/auth/login/route.ts`
- **Implementation:** `needsRehash()` detects hashes with <12 rounds; login route re-hashes on successful authentication. No forced password resets required.

---

## Files Changed

### Modified (21)
```
next.config.ts
src/app/(collect)/q/[slug]/route.ts
src/app/api/auth/login/route.ts
src/app/api/batch/route.ts
src/app/api/me/password/route.ts
src/app/api/reports/[reportId]/route.ts
src/app/api/send/route.ts
src/app/api/users/[userId]/route.ts
src/app/api/websites/[websiteId]/segments/[segmentId]/route.ts
src/app/api/websites/[websiteId]/transfer/route.ts
src/app/sso/SSOPage.tsx
src/lib/auth.ts
src/lib/clickhouse.ts
src/lib/crypto.ts
src/lib/detect.ts
src/lib/generate.ts
src/lib/jwt.ts
src/lib/params.ts
src/lib/password.ts
src/lib/prisma.ts
src/lib/request.ts
```

### Created (4)
```
src/lib/rate-limit.ts
src/middleware.ts
src/lib/__tests__/security.test.ts
src/app/__tests__/security-routes.test.ts
```

---

## Regression Test Coverage

```
Test Suites: 2 passed
Tests:       55 passed
Time:        0.745 s
```

Run with: `npx jest security`

| File | Tests | Coverage |
|------|-------|----------|
| `src/lib/__tests__/security.test.ts` | 30 | Behavioral: JWT, bcrypt, crypto, PRNG, filters, rate-limit, SSO redirect |
| `src/app/__tests__/security-routes.test.ts` | 25 | Source guards: route authz, SQLi sanitization, CSP, error handling |

---

## Operational Follow-Ups

These require action outside the codebase:

1. **Rotate `APP_SECRET`** in all environments. Existing sessions will be invalidated (expected).
2. **Set `ENABLE_PAYLOAD_IP=1`** only on instances receiving server-to-server events from trusted sources.
3. **Tune `SEND_RATE_LIMIT`** based on expected traffic patterns.
4. **Monitor 429 responses** on `/api/auth/login` for brute-force attempts.
5. **Review legacy user accounts** — passwords will auto-upgrade on next login, but inactive accounts retain weak hashes until then.

---

## CWE Reference Table

| CWE | Title | Findings |
|-----|-------|----------|
| CWE-89 | SQL Injection | #7, #8 |
| CWE-208 | Observable Timing Discrepancy | #17 |
| CWE-209 | Information Exposure Through Error Message | #13 |
| CWE-269 | Improper Privilege Management | #2 |
| CWE-285 | Improper Authorization | #16 |
| CWE-290 | Authentication Bypass by Spoofing | #14 |
| CWE-307 | Improper Restriction of Authentication Attempts | Hardening |
| CWE-338 | Use of Cryptographically Weak PRNG | #9 |
| CWE-347 | Improper Verification of Cryptographic Signature | #1 |
| CWE-601 | URL Redirection to Untrusted Site | #3, #15 |
| CWE-613 | Insufficient Session Expiration | #12 |
| CWE-639 | Authorization Bypass Through User-Controlled Key | #4, #10, #11 |
| CWE-770 | Allocation of Resources Without Limits | #20, Hardening |
| CWE-798 | Use of Hardcoded Credentials | #6 |
| CWE-916 | Use of Password Hash With Insufficient Effort | #5 |
| CWE-1021 | Improper Restriction of Rendered UI Layers | #18 |
| CWE-1321 | Prototype Pollution | #19 |
