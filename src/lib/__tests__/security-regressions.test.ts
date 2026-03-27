jest.mock('@/queries/prisma/user', () => ({
  getUser: jest.fn(),
}));

jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: { enabled: false, client: {} },
}));

jest.mock('@/queries/prisma', () => ({
  getLink: jest.fn(),
  getPixel: jest.fn(),
  getTeamUser: jest.fn(),
  getWebsite: jest.fn(),
  findLink: jest.fn(),
}));

jest.mock('@/app/api/send/route', () => ({
  POST: jest.fn(),
}));

import { getRedirectUrl as getShortLinkRedirectUrl } from '@/app/(collect)/q/[slug]/route';
import { getRedirectUrl as getSSORedirectUrl, hasTrustedReferrer } from '@/app/sso/utils';
import { canViewWebsiteData } from '@/permissions';
import { parseShareToken } from '../auth';
import { secret } from '../crypto';
import { flattenJSON, getStringValue } from '../data';
import { getRandomChars } from '../generate';
import { createToken } from '../jwt';
import { serverError } from '../response';

const OLD_ENV = process.env;

beforeEach(() => {
  process.env = { ...OLD_ENV };
});

afterAll(() => {
  process.env = OLD_ENV;
});

test('secret requires APP_SECRET outside tests', () => {
  process.env = { ...process.env, NODE_ENV: 'production' };
  delete process.env.APP_SECRET;

  expect(() => secret()).toThrow('APP_SECRET is required.');
});

test('serverError does not leak internal error details', async () => {
  const response = serverError({ stack: 'secret-stack', message: 'sensitive' });

  await expect(response.json()).resolves.toEqual({
    error: {
      message: 'Server error',
      code: 'server-error',
      status: 500,
    },
  });
});

test('flattenJSON enforces event property and value limits', () => {
  const payload = Object.fromEntries(
    Array.from({ length: 60 }, (_, index) => [`field-${index}`, 'x'.repeat(600)]),
  );

  const flattened = flattenJSON(payload);

  expect(flattened).toHaveLength(50);
  expect(
    getStringValue(flattened[0].value as string, flattened[0].dataType as number),
  ).toHaveLength(500);
});

test('parseShareToken rejects untyped tokens and accepts typed share tokens', () => {
  const invalidToken = createToken({ websiteId: 'website-1' }, secret());
  const validToken = createToken({ tokenType: 'share', websiteId: 'website-1' }, secret());

  expect(
    parseShareToken(
      new Request('http://localhost', { headers: { 'x-umami-share-token': invalidToken } }),
    ),
  ).toEqual(null);

  expect(
    parseShareToken(
      new Request('http://localhost', { headers: { 'x-umami-share-token': validToken } }),
    ),
  ).toEqual(expect.objectContaining({ tokenType: 'share', websiteId: 'website-1' }));
});

test('canViewWebsiteData blocks share-token-only access', async () => {
  await expect(
    canViewWebsiteData({ shareToken: { tokenType: 'share', websiteId: 'website-1' } }, 'website-1'),
  ).resolves.toEqual(false);
});

test('short-link redirect override stays on the original origin', () => {
  expect(getShortLinkRedirectUrl('https://example.com/docs', '/pricing')).toEqual(
    'https://example.com/pricing',
  );

  expect(getShortLinkRedirectUrl('https://example.com/docs', 'https://evil.test')).toEqual(
    'https://example.com/docs',
  );
});

test('SSO redirect helper only accepts same-site relative paths', () => {
  expect(getSSORedirectUrl('/dashboard')).toEqual('/dashboard');
  expect(getSSORedirectUrl('https://evil.test')).toEqual(null);
  expect(getSSORedirectUrl('//evil.test')).toEqual(null);
});

test('trusted referrer check requires same-origin referrer', () => {
  const originalWindow = global.window;
  const originalDocument = global.document;

  Object.defineProperty(global, 'window', {
    value: { location: { origin: 'https://app.example.com' } },
    configurable: true,
  });

  Object.defineProperty(global, 'document', {
    value: { referrer: 'https://app.example.com/login' },
    configurable: true,
  });

  expect(hasTrustedReferrer()).toEqual(true);

  Object.defineProperty(global, 'document', {
    value: { referrer: 'https://evil.test/login' },
    configurable: true,
  });

  expect(hasTrustedReferrer()).toEqual(false);

  Object.defineProperty(global, 'window', { value: originalWindow, configurable: true });
  Object.defineProperty(global, 'document', { value: originalDocument, configurable: true });
});

test('getRandomChars returns the requested number of allowed characters', () => {
  const token = getRandomChars(32);

  expect(token).toHaveLength(32);
  expect(token).toMatch(/^[0-9A-Za-z]+$/);
});

test('checkAuth logs redacted auth metadata only', async () => {
  const debugLog = jest.fn();

  jest.resetModules();
  jest.doMock('debug', () => () => debugLog);
  jest.doMock('@/lib/crypto', () => ({ secret: jest.fn(() => 'secret') }));
  jest.doMock('@/lib/jwt', () => ({
    createSecureToken: jest.fn(),
    parseSecureToken: jest.fn(() => ({ userId: 'user-1' })),
    parseToken: jest.fn(() => null),
  }));
  jest.doMock('@/lib/redis', () => ({
    __esModule: true,
    default: { enabled: false, client: {} },
  }));
  jest.doMock('@/queries/prisma/user', () => ({
    getUser: jest.fn(async () => ({ id: 'user-1', role: 'admin' })),
  }));

  const { checkAuth } = await import('@/lib/auth');

  await checkAuth(
    new Request('http://localhost', { headers: { authorization: 'Bearer raw-token' } }),
  );

  const context = debugLog.mock.calls.find(([value]) => typeof value === 'object')?.[0];

  expect(context).toEqual(
    expect.objectContaining({
      hasToken: true,
      hasPayload: true,
      hasAuthKey: false,
      userId: 'user-1',
    }),
  );
  expect(context.token).toBeUndefined();
  expect(context.shareToken).toBeUndefined();
});
