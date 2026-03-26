/**
 * Route-level security regression tests.
 *
 * These assert on source code rather than runtime behaviour because the
 * routes depend on live DB/Redis connections. The goal is to fail CI if
 * someone reintroduces a vulnerable pattern.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ─────────────────────────────────────────────────────────────────────────────
// #3  CWE-601  Open redirect in link-tracking
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-601: link redirect (src/app/(collect)/q/[slug]/route.ts)', () => {
  const src = read('src/app/(collect)/q/[slug]/route.ts');

  test('does not read x-redirect-to header', () => {
    expect(src).not.toMatch(/x-redirect-to/i);
  });

  test('redirects only to stored link.url', () => {
    expect(src).toMatch(/NextResponse\.redirect\(link\.url\)/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #4  CWE-639  Website transfer uses correct permission
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-639: website transfer authz (src/app/api/websites/[websiteId]/transfer/route.ts)', () => {
  const src = read('src/app/api/websites/[websiteId]/transfer/route.ts');

  test('imports canTransferWebsiteToUser', () => {
    expect(src).toMatch(/canTransferWebsiteToUser/);
  });

  test('user transfer path does not use canViewWebsite', () => {
    // canViewWebsite must not gate the userId branch
    const userBranch = src.slice(src.indexOf('if (userId)'), src.indexOf('else if (teamId)'));
    expect(userBranch).toMatch(/canTransferWebsiteToUser/);
    expect(userBranch).not.toMatch(/canViewWebsite/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #7  CWE-89  orderBy SQL injection in pagedRawQuery
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-89: orderBy sanitization (src/lib/prisma.ts, src/lib/clickhouse.ts)', () => {
  const REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

  test('identifier regex rejects SQL injection payloads', () => {
    expect(REGEX.test('1;DROP TABLE users;--')).toBe(false);
    expect(REGEX.test('name ASC, (SELECT 1)')).toBe(false);
    expect(REGEX.test('name--')).toBe(false);
    expect(REGEX.test("name'")).toBe(false);
    expect(REGEX.test('name OR 1=1')).toBe(false);
  });

  test('identifier regex accepts valid column names', () => {
    expect(REGEX.test('createdAt')).toBe(true);
    expect(REGEX.test('url_path')).toBe(true);
    expect(REGEX.test('_id')).toBe(true);
  });

  test('prisma pagedRawQuery validates orderBy', () => {
    const src = read('src/lib/prisma.ts');
    expect(src).toMatch(/ORDER_BY_REGEX/);
    expect(src).toMatch(/ORDER_BY_REGEX\.test\(orderBy\)/);
  });

  test('clickhouse pagedRawQuery validates orderBy', () => {
    const src = read('src/lib/clickhouse.ts');
    expect(src).toMatch(/ORDER_BY_REGEX/);
    expect(src).toMatch(/ORDER_BY_REGEX\.test\(orderBy\)/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #8  CWE-89  Cohort column fallback removed
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-89: cohort column fallback (src/lib/prisma.ts)', () => {
  test('cohort filter does not fall back to raw key as column name', () => {
    const src = read('src/lib/prisma.ts');
    // The vulnerable pattern: FILTER_COLUMNS[cohortKey] ?? cohortKey
    expect(src).not.toMatch(/FILTER_COLUMNS\[\w+\]\s*\?\?\s*\w+/);
  });

  test('segment merge does not spread raw segmentParams into filters', () => {
    const src = read('src/lib/request.ts');
    expect(src).not.toMatch(/Object\.assign\(filters,\s*segmentParams,/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #10  CWE-639  User profile IDOR
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-639: user profile IDOR (src/app/api/users/[userId]/route.ts)', () => {
  const src = read('src/app/api/users/[userId]/route.ts');

  test('GET checks requested userId, not auth.user.id', () => {
    // The vulnerable call: canViewUser(auth, auth.user.id)
    expect(src).not.toMatch(/canViewUser\(auth,\s*auth\.user\.id\)/);
    expect(src).toMatch(/canViewUser\(auth,\s*userId\)/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #11  CWE-639  Cross-website segment IDOR
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-639: segment IDOR (src/app/api/websites/[websiteId]/segments/[segmentId]/route.ts)', () => {
  const src = read('src/app/api/websites/[websiteId]/segments/[segmentId]/route.ts');

  test('all handlers verify segment.websiteId matches path websiteId', () => {
    const matches = src.match(/segment\.websiteId\s*!==\s*websiteId/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(3); // GET, POST, DELETE
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #12  CWE-613  Unbounded session TTL
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-613: session TTL cap (src/app/api/auth/login/route.ts)', () => {
  const src = read('src/app/api/auth/login/route.ts');

  test('remember field has max bound', () => {
    expect(src).toMatch(/remember:\s*z\.number\(\)\.int\(\)\.min\(0\)\.max\(\d+\)/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #13  CWE-209  Error disclosure in /api/send
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-209: error disclosure (src/app/api/send/route.ts)', () => {
  const src = read('src/app/api/send/route.ts');

  test('does not return stack traces to client', () => {
    expect(src).not.toMatch(/stack:\s*e\??\.\s*stack/);
    expect(src).not.toMatch(/errorObject:/);
  });

  test('serverError called without sensitive payload', () => {
    expect(src).toMatch(/return serverError\(\)/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #16  CWE-285  Report deletion authz
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-285: report deletion (src/app/api/reports/[reportId]/route.ts)', () => {
  const src = read('src/app/api/reports/[reportId]/route.ts');

  test('DELETE uses canDeleteReport', () => {
    expect(src).toMatch(/canDeleteReport/);
  });

  test('DELETE does not use canViewWebsite for authorization', () => {
    const deleteHandler = src.slice(src.indexOf('export async function DELETE'));
    expect(deleteHandler).not.toMatch(/canViewWebsite/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #17  CWE-208  Timing side-channel in password change
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-208: timing leak (src/app/api/me/password/route.ts)', () => {
  const src = read('src/app/api/me/password/route.ts');

  test('no length pre-check before bcrypt', () => {
    expect(src).not.toMatch(/currentPassword\.length\s*[<>]/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #18  CWE-1021  CSP hardening
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-1021: CSP (src/middleware.ts, next.config.ts)', () => {
  test('middleware sets nonce-based CSP without unsafe-eval', () => {
    const src = read('src/middleware.ts');
    expect(src).toMatch(/nonce-/);
    expect(src).toMatch(/strict-dynamic/);
    expect(src).not.toMatch(/unsafe-eval/);
  });

  test('next.config.ts no longer ships unsafe-eval', () => {
    const src = read('next.config.ts');
    expect(src).not.toMatch(/unsafe-eval/);
  });

  test('CSP includes object-src none and base-uri self', () => {
    const src = read('src/middleware.ts');
    expect(src).toMatch(/object-src 'none'/);
    expect(src).toMatch(/base-uri 'self'/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #20  CWE-770  Batch size limit
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-770: batch DoS (src/app/api/batch/route.ts)', () => {
  const src = read('src/app/api/batch/route.ts');

  test('batch array has max size', () => {
    expect(src).toMatch(/\.max\(\s*MAX_BATCH_SIZE/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// CWE-307  Login brute-force protection
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-307: login rate limit (src/app/api/auth/login/route.ts)', () => {
  const src = read('src/app/api/auth/login/route.ts');

  test('login route calls checkRateLimit', () => {
    expect(src).toMatch(/checkRateLimit/);
  });

  test('rate limits both IP and username', () => {
    expect(src).toMatch(/login:ip:/);
    expect(src).toMatch(/login:user:/);
  });

  test('transparently re-hashes weak passwords', () => {
    expect(src).toMatch(/needsRehash/);
    expect(src).toMatch(/hashPassword\(password\)/);
  });
});
