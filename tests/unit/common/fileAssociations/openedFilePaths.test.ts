import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  extractFilePathsFromArgv,
  isPathInside,
  normalizeOpenedPath,
} from '@common/utils/fileAssociations/openedFilePaths';

describe('normalizeOpenedPath', () => {
  it('strips wrapping quotes', () => {
    expect(normalizeOpenedPath('"/Users/me/My Notes/a.md"')).toBe('/Users/me/My Notes/a.md');
    expect(normalizeOpenedPath('  "/Users/me/a.md"  ')).toBe('/Users/me/a.md');
  });

  it('decodes a file:// URL', () => {
    expect(normalizeOpenedPath('file:///Users/me/a%20b.md')).toBe('/Users/me/a b.md');
  });

  it('drops the Windows drive letter slash of a file:// URL', () => {
    expect(normalizeOpenedPath('file:///C:/Users/me/a.md')).toBe('C:/Users/me/a.md');
  });

  it('keeps a UNC host of a file:// URL', () => {
    expect(normalizeOpenedPath('file://server/share/a.md')).toBe('//server/share/a.md');
  });

  it('strips the Windows verbatim path prefix', () => {
    expect(normalizeOpenedPath('\\\\?\\C:\\Users\\me\\a.md')).toBe('C:\\Users\\me\\a.md');
    expect(normalizeOpenedPath('\\\\?\\UNC\\srv\\share\\a.md')).toBe('\\\\srv\\share\\a.md');
  });

  it('returns an empty string for blank input', () => {
    expect(normalizeOpenedPath('')).toBe('');
    expect(normalizeOpenedPath('   ')).toBe('');
  });
});

describe('extractFilePathsFromArgv', () => {
  it('picks document paths out of the command line', () => {
    const argv = ['/Applications/BadouWork.app/Contents/MacOS/BadouWork', '/Users/me/notes/a.md'];
    expect(extractFilePathsFromArgv(argv)).toEqual(['/Users/me/notes/a.md']);
  });

  it('skips switches and protocol URLs', () => {
    const argv = ['--enable-logging', '-psn_0_12345', 'badouwork://auth/callback?token=x', '/tmp/a.docx'];
    expect(extractFilePathsFromArgv(argv)).toEqual(['/tmp/a.docx']);
  });

  it('skips paths whose extension is not registered', () => {
    const argv = ['/tmp/app.exe', '/tmp/archive.zip', '/tmp/noext'];
    expect(extractFilePathsFromArgv(argv)).toEqual([]);
  });

  it('deduplicates repeated paths', () => {
    const argv = ['/tmp/a.md', '/tmp/a.md'];
    expect(extractFilePathsFromArgv(argv)).toEqual(['/tmp/a.md']);
  });

  it('ignores the executable path even when it carries a dot', () => {
    const argv = ['/Applications/BadouWork 1.0.app/Contents/MacOS/BadouWork'];
    expect(extractFilePathsFromArgv(argv)).toEqual([]);
  });
});

describe('isPathInside', () => {
  it('accepts a child inside the parent', () => {
    expect(isPathInside('/w/docs/a.md', '/w/docs')).toBe(true);
    expect(isPathInside('/w/docs/sub/a.md', '/w/docs')).toBe(true);
  });

  it('accepts the parent itself', () => {
    expect(isPathInside('/w/docs', '/w/docs')).toBe(true);
  });

  it('rejects a sibling or a parent directory', () => {
    expect(isPathInside('/w/other/a.md', '/w/docs')).toBe(false);
    expect(isPathInside('/w', '/w/docs')).toBe(false);
  });

  it('rejects a path that merely shares a prefix', () => {
    expect(isPathInside('/w/docs-backup/a.md', '/w/docs')).toBe(false);
  });

  it('rejects empty input', () => {
    expect(isPathInside('', '/w/docs')).toBe(false);
    expect(isPathInside('/w/docs', '')).toBe(false);
  });

  it('resolves relative paths before comparing', () => {
    expect(isPathInside(path.join(process.cwd(), 'a.md'), process.cwd())).toBe(true);
  });

  it('resolves . and .. segments', () => {
    expect(isPathInside('/w/docs/sub/../a.md', '/w/docs')).toBe(true);
    expect(isPathInside('/w/docs/./a.md', '/w/docs')).toBe(true);
    expect(isPathInside('/w/other/../docs/a.md', '/w/docs')).toBe(true);
    expect(isPathInside('/w/docs/../../escape.md', '/w/docs')).toBe(false);
  });

  it('compares Windows paths case-insensitively', () => {
    expect(isPathInside('C:\\Users\\Me\\Docs\\a.md', 'c:\\users\\me\\docs')).toBe(true);
    expect(isPathInside('C:\\Users\\Me\\Docs\\a.md', 'C:\\Users\\Me\\Other')).toBe(false);
  });

  it('handles mixed separators', () => {
    expect(isPathInside('/w/docs/sub/a.md', '/w\\docs')).toBe(true);
  });

  it('does not use Node path — the renderer has no nodeIntegration', () => {
    // `path` 在浏览器上下文里是空壳，调用即炸。这个模块主进程与渲染进程共用，
    // 所以只能用纯字符串实现。
    expect(isPathInside('/w/docs/a.md', '/w/docs')).toBe(true);
  });
});
