/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 共享层的 Markdown 工具：本地文件链接解析等纯函数。
 */
import { describe, expect, it } from 'vitest';

import {
  formatCode,
  logicRender,
  resolveLocalFileLinkPath,
  resolveLocalFileLinkReference,
  toLocalFileHref,
} from '../markdown/markdownUtils';

describe('markdownUtils', () => {
  it('formats JSON code with indentation', () => {
    expect(formatCode('{"a":1}')).toBe('{\n  "a": 1\n}');
  });

  it('falls back to the stripped code when JSON parsing fails', () => {
    expect(formatCode('not json\n')).toBe('not json');
  });

  it('resolves a unix absolute path as a local file link', () => {
    const reference = resolveLocalFileLinkReference('/Users/me/a.md');
    expect(reference?.filePath).toBe('/Users/me/a.md');
  });

  it('resolves a windows path and strips the leading slash', () => {
    expect(resolveLocalFileLinkPath('C:/Users/me/a.md')).toBe('C:/Users/me/a.md');
  });

  it('rejects an http url', () => {
    expect(resolveLocalFileLinkReference('https://example.com/a.md')).toBeNull();
  });

  it('resolves a hash location into line numbers', () => {
    const reference = resolveLocalFileLinkReference('/Users/me/a.md#L10-L20');
    expect(reference?.line).toBe(10);
    expect(reference?.endLine).toBe(20);
  });

  it('builds a file href for a unix path', () => {
    expect(toLocalFileHref('/Users/me/a.md')).toBe('file:///Users/me/a.md');
  });

  it('picks the true branch when the condition holds', () => {
    expect(logicRender(true, 'yes', 'no')).toBe('yes');
    expect(logicRender(false, 'yes', 'no')).toBe('no');
  });
});
