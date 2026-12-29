/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi, beforeEach, afterAll } from 'vitest';
import { SUPPORTED_DOCUMENT_EXTENSIONS } from '@/common/utils/fileAssociations';

const queryResult = vi.hoisted(() => ({ code: 1, stdout: '' }));
const addCalls: string[][] = [];

vi.mock('node:child_process', () => ({
  spawnSync: vi.fn((command: string, args: string[]) => {
    if (command === 'reg' && args[0] === 'query') {
      return { status: queryResult.code, stdout: queryResult.stdout };
    }
    addCalls.push(args);
    return { status: 0, stdout: '' };
  }),
}));

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => 'C:\\Program Files\\BadouWork\\BadouWork.exe'),
    isPackaged: true,
  },
}));

import { registerWindowsDocumentAssociations } from '@process/startup/fileOpen/windowsRegistry';

/**
 * 这段逻辑只在 Windows 上有意义，但 CI 也跑 macOS/Linux —— 把 `process.platform`
 * 临时改写成 `win32`，生产代码的分支保持原样（真实平台下依旧是非 Windows 直接返回）。
 */
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

const setPlatform = (value: string): void => {
  Object.defineProperty(process, 'platform', { value, configurable: true, writable: false });
};

describe('registerWindowsDocumentAssociations', () => {
  beforeEach(() => {
    addCalls.length = 0;
    queryResult.code = 1; // 默认：未注册
    queryResult.stdout = '';
    setPlatform('win32');
  });

  afterAll(() => {
    if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
  });

  it('does nothing outside Windows', () => {
    setPlatform('darwin');
    registerWindowsDocumentAssociations();
    expect(addCalls.length).toBe(0);
  });

  it('writes a default-value pointer for every supported extension', () => {
    registerWindowsDocumentAssociations();
    // (Default) 写入用 /ve —— /v Default 会创建一个名叫 "Default" 的具名值，不是默认值
    const extDefaults = addCalls.filter(
      (args) => args[0] === 'add' && args[2] === '/ve' && (args[1] ?? '').startsWith('HKCU\\Software\\Classes\\.')
    );
    expect(extDefaults).toHaveLength(SUPPORTED_DOCUMENT_EXTENSIONS.length);
  });

  it('points the extension at the BadouWork ProgID', () => {
    registerWindowsDocumentAssociations();
    const md = addCalls.find((args) => args[1] === 'HKCU\\Software\\Classes\\.md' && args[2] === '/ve');
    expect(md).toBeDefined();
    expect(md?.join(' ')).toContain('BadouWork.Document');
  });

  it('writes the open command with %1', () => {
    registerWindowsDocumentAssociations();
    const command = addCalls.find((args) => args[1]?.endsWith('shell\\open\\command'));
    expect(command).toBeDefined();
    expect(command?.join(' ')).toContain('%1');
    expect(command?.join(' ')).toContain('BadouWork.exe');
  });

  it('skips the write when the registration already matches', () => {
    // query 返回 status 0 且 (Default) 已指向我们的 ProgID → 无需再写
    queryResult.code = 0;
    queryResult.stdout = '    (Default)    REG_SZ    BadouWork.Document';
    registerWindowsDocumentAssociations();
    expect(addCalls.length).toBe(0);
  });

  it('still writes when a different app owns the extension', () => {
    queryResult.code = 0;
    queryResult.stdout = '    (Default)    REG_SZ    Typora.md.1';
    registerWindowsDocumentAssociations();
    expect(addCalls.length).toBeGreaterThan(0);
  });

  it('never throws when reg is unavailable', () => {
    expect(() => registerWindowsDocumentAssociations()).not.toThrow();
  });
});
