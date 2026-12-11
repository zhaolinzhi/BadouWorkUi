/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `copyTextToClipboard` 的行为测试。
 *
 * 关键约束:
 *   - 安全上下文 + `navigator.clipboard` 在场 → 走异步 Clipboard API;
 *   - 非安全上下文(WebUI 用 IP+HTTP 访问时 `navigator.clipboard` 是 undefined)
 *     → 回退到 `document.execCommand('copy')`,不能直接抛错。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyTextToClipboard } from '../clipboard';

describe('copyTextToClipboard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'execCommand');
    Reflect.deleteProperty(window, 'isSecureContext');
    Reflect.deleteProperty(window.navigator, 'clipboard');
  });

  it('安全上下文 + navigator.clipboard 在场时走 writeText', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });
    const execCommandMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, 'execCommand', { configurable: true, writable: true, value: execCommandMock });

    await copyTextToClipboard('要复制的内容');

    expect(writeText).toHaveBeenCalledWith('要复制的内容');
    expect(execCommandMock).not.toHaveBeenCalled();
  });

  it('非安全上下文回退到 execCommand copy', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    // jsdom 本来就没有 navigator.clipboard —— 正是非安全上下文下的真实形状。
    const execCommandMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, 'execCommand', { configurable: true, writable: true, value: execCommandMock });

    await copyTextToClipboard('要复制的内容');

    expect(execCommandMock).toHaveBeenCalledWith('copy');
    // 临时 textarea 用完必须摘掉 —— 不给页面留垃圾。
    expect(document.body.querySelector('textarea')).toBeNull();
  });

  it('execCommand 返回 false 时回退也报失败', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue(false),
    });

    await expect(copyTextToClipboard('要复制的内容')).rejects.toThrow('execCommand copy returned false');
  });
});
