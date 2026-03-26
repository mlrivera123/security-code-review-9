/**
 * Security regression test suite.
 *
 * Each block documents the vulnerability it guards against so future
 * maintainers understand why the assertion exists before "optimizing" it away.
 */
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// ─────────────────────────────────────────────────────────────────────────────
// #1  CWE-347  JWT algorithm confusion → auth bypass
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-347: JWT algorithm confusion (src/lib/jwt.ts)', () => {
  const { createToken, parseToken } = require('../jwt');
  const secret = 'test-secret';

  test('rejects token with alg=none', () => {
    // Hand-craft an unsigned token: header.payload.<empty>
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ userId: 'admin', isAdmin: true })).toString(
      'base64url',
    );
    const forged = `${header}.${payload}.`;

    expect(parseToken(forged, secret)).toBeNull();
  });

  test('rejects token signed with a different secret', () => {
    const forged = jwt.sign({ userId: 'admin' }, 'attacker-secret', { algorithm: 'HS256' });
    expect(parseToken(forged, secret)).toBeNull();
  });

  test('rejects RS256 token (public-key confusion)', () => {
    // Attacker signs with HS256 using the server's *public* key as the secret,
    // then labels it RS256 hoping the server will accept the header alg.
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ userId: 'admin' })).toString('base64url');
    const forged = `${header}.${payload}.fakesig`;

    expect(parseToken(forged, secret)).toBeNull();
  });

  test('accepts legitimate HS256 token', () => {
    const token = createToken({ userId: 'u1' }, secret);
    const result = parseToken(token, secret);
    expect(result).toMatchObject({ userId: 'u1' });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #2  CWE-269  Share-token privilege escalation
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-269: share-token must not grant user identity (src/lib/auth.ts)', () => {
  test('checkAuth source does not promote shareToken.userId to a user principal', () => {
    // Static guard: the vulnerable code path read `shareToken?.userId` and
    // called getUser(). Ensure that string is gone so it can't be reintroduced.
    const fs = require('node:fs');
    const path = require('node:path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'auth.ts'), 'utf8');

    expect(src).not.toMatch(/shareToken\??\.userId/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #5  CWE-916  Bcrypt work factor + transparent re-hash helper
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-916: bcrypt work factor (src/lib/password.ts)', () => {
  const { hashPassword, checkPassword, needsRehash } = require('../password');

  test('new hashes use >= 12 rounds', () => {
    const hash = hashPassword('correct horse battery staple');
    expect(bcrypt.getRounds(hash)).toBeGreaterThanOrEqual(12);
  });

  test('needsRehash flags legacy 2-round hashes', () => {
    const legacy = bcrypt.hashSync('pw', 2);
    expect(needsRehash(legacy)).toBe(true);
  });

  test('needsRehash accepts current hashes', () => {
    const current = hashPassword('pw');
    expect(needsRehash(current)).toBe(false);
  });

  test('legacy hashes still verify (so transparent upgrade is possible)', () => {
    const legacy = bcrypt.hashSync('pw', 2);
    expect(checkPassword('pw', legacy)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #6  CWE-798  Hardcoded fallback secret
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-798: no hardcoded fallback secret (src/lib/crypto.ts)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'crypto.ts'), 'utf8');

  test('no hardcoded default secret literal', () => {
    expect(src).not.toMatch(/umami-app-secret-default/);
  });

  test('secret() throws when env vars are absent', () => {
    jest.isolateModules(() => {
      const prevApp = process.env.APP_SECRET;
      const prevDb = process.env.DATABASE_URL;
      delete process.env.APP_SECRET;
      delete process.env.DATABASE_URL;

      try {
        const { secret } = require('../crypto');
        expect(() => secret()).toThrow();
      } finally {
        if (prevApp !== undefined) process.env.APP_SECRET = prevApp;
        if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
      }
    });
  });

  test('secret() succeeds when APP_SECRET is set', () => {
    jest.isolateModules(() => {
      process.env.APP_SECRET = 'test-secret-value';
      const { secret } = require('../crypto');
      expect(typeof secret()).toBe('string');
      expect(secret().length).toBeGreaterThan(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #8 + #19  CWE-89 / CWE-1321  Filter allowlist & prototype pollution
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-89/1321: filter-name allowlist (src/lib/params.ts)', () => {
  const { filtersArrayToObject } = require('../params');

  test('drops unknown filter names (blocks second-order SQLi)', () => {
    const result = filtersArrayToObject([
      { name: 'browser', operator: 'eq', value: 'chrome' },
      { name: '1=1); DROP TABLE users;--', operator: 'eq', value: 'x' },
      { name: 'malicious_column', operator: 'eq', value: 'x' },
    ]);

    expect(result).toHaveProperty('browser');
    expect(Object.keys(result)).toEqual(['browser']);
  });

  test('does not pollute Object.prototype via __proto__', () => {
    const before = ({} as any).polluted;

    filtersArrayToObject([
      { name: '__proto__.polluted', operator: 'eq', value: 'yes' } as any,
      { name: '__proto__', operator: 'eq', value: 'yes' } as any,
    ]);

    expect(({} as any).polluted).toBe(before);
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  test('does not pollute via constructor.prototype', () => {
    filtersArrayToObject([
      { name: 'constructor.prototype.pwned', operator: 'eq', value: '1' } as any,
    ]);
    expect(({} as any).pwned).toBeUndefined();
  });

  test('dotted paths are no longer expanded into nested objects', () => {
    const result = filtersArrayToObject([{ name: 'a.b.c', operator: 'eq', value: 'v' } as any]);
    expect(result).not.toHaveProperty('a');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #9  CWE-338  Cryptographically weak PRNG
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-338: secure randomness (src/lib/generate.ts)', () => {
  const { getRandomChars, random } = require('../generate');
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'generate.ts'), 'utf8');

  test('does not use seeded PRNG (pure-rand / Date.now seed)', () => {
    expect(src).not.toMatch(/pure-rand/);
    expect(src).not.toMatch(/Date\.now\(\)/);
    expect(src).not.toMatch(/xoroshiro/);
  });

  test('uses crypto.getRandomValues', () => {
    expect(src).toMatch(/crypto\.getRandomValues/);
  });

  test('produces correct length and charset', () => {
    const s = getRandomChars(32);
    expect(s).toHaveLength(32);
    expect(s).toMatch(/^[0-9a-zA-Z]+$/);
  });

  test('consecutive calls differ (basic entropy check)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(getRandomChars(16));
    expect(seen.size).toBe(50);
  });

  test('random(min, max) stays in range', () => {
    for (let i = 0; i < 200; i++) {
      const n = random(5, 10);
      expect(n).toBeGreaterThanOrEqual(5);
      expect(n).toBeLessThanOrEqual(10);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #14  CWE-290  IP spoofing via payload
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-290: payload IP spoofing (src/lib/detect.ts)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'detect.ts'), 'utf8');

  test('payload IP is gated behind ENABLE_PAYLOAD_IP', () => {
    expect(src).toMatch(/ENABLE_PAYLOAD_IP/);
    // The unconditional `payload?.ip ?? getIpAddress(...)` pattern must be gone
    expect(src).not.toMatch(/payload\?\.\s*ip\s*\?\?\s*getIpAddress/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #15  CWE-601  Open redirect in SSO page
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-601: SSO redirect validation (src/app/sso/SSOPage.tsx)', () => {
  // The fix enforces /^\/(?!\/)/ — test the regex directly so the test
  // survives refactors that keep the same semantics.
  const SAFE = /^\/(?!\/)/;

  test('rejects absolute URLs', () => {
    expect(SAFE.test('https://evil.com')).toBe(false);
    expect(SAFE.test('http://evil.com')).toBe(false);
  });

  test('rejects protocol-relative URLs (//evil.com)', () => {
    expect(SAFE.test('//evil.com')).toBe(false);
  });

  test('rejects javascript: scheme', () => {
    expect(SAFE.test('javascript:alert(1)')).toBe(false);
  });

  test('accepts same-origin relative paths', () => {
    expect(SAFE.test('/dashboard')).toBe(true);
    expect(SAFE.test('/websites/123')).toBe(true);
  });

  test('regex is present in SSOPage source', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const src = fs.readFileSync(
      path.join(__dirname, '..', '..', 'app', 'sso', 'SSOPage.tsx'),
      'utf8',
    );
    expect(src).toMatch(/\^\\\/\(\?!\\\/\)/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Rate limiter  CWE-307 / CWE-770
// ─────────────────────────────────────────────────────────────────────────────
describe('CWE-307: rate limiter (src/lib/rate-limit.ts)', () => {
  test('allows up to limit then blocks', async () => {
    jest.isolateModules(async () => {
      delete process.env.REDIS_URL; // force in-memory path
      const { checkRateLimit } = require('../rate-limit');

      const key = `test:${Math.random()}`;
      const results: boolean[] = [];
      for (let i = 0; i < 7; i++) {
        results.push(await checkRateLimit(key, 5, 60));
      }

      expect(results.slice(0, 5).every(Boolean)).toBe(true);
      expect(results[5]).toBe(false);
      expect(results[6]).toBe(false);
    });
  });

  test('independent keys do not interfere', async () => {
    jest.isolateModules(async () => {
      delete process.env.REDIS_URL;
      const { checkRateLimit } = require('../rate-limit');

      for (let i = 0; i < 5; i++) await checkRateLimit('rl:a', 5, 60);
      expect(await checkRateLimit('rl:a', 5, 60)).toBe(false);
      expect(await checkRateLimit('rl:b', 5, 60)).toBe(true);
    });
  });

  test('tooManyRequests returns 429', async () => {
    const { tooManyRequests } = require('../rate-limit');
    const res = tooManyRequests();
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBeTruthy();
  });
});
