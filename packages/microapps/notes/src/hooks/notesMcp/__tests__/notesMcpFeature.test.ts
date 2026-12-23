/**
 * 笔记 MCP 的灰度开关 —— 三态判定（显式开 / 显式关 / 默认关）。
 *
 * 开关默认关闭：MCP 服务还没就绪，帮写必须与改动前完全一致。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isNotesMcpEnabled, NOTES_MCP_STORAGE_KEY } from '../notesMcpFeature';

/** 造一个可控的 localStorage —— 隐私模式下访问它会抛错。 */
const installStorage = (impl: { getItem: (key: string) => string | null } | null): void => {
  vi.stubGlobal('localStorage', impl);
};

describe('笔记 MCP 灰度开关', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.stubEnv('VITE_NOTES_MCP', '');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('默认关闭 —— 什么都不设时不开', () => {
    installStorage({ getItem: () => null });

    expect(isNotesMcpEnabled()).toBe(false);
  });

  it('localStorage 显式设为 on 时开启', () => {
    installStorage({
      getItem: (key) => (key === NOTES_MCP_STORAGE_KEY ? 'on' : null),
    });

    expect(isNotesMcpEnabled()).toBe(true);
  });

  it('localStorage 显式设为 off 时关闭 —— 盖过环境变量', () => {
    installStorage({
      getItem: (key) => (key === NOTES_MCP_STORAGE_KEY ? 'off' : null),
    });
    vi.stubEnv('VITE_NOTES_MCP', 'on');

    expect(isNotesMcpEnabled()).toBe(false);
  });

  it('localStorage 没设时看环境变量', () => {
    installStorage({ getItem: () => null });
    vi.stubEnv('VITE_NOTES_MCP', 'on');

    expect(isNotesMcpEnabled()).toBe(true);
  });

  it('环境变量的 true / 1 也算开', () => {
    installStorage({ getItem: () => null });

    vi.stubEnv('VITE_NOTES_MCP', 'true');
    expect(isNotesMcpEnabled()).toBe(true);

    vi.stubEnv('VITE_NOTES_MCP', '1');
    expect(isNotesMcpEnabled()).toBe(true);
  });

  it('localStorage 不可用（隐私模式）时不抛错 —— 按默认关闭处理', () => {
    installStorage({
      getItem: () => {
        throw new Error('SecurityError: access denied');
      },
    });

    expect(isNotesMcpEnabled()).toBe(false);
  });

  it('localStorage 抛错时 —— 仍走环境变量判定（按没设处理，不是短路成关）', () => {
    installStorage({
      getItem: () => {
        throw new Error('SecurityError: access denied');
      },
    });
    vi.stubEnv('VITE_NOTES_MCP', 'on');

    expect(isNotesMcpEnabled()).toBe(true);
  });

  it('localStorage 的大小写不敏感 —— ON 算开', () => {
    installStorage({
      getItem: (key) => (key === NOTES_MCP_STORAGE_KEY ? 'ON' : null),
    });

    expect(isNotesMcpEnabled()).toBe(true);
  });

  it('localStorage 的大小写不敏感 —— OFF 算关（盖过环境变量）', () => {
    installStorage({
      getItem: (key) => (key === NOTES_MCP_STORAGE_KEY ? 'OFF' : null),
    });
    vi.stubEnv('VITE_NOTES_MCP', 'on');

    expect(isNotesMcpEnabled()).toBe(false);
  });

  it('环境变量的大小写不敏感 —— TRUE / On 也算开', () => {
    installStorage({ getItem: () => null });

    vi.stubEnv('VITE_NOTES_MCP', 'TRUE');
    expect(isNotesMcpEnabled()).toBe(true);

    vi.stubEnv('VITE_NOTES_MCP', 'On');
    expect(isNotesMcpEnabled()).toBe(true);
  });
});
