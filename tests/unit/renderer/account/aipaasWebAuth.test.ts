import { describe, expect, it, vi, afterEach } from 'vitest';
import { encryptCredentials, loginWithAipaaS, fetchAipaaSUser } from '@/renderer/services/account/aipaasWebAuth';

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  vi.restoreAllMocks();
});

describe('encryptCredentials', () => {
  it('matches the AIPaaS front reference vector', () => {
    // AIPaaS 前端用 CryptoJS AES-128-CBC，key = iv = "izMNRXR9Cx96fTiE"。
    // 凭据整体加密后放在 logon 的 data 查询参数里。
    const cipher = encryptCredentials({ email: 'zhao@example.com', password: 's3cret' });
    expect(cipher).toBe('okadLc3+FRKmrhYGwxiahGtRRgbSbF4l8mYEoYNXDa6IpYXynH1C0Yrf48nILz6dRqD3mRXTSdcyv3q5TQ5pRA==');
  });
});

describe('loginWithAipaaS', () => {
  it('returns the token from the message field on success', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ result: true, message: 'jwt-token' }))) as never;
    const result = await loginWithAipaaS('zhao@example.com', 's3cret');
    expect(result).toEqual({ success: true, token: 'jwt-token' });
  });

  it('maps a failed login to invalidCredentials', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ result: false, tip: 1, message: '用户名或密码错误' }))
    ) as never;
    const result = await loginWithAipaaS('zhao@example.com', 'wrong');
    expect(result).toEqual({ success: false, reason: 'invalidCredentials' });
  });

  it('maps a network failure to networkError', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as never;
    const result = await loginWithAipaaS('zhao@example.com', 's3cret');
    expect(result).toEqual({ success: false, reason: 'networkError' });
  });
});

describe('fetchAipaaSUser', () => {
  it('returns the id and the name', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ id: 'u-1', name: '赵钱' }))) as never;
    await expect(fetchAipaaSUser('jwt-token')).resolves.toEqual({ id: 'u-1', username: '赵钱' });
  });
});
