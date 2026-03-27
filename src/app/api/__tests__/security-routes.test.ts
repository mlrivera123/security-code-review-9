jest.mock('@/lib/request', () => ({
  parseRequest: jest.fn(),
}));

jest.mock('@/lib/auth', () => ({
  checkAuth: jest.fn(),
  getAuthTokenPayload: jest.fn(),
  saveAuth: jest.fn(),
}));

jest.mock('@/lib/ip', () => ({
  getIpAddress: jest.fn(),
}));

jest.mock('@/lib/jwt', () => ({
  createSecureToken: jest.fn(),
  createToken: jest.fn(),
}));

jest.mock('@/lib/crypto', () => ({
  secret: jest.fn(() => 'secret'),
  uuid: jest.fn(() => 'generated-id'),
}));

jest.mock('@/lib/password', () => ({
  checkPassword: jest.fn(),
  hashPassword: jest.fn((value: string) => `hashed:${value}`),
}));

jest.mock('@/lib/rate-limit', () => ({
  getRateLimit: jest.fn(),
  incrementRateLimit: jest.fn(),
  resetRateLimit: jest.fn(),
}));

jest.mock('@/permissions', () => ({
  canViewUser: jest.fn(),
  canUpdateUser: jest.fn(),
  canUpdateReport: jest.fn(),
  canDeleteReport: jest.fn(),
  canUpdateWebsite: jest.fn(),
  canTransferWebsiteToUser: jest.fn(),
  canViewWebsite: jest.fn(),
  canDeleteWebsite: jest.fn(),
  canCreateTeamWebsite: jest.fn(),
  canCreateWebsite: jest.fn(),
}));

jest.mock('@/queries/prisma', () => ({
  getUser: jest.fn(),
  getUserByUsername: jest.fn(),
  updateUser: jest.fn(),
  getReport: jest.fn(),
  updateReport: jest.fn(),
  deleteReport: jest.fn(),
  updateWebsite: jest.fn(),
  getWebsiteSegment: jest.fn(),
  createLink: jest.fn(),
  resetWebsite: jest.fn(),
  getSharedWebsite: jest.fn(),
  getAllUserTeams: jest.fn(),
}));

jest.mock('@/lib/redis', () => ({
  __esModule: true,
  default: {
    enabled: false,
    client: {
      del: jest.fn(),
    },
  },
}));

import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { GET as getConfig } from '@/app/api/config/route';
import { POST as createLink } from '@/app/api/links/route';
import { DELETE as deleteReport, POST as updateReport } from '@/app/api/reports/[reportId]/route';
import { GET as getTelemetry } from '@/app/api/scripts/telemetry/route';
import { GET as getShare } from '@/app/api/share/[shareId]/route';
import { GET as getUser, POST as updateUser } from '@/app/api/users/[userId]/route';
import { POST as resetWebsite } from '@/app/api/websites/[websiteId]/reset/route';
import { GET as getSegment } from '@/app/api/websites/[websiteId]/segments/[segmentId]/route';
import { POST as transferWebsite } from '@/app/api/websites/[websiteId]/transfer/route';
import { checkAuth, getAuthTokenPayload } from '@/lib/auth';
import { getIpAddress } from '@/lib/ip';
import { createSecureToken, createToken } from '@/lib/jwt';
import { checkPassword } from '@/lib/password';
import { getRateLimit, resetRateLimit } from '@/lib/rate-limit';
import redis from '@/lib/redis';
import { parseRequest } from '@/lib/request';
import {
  canCreateTeamWebsite,
  canCreateWebsite,
  canDeleteReport,
  canTransferWebsiteToUser,
  canUpdateReport,
  canUpdateUser,
  canUpdateWebsite,
  canViewUser,
  canViewWebsite,
} from '@/permissions';
import {
  createLink as createLinkRecord,
  deleteReport as deleteReportRecord,
  getAllUserTeams,
  getReport,
  getSharedWebsite,
  getUserByUsername,
  getUser as getUserRecord,
  getWebsiteSegment,
  resetWebsite as resetWebsiteRecord,
  updateReport as updateReportRecord,
  updateUser as updateUserRecord,
  updateWebsite,
} from '@/queries/prisma';

const parseRequestMock = parseRequest as jest.Mock;
const checkAuthMock = checkAuth as jest.Mock;
const getAuthTokenPayloadMock = getAuthTokenPayload as jest.Mock;
const createSecureTokenMock = createSecureToken as jest.Mock;
const createTokenMock = createToken as jest.Mock;
const checkPasswordMock = checkPassword as jest.Mock;
const getIpAddressMock = getIpAddress as jest.Mock;
const getRateLimitMock = getRateLimit as jest.Mock;
const resetRateLimitMock = resetRateLimit as jest.Mock;
const canViewUserMock = canViewUser as jest.Mock;
const canUpdateUserMock = canUpdateUser as jest.Mock;
const canUpdateReportMock = canUpdateReport as jest.Mock;
const canDeleteReportMock = canDeleteReport as jest.Mock;
const canUpdateWebsiteMock = canUpdateWebsite as jest.Mock;
const canTransferWebsiteToUserMock = canTransferWebsiteToUser as jest.Mock;
const canViewWebsiteMock = canViewWebsite as jest.Mock;
const canCreateTeamWebsiteMock = canCreateTeamWebsite as jest.Mock;
const canCreateWebsiteMock = canCreateWebsite as jest.Mock;
const getUserRecordMock = getUserRecord as jest.Mock;
const getUserByUsernameMock = getUserByUsername as jest.Mock;
const updateUserRecordMock = updateUserRecord as jest.Mock;
const getReportMock = getReport as jest.Mock;
const updateReportRecordMock = updateReportRecord as jest.Mock;
const deleteReportRecordMock = deleteReportRecord as jest.Mock;
const updateWebsiteMock = updateWebsite as jest.Mock;
const getWebsiteSegmentMock = getWebsiteSegment as jest.Mock;
const createLinkRecordMock = createLinkRecord as jest.Mock;
const resetWebsiteRecordMock = resetWebsiteRecord as jest.Mock;
const getSharedWebsiteMock = getSharedWebsite as jest.Mock;
const getAllUserTeamsMock = getAllUserTeams as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...process.env };
  (redis as any).enabled = false;
});

test('logout invalidates the stored auth key', async () => {
  (redis as any).enabled = true;
  getAuthTokenPayloadMock.mockReturnValue({ authKey: 'auth:session-1' });

  await logout(new Request('http://localhost', { method: 'POST' }));

  expect((redis as any).client.del).toHaveBeenCalledWith('auth:session-1');
});

test('login throttles blocked attempts', async () => {
  parseRequestMock.mockResolvedValue({
    body: { username: 'alice', password: 'secret' },
    error: null,
  });
  getRateLimitMock.mockResolvedValue({ blocked: true });

  const response = await login(new Request('http://localhost', { method: 'POST' }));

  expect(response.status).toBe(429);
  expect(getUserByUsernameMock).not.toHaveBeenCalled();
});

test('login issues expiring non-redis tokens and resets rate limits on success', async () => {
  parseRequestMock.mockResolvedValue({
    body: { username: 'alice', password: 'secret' },
    error: null,
  });
  getRateLimitMock.mockResolvedValue({ blocked: false });
  getUserByUsernameMock.mockResolvedValue({
    id: 'user-1',
    username: 'alice',
    password: 'hashed',
    role: 'admin',
    createdAt: new Date('2024-01-01T00:00:00Z'),
  });
  checkPasswordMock.mockReturnValue(true);
  createSecureTokenMock.mockReturnValue('secure-token');
  getAllUserTeamsMock.mockResolvedValue([]);
  getIpAddressMock.mockReturnValue('127.0.0.1');

  const response = await login(new Request('http://localhost', { method: 'POST' }));
  const body = await response.json();

  expect(createSecureTokenMock).toHaveBeenCalledWith(
    { userId: 'user-1', role: 'admin' },
    'secret',
    { expiresIn: 86400 },
  );
  expect(resetRateLimitMock).toHaveBeenCalled();
  expect(body.token).toBe('secure-token');
});

test('user GET authorizes against the requested user id', async () => {
  parseRequestMock.mockResolvedValue({ auth: { user: { id: 'self' } }, error: null });
  getUserRecordMock.mockResolvedValue({ id: 'target-user' });
  canViewUserMock.mockResolvedValue(true);

  await getUser(new Request('http://localhost'), {
    params: Promise.resolve({ userId: 'target-user' }),
  });

  expect(canViewUserMock).toHaveBeenCalledWith(expect.any(Object), 'target-user');
});

test('user profile updates reject password changes outside the dedicated password endpoint', async () => {
  parseRequestMock.mockResolvedValue({
    auth: { user: { id: 'user-1', isAdmin: false } },
    body: { password: 'new-password' },
    error: null,
  });
  canUpdateUserMock.mockResolvedValue(true);
  getUserRecordMock.mockResolvedValue({ id: 'user-1', username: 'alice' });

  const response = await updateUser(new Request('http://localhost', { method: 'POST' }), {
    params: Promise.resolve({ userId: 'user-1' }),
  });

  expect(response.status).toBe(400);
  expect(updateUserRecordMock).not.toHaveBeenCalled();
});

test('report updates require report-level permission checks', async () => {
  parseRequestMock.mockResolvedValue({
    auth: { user: { id: 'user-1' } },
    body: { websiteId: 'website-1', type: 'goal', name: 'Report', description: '', parameters: {} },
    error: null,
  });
  getReportMock.mockResolvedValue({ id: 'report-1', websiteId: 'website-1', userId: 'owner-1' });
  canUpdateReportMock.mockResolvedValue(false);

  const response = await updateReport(new Request('http://localhost', { method: 'POST' }), {
    params: Promise.resolve({ reportId: 'report-1' }),
  });

  expect(response.status).toBe(401);
  expect(updateReportRecordMock).not.toHaveBeenCalled();
});

test('report deletion requires delete permission rather than view access', async () => {
  parseRequestMock.mockResolvedValue({ auth: { user: { id: 'user-1' } }, error: null });
  getReportMock.mockResolvedValue({ id: 'report-1', websiteId: 'website-1', userId: 'owner-1' });
  canDeleteReportMock.mockResolvedValue(false);

  const response = await deleteReport(new Request('http://localhost', { method: 'DELETE' }), {
    params: Promise.resolve({ reportId: 'report-1' }),
  });

  expect(response.status).toBe(401);
  expect(deleteReportRecordMock).not.toHaveBeenCalled();
});

test('website transfer to a user requires explicit transfer permission', async () => {
  parseRequestMock.mockResolvedValue({
    auth: { user: { id: 'user-1' } },
    body: { userId: 'target-user' },
    error: null,
  });
  canTransferWebsiteToUserMock.mockResolvedValue(false);

  const response = await transferWebsite(new Request('http://localhost', { method: 'POST' }), {
    params: Promise.resolve({ websiteId: 'website-1' }),
  });

  expect(response.status).toBe(401);
  expect(updateWebsiteMock).not.toHaveBeenCalled();
});

test('segment lookups are scoped by website id', async () => {
  parseRequestMock.mockResolvedValue({ auth: { user: { id: 'user-1' } }, error: null });
  canViewWebsiteMock.mockResolvedValue(true);
  getWebsiteSegmentMock.mockResolvedValue(null);

  const response = await getSegment(new Request('http://localhost'), {
    params: Promise.resolve({ websiteId: 'website-1', segmentId: 'segment-1' }),
  });

  expect(getWebsiteSegmentMock).toHaveBeenCalledWith('website-1', 'segment-1');
  expect(response.status).toBe(404);
});

test('link creation still requires website creation permission without a team id', async () => {
  parseRequestMock.mockResolvedValue({
    auth: { user: { id: 'user-1' } },
    body: { name: 'Link', url: 'https://example.com', slug: 'abcdefgh' },
    error: null,
  });
  canCreateWebsiteMock.mockResolvedValue(false);
  canCreateTeamWebsiteMock.mockResolvedValue(false);

  const response = await createLink(new Request('http://localhost', { method: 'POST' }));

  expect(response.status).toBe(401);
  expect(createLinkRecordMock).not.toHaveBeenCalled();
});

test('website reset rejects notify URLs outside the allowlist', async () => {
  process.env.RESET_NOTIFY_HOSTS = 'hooks.example.com';
  parseRequestMock.mockResolvedValue({
    auth: { user: { id: 'user-1' } },
    body: { notifyUrl: 'https://evil.test/hook' },
    error: null,
  });
  canUpdateWebsiteMock.mockResolvedValue(true);

  const response = await resetWebsite(new Request('http://localhost', { method: 'POST' }), {
    params: Promise.resolve({ websiteId: 'website-1' }),
  });

  expect(response.status).toBe(400);
  expect(resetWebsiteRecordMock).not.toHaveBeenCalled();
});

test('share tokens are minted with the explicit share token type', async () => {
  getSharedWebsiteMock.mockResolvedValue({ id: 'website-1' });
  createTokenMock.mockReturnValue('share-token');

  const response = await getShare(new Request('http://localhost'), {
    params: Promise.resolve({ shareId: 'public-share' }),
  });
  const body = await response.json();

  expect(createTokenMock).toHaveBeenCalledWith(
    { tokenType: 'share', websiteId: 'website-1' },
    'secret',
  );
  expect(body.tokenType).toBe('share');
});

test('config endpoint hides sensitive deployment URLs from unauthenticated callers', async () => {
  delete process.env.CLOUD_MODE;
  delete process.env.PRIVATE_MODE;
  delete process.env.DISABLE_TELEMETRY;
  delete process.env.ENABLE_TELEMETRY;
  process.env.FAVICON_URL = 'https://icons.example.com/{{domain}}.ico';
  process.env.LINKS_URL = 'https://links.example.com';
  process.env.PIXELS_URL = 'https://pixels.example.com';
  process.env.TRACKER_SCRIPT_NAME = 'tracker.js';
  parseRequestMock.mockResolvedValue({ error: null });
  checkAuthMock.mockResolvedValue(null);

  const response = await getConfig(new Request('http://localhost'));
  const body = await response.json();

  expect(body).toEqual(
    expect.objectContaining({
      cloudMode: false,
      privateMode: false,
      telemetryDisabled: true,
    }),
  );
  expect(body.faviconUrl).toBeUndefined();
  expect(body.linksUrl).toBeUndefined();
  expect(body.pixelsUrl).toBeUndefined();
  expect(body.trackerScriptName).toBeUndefined();
});

test('telemetry script is disabled unless explicitly opted in', async () => {
  process.env = { ...process.env, NODE_ENV: 'production' };
  delete process.env.CLOUD_MODE;
  delete process.env.ENABLE_TELEMETRY;
  delete process.env.DISABLE_TELEMETRY;
  delete process.env.PRIVATE_MODE;

  const response = await getTelemetry();

  await expect(response.text()).resolves.toContain('telemetry disabled');
});
