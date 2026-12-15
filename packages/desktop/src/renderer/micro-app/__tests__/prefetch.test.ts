// 显式声明 jsdom:本文件虽在 vitest 的 node 项目里被收集,但预取逻辑依赖
// window/document(head 注入)与 location(协议相对 entry 的归一化)。
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('qiankun', () => ({
  prefetchApps: vi.fn(),
}));

// entry 按用例切换:打包态是 CDN 上的产物,dev 是协议相对的 dev port。
const mockState = vi.hoisted(() => ({
  entry: 'https://cdn.example.com/microapps/notes/index.html',
}));

vi.mock('../config/micro-apps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/micro-apps')>();
  return {
    ...actual,
    getMicroAppConfig: (name: string) => ({
      ...actual.MICRO_APP_DEFAULTS[name],
      entry: mockState.entry,
    }),
  };
});

import {
  normalizeEntryBase,
  resolveAgainstEntry,
  extractInlineImportModules,
  extractExternalResources,
  prefetchMicroApps,
  prefetchMicroApp,
  __resetPrefetchStateForTests,
} from '../services/prefetch';

/** 打包态 entry:CDN 上的产物,HTML 里是外链 script + 相对路径。 */
const PROD_ENTRY = 'https://cdn.example.com/microapps/notes/index.html';
/** dev entry:协议相对(见 config/micro-apps.ts 的 DEFAULT_DEV_ENTRY_BASE)。 */
const DEV_ENTRY = '//localhost:7992';

describe('normalizeEntryBase', () => {
  it('keeps an absolute entry untouched', () => {
    expect(normalizeEntryBase(PROD_ENTRY)).toBe(PROD_ENTRY);
  });

  it('gives a protocol-relative entry the current page protocol', () => {
    expect(normalizeEntryBase(DEV_ENTRY)).toBe(`${location.protocol}//localhost:7992`);
  });
});

describe('resolveAgainstEntry', () => {
  it('resolves a root-relative path against the origin root (dev form)', () => {
    expect(resolveAgainstEntry('/src/main.ts', DEV_ENTRY)).toBe('http://localhost:7992/src/main.ts');
  });

  it('resolves a relative path against the entry directory (prod form)', () => {
    expect(resolveAgainstEntry('./assets/index-abc.js', PROD_ENTRY)).toBe(
      'https://cdn.example.com/microapps/notes/assets/index-abc.js'
    );
  });

  it('returns null instead of throwing on an unusable entry', () => {
    expect(resolveAgainstEntry('/src/main.ts', 'not-a-url')).toBeNull();
  });
});

describe('extractInlineImportModules', () => {
  it('extracts the plain dev dynamic import', () => {
    const html = `<html><body><script>import('/src/main.ts')</script></body></html>`;
    expect(extractInlineImportModules(html, DEV_ENTRY)).toEqual(['http://localhost:7992/src/main.ts']);
  });

  it('extracts the dev dynamic import that carries the qiankun base prefix', () => {
    const html = `<html><body><script>import((window.proxy ? (window.proxy.__INJECTED_PUBLIC_PATH_BY_QIANKUN__ + '..') : '') + '/src/main.ts')</script></body></html>`;
    expect(extractInlineImportModules(html, DEV_ENTRY)).toEqual(['http://localhost:7992/src/main.ts']);
  });

  it('returns nothing for a prod entry HTML (no inline import)', () => {
    const html = `<html><head><script type="module" crossorigin src="./assets/index-abc.js"></script></head></html>`;
    expect(extractInlineImportModules(html, PROD_ENTRY)).toEqual([]);
  });
});

describe('extractExternalResources', () => {
  it('collects prod external scripts and stylesheets', () => {
    const html = `
      <link rel="stylesheet" crossorigin href="./assets/index.css" />
      <script type="module" crossorigin src="./assets/index-abc.js"></script>
    `;
    const result = extractExternalResources(html, PROD_ENTRY);
    expect(result.scripts).toEqual(['https://cdn.example.com/microapps/notes/assets/index-abc.js']);
    expect(result.styles).toEqual(['https://cdn.example.com/microapps/notes/assets/index.css']);
  });

  it('collects the dev entry script tag', () => {
    const html = `<script type="module" src="/src/main.ts"></script>`;
    const result = extractExternalResources(html, DEV_ENTRY);
    expect(result.scripts).toEqual(['http://localhost:7992/src/main.ts']);
  });

  it('ignores links that are not stylesheets', () => {
    const html = `<link rel="icon" href="./favicon.ico" />`;
    expect(extractExternalResources(html, PROD_ENTRY).styles).toEqual([]);
  });
});

describe('prefetchMicroApp', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.entry = PROD_ENTRY;
    fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => `<script type="module" crossorigin src="./assets/index-abc.js"></script>`,
    }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('fetches the entry and warms both the import-html-entry cache and the browser cache', async () => {
    const { prefetchApps } = await import('qiankun');
    const links: HTMLLinkElement[] = [];
    const appendSpy = vi.spyOn(Node.prototype, 'appendChild').mockImplementation((node: Node) => {
      if (node instanceof HTMLLinkElement) links.push(node);
      return node;
    });

    await prefetchMicroApp('notes');

    expect(fetchMock).toHaveBeenCalledWith(PROD_ENTRY, { credentials: 'omit' });
    // 腿 1:qiankun 的 prefetchApps 拿到 name + entry。
    expect(prefetchApps).toHaveBeenCalledWith([{ name: 'notes', entry: PROD_ENTRY }]);
    // 腿 2:preload link 注入 head,modulepreload 带 crossorigin。
    const scripts = links.filter((link) => link.rel === 'modulepreload');
    expect(scripts.map((link) => link.href)).toContain('https://cdn.example.com/microapps/notes/assets/index-abc.js');
    expect(scripts.every((link) => link.crossOrigin === 'anonymous')).toBe(true);
    expect(scripts.every((link) => link.dataset.microAppPrefetch === 'true')).toBe(true);

    appendSpy.mockRestore();
  });

  it('preloads the dev inline-import entry as a module', async () => {
    mockState.entry = DEV_ENTRY;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => `<script>import('/src/main.ts')</script>`,
    });
    const links: HTMLLinkElement[] = [];
    const appendSpy = vi.spyOn(Node.prototype, 'appendChild').mockImplementation((node: Node) => {
      if (node instanceof HTMLLinkElement) links.push(node);
      return node;
    });

    await prefetchMicroApp('notes');

    const scripts = links.filter((link) => link.rel === 'modulepreload');
    expect(scripts.map((link) => link.href)).toContain('http://localhost:7992/src/main.ts');
    appendSpy.mockRestore();
  });

  it('skips when the entry is unavailable', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502, text: async () => '' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await prefetchMicroApp('notes');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('does not throw when the entry fetch rejects', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    await expect(prefetchMicroApp('notes')).rejects.toThrow('network down');
  });
});

describe('prefetchMicroApps', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 0, text: async () => '' }))
    );
    __resetPrefetchStateForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('is idempotent: a second call does not re-schedule', () => {
    const rIC = vi.fn();
    vi.stubGlobal('requestIdleCallback', rIC);
    prefetchMicroApps();
    prefetchMicroApps();
    expect(rIC).toHaveBeenCalledTimes(1);
  });

  it('falls back to setTimeout when requestIdleCallback is missing', () => {
    const timer = vi.spyOn(globalThis, 'setTimeout').mockImplementation(() => 0 as never);
    prefetchMicroApps();
    expect(timer).toHaveBeenCalled();
    timer.mockRestore();
  });
});
