import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { resolveAccountKey, resolveAccountScope, resolveDefaultUserDataRoot } from './accountScope';

describe('accountScope', () => {
  it('derives the directory key from the user id', () => {
    // 真实向量：桌面端账号 赵钱 的 userId
    expect(resolveAccountKey('8a748016a0c82c2601a0cd1ba8fe0098')).toBe('e1d0d58eca55d047');
  });

  it('never puts the raw user id in a path', () => {
    const scope = resolveAccountScope('8a748016a0c82c2601a0cd1ba8fe0098', '赵钱', '/tmp/userData');
    expect(scope.key).toBe('e1d0d58eca55d047');
    expect(scope.dataDir).toBe(path.join('/tmp/userData', 'accounts', 'e1d0d58eca55d047', 'data'));
    expect(scope.configDir).toBe(path.join('/tmp/userData', 'accounts', 'e1d0d58eca55d047', 'config'));
    expect(scope.dataDir).not.toContain('8a748016a0c82c2601a0cd1ba8fe0098');
  });

  it('prefers the explicit user data root', () => {
    expect(resolveDefaultUserDataRoot({ env: { AIONUI_USER_DATA_ROOT: '/custom/root' }, platform: 'darwin' })).toBe(
      '/custom/root'
    );
  });

  it('derives the platform default', () => {
    expect(
      resolveDefaultUserDataRoot({
        env: {},
        platform: 'darwin',
        homedir: '/home/me',
        isProduction: true,
      })
    ).toBe(path.join('/home/me', 'Library', 'Application Support', 'BadouWork'));
    expect(
      resolveDefaultUserDataRoot({
        env: {},
        platform: 'darwin',
        homedir: '/home/me',
        isProduction: false,
      })
    ).toBe(path.join('/home/me', 'Library', 'Application Support', 'BadouWork-Dev'));
    expect(resolveDefaultUserDataRoot({ env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, platform: 'win32' })).toBe(
      path.join('C:\\Users\\me\\AppData\\Roaming', 'BadouWork-Dev')
    );
  });
});
