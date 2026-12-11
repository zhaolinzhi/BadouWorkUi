/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, expect, it } from 'vitest';
import {
  detectFilePaths,
  isLikelyFilePath,
  resolveElidedPath,
  resolveKnownFilePath,
  resolveWorkspaceFilePath,
  toLocalFileHref,
} from '@/renderer/components/Markdown/filePathDetection';

describe('isLikelyFilePath', () => {
  it('accepts absolute POSIX paths', () => {
    expect(isLikelyFilePath('/Users/me/work/report.docx')).toBe(true);
    expect(isLikelyFilePath('/etc/hosts')).toBe(true);
  });

  it('accepts Windows drive paths', () => {
    expect(isLikelyFilePath('C:\\work\\report.docx')).toBe(true);
    expect(isLikelyFilePath('C:/work/report.docx')).toBe(true);
  });

  it('accepts ~-prefixed paths', () => {
    expect(isLikelyFilePath('~/.../badouwork-temp-1/report.docx')).toBe(true);
  });

  it('accepts relative paths that carry a file extension', () => {
    expect(isLikelyFilePath('src/index.ts')).toBe(true);
    expect(isLikelyFilePath('docs/readme.md')).toBe(true);
  });

  it('rejects URLs', () => {
    expect(isLikelyFilePath('https://example.com/a/b.js')).toBe(false);
    expect(isLikelyFilePath('http://example.com')).toBe(false);
    expect(isLikelyFilePath('mailto:someone@example.com')).toBe(false);
  });

  it('rejects prose with a slash but no file extension', () => {
    expect(isLikelyFilePath('输入/输出')).toBe(false);
    expect(isLikelyFilePath('2026/12/07')).toBe(false);
    expect(isLikelyFilePath('and/or')).toBe(false);
  });

  it('rejects bare words and directories without extensions', () => {
    expect(isLikelyFilePath('some/dir')).toBe(false);
    expect(isLikelyFilePath('')).toBe(false);
  });

  it('accepts a bare file name with an extension', () => {
    // A bare name can only be linked when it resolves through knownFiles, but
    // detection must still see it so that check can happen.
    expect(isLikelyFilePath('aioncore-notes.md')).toBe(true);
    expect(isLikelyFilePath('report.docx')).toBe(true);
  });
});

describe('detectFilePaths', () => {
  it('finds the path inside a fenced code block', () => {
    const text = '```\n/Users/me/work/report.docx\n```';

    expect(detectFilePaths(text).map((d) => d.path)).toEqual(['/Users/me/work/report.docx']);
  });

  it('finds the path inside a quoted shell command', () => {
    const text = 'open "/Users/me/work/report.docx"';

    expect(detectFilePaths(text).map((d) => d.path)).toEqual(['/Users/me/work/report.docx']);
  });

  it('finds several paths in one block of text', () => {
    const text = ['路径一：', '/Users/me/a.docx', '路径二：', '~/.../b.docx'].join('\n');

    expect(detectFilePaths(text).map((d) => d.path)).toEqual(['/Users/me/a.docx', '~/.../b.docx']);
  });

  it('reports the offsets of each path', () => {
    const text = 'see /Users/me/a.docx now';

    const [detected] = detectFilePaths(text);
    expect(detected.path).toBe('/Users/me/a.docx');
    expect(text.slice(detected.start, detected.end)).toBe('/Users/me/a.docx');
  });

  it('drops trailing punctuation from a path', () => {
    const text = '文件是 /Users/me/a.docx。';

    expect(detectFilePaths(text).map((d) => d.path)).toEqual(['/Users/me/a.docx']);
  });

  it('ignores URLs and prose', () => {
    const text = '见 https://example.com/a/b.js 和 输入/输出';

    expect(detectFilePaths(text)).toEqual([]);
  });
});

describe('toLocalFileHref', () => {
  it('builds a file:// href for a POSIX path', () => {
    expect(toLocalFileHref('/Users/me/a b.docx')).toBe('file:///Users/me/a%20b.docx');
  });

  it('builds a file:// href for a Windows path', () => {
    expect(toLocalFileHref('C:\\work\\a.docx')).toBe('file:///C:/work/a.docx');
  });
});

describe('resolveElidedPath', () => {
  const workspace =
    '/Users/me/.aionui-accounts/acct-dev/conversations/users/system_default_user/2026/11/11/claude-temp-1d1240e5';

  it('re-anchors the assistant shorthand onto the workspace', () => {
    expect(resolveElidedPath('~/.../claude-temp-1d1240e5/accounts.txt', workspace)).toBe(`${workspace}/accounts.txt`);
  });

  it('re-anchors the shorthand without the leading tilde', () => {
    // This is the form the assistant actually writes: `.../dir/file.txt`.
    expect(resolveElidedPath('.../claude-temp-1d1240e5/accounts.txt', workspace)).toBe(`${workspace}/accounts.txt`);
  });

  it('returns null for a shorthand that names only the file', () => {
    // `~/.../accounts.txt` elides the directory too, so there is nothing left
    // to anchor it to the workspace — it stays plain text.
    expect(resolveElidedPath('~/.../accounts.txt', workspace)).toBeNull();
  });

  it('keeps the deeper directories below the matched segment', () => {
    expect(resolveElidedPath('~/.../claude-temp-1d1240e5/sub/dir/a.txt', workspace)).toBe(`${workspace}/sub/dir/a.txt`);
  });

  it('returns null when the tail does not line up with the workspace', () => {
    expect(resolveElidedPath('~/.../some-other-dir/accounts.txt', workspace)).toBeNull();
  });

  it('returns null without a workspace', () => {
    expect(resolveElidedPath('~/.../claude-temp-1d1240e5/accounts.txt', undefined)).toBeNull();
  });
});

describe('resolveWorkspaceFilePath', () => {
  const workspace = '/tmp/ws/claude-temp-1d1240e5';

  it('keeps an absolute path as-is', () => {
    expect(resolveWorkspaceFilePath('/Users/me/a.docx', workspace)).toBe('/Users/me/a.docx');
  });

  it('resolves the tilde shorthand against the workspace', () => {
    expect(resolveWorkspaceFilePath('~/.../claude-temp-1d1240e5/a.txt', workspace)).toBe(`${workspace}/a.txt`);
  });

  it('resolves a bare file name to the workspace root', () => {
    // A script-generated file is reported by name only ("位于当前工作目录").
    expect(resolveWorkspaceFilePath('9项证书-自学备考笔记.docx', workspace)).toBe(
      `${workspace}/9项证书-自学备考笔记.docx`
    );
  });

  it('leaves a relative path with directories unresolved', () => {
    expect(resolveWorkspaceFilePath('src/index.ts', workspace)).toBeNull();
  });

  it('returns null for a bare name without a workspace', () => {
    expect(resolveWorkspaceFilePath('a.docx', undefined)).toBeNull();
  });
});

describe('resolveKnownFilePath', () => {
  // The map comes from MessageList, which stores keys lower-cased.
  const known = new Map([
    ['aioncore-notes.md', '/ws/claude-temp-1d1240e5/aioncore-notes.md'],
    ['accounts.txt', '/ws/claude-temp-1d1240e5/accounts.txt'],
  ]);

  it('resolves a bare file name that matches a written file', () => {
    expect(resolveKnownFilePath('aioncore-notes.md', known)).toBe('/ws/claude-temp-1d1240e5/aioncore-notes.md');
  });

  it('matches case-insensitively on the lookup side', () => {
    expect(resolveKnownFilePath('ACCOUNTS.txt', known)).toBe('/ws/claude-temp-1d1240e5/accounts.txt');
  });

  it('returns null for a name no file matches', () => {
    expect(resolveKnownFilePath('ghost.md', known)).toBeNull();
  });

  it('returns null without a known-files map', () => {
    expect(resolveKnownFilePath('aioncore-notes.md', undefined)).toBeNull();
  });

  it('leaves absolute paths to the workspace resolver', () => {
    expect(resolveKnownFilePath('/Users/me/a.docx', known)).toBeNull();
  });
});
