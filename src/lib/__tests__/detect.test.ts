import { getClientInfo } from '../detect';
import { getIpAddress } from '../ip';

const IP = '127.0.0.1';

const OLD_ENV = process.env;

beforeEach(() => {
  jest.resetModules();
  process.env = { ...OLD_ENV };
  delete process.env.CLIENT_IP_HEADER;
  delete process.env.TRUST_PROXY_HEADERS;
  delete process.env.ALLOW_CLIENT_IP;
});

afterAll(() => {
  process.env = OLD_ENV;
});

test('getIpAddress: Custom header', () => {
  process.env.CLIENT_IP_HEADER = 'x-custom-ip-header';

  expect(getIpAddress(new Headers({ 'x-custom-ip-header': IP }))).toEqual(IP);
});

test('getIpAddress: trusted proxy header', () => {
  process.env.TRUST_PROXY_HEADERS = 'true';

  expect(getIpAddress(new Headers({ 'cf-connecting-ip': IP }))).toEqual(IP);
});

test('getIpAddress: x-forwarded-for header', () => {
  process.env.TRUST_PROXY_HEADERS = 'true';

  expect(getIpAddress(new Headers({ 'x-forwarded-for': IP }))).toEqual(IP);
});

test('getIpAddress: No header', () => {
  expect(getIpAddress(new Headers())).toEqual(null);
});

test('getIpAddress: ignores proxy headers unless explicitly trusted', () => {
  expect(getIpAddress(new Headers({ 'x-forwarded-for': IP }))).toEqual(null);
});

test('getClientInfo: ignores client-supplied payload IP by default', async () => {
  const result = await getClientInfo(new Request('http://localhost'), {
    ip: '203.0.113.10',
    userAgent: 'Mozilla/5.0',
  });

  expect(result.ip).toEqual(null);
});

test('getClientInfo: accepts client-supplied payload IP when explicitly enabled', async () => {
  process.env.ALLOW_CLIENT_IP = 'true';

  const result = await getClientInfo(new Request('http://localhost'), {
    ip: '127.0.0.1',
    userAgent: 'Mozilla/5.0',
  });

  expect(result.ip).toEqual('127.0.0.1');
});
