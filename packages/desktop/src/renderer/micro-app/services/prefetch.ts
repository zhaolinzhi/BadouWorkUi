import { MICRO_APP_DEFAULTS, getMicroAppConfig } from '../config/micro-apps';

/**
 * 微应用资源预取 —— 在应用启动后(空闲时)把子应用的静态资源预热,缩短首次点击的等待。
 *
 * 背景:第一次点子应用时,链路是「拉 entry HTML → 执行 JS → React 挂载 →
 * 首次接口」,全部发生在点击之后,等待明显。预取提前把这些资源拉进缓存,
 * 点击时只剩执行与挂载。
 *
 * 两种形态各有一种资源形态,两条腿都要走:
 *
 * - **打包产物**(prod):entry HTML 里是外链 `<script type="module" src="./assets/x.js">`。
 *   交给 qiankun 的 `prefetchApps` —— 它走 import-html-entry,把脚本文本塞进模块级
 *   `scriptCache`,缓存键是**资源的绝对 URL**。后续 `loadMicroApp` 用同一个 entry
 *   解析出的绝对 URL 完全一致 → 必然命中,连文件读都省了。
 *
 * - **dev server**:entry HTML 里没有外链 script —— vite-plugin-qiankun 把入口改写
 *   成 inline `import('/src/main.ts')`(见各子应用 vite.config.ts 的
 *   「为什么生产要排除这两个插件」注释)。import-html-entry 只认外链 script,
 *   解析不到任何东西,prefetchApps 在 dev 下等于空转。
 *   这里改为解析出 inline import 的入口模块,注入 `<link rel="modulepreload">`:
 *   浏览器会连带把 Vite 模块图的静态依赖全部预取并缓存,首次点击时的
 *   `import()` 直接命中模块缓存。
 *
 * 两条路可以同时走:prefetchApps 覆盖 prod,modulepreload 覆盖 dev。
 * 注入 link 同样对 prod 有意义(浏览器 HTTP 缓存命中,省一次 IO)。
 *
 * 幂等:同一渲染进程只跑一次(模块级标记),路由切换/重渲染不会重复预取。
 * 失败只打 console.warn,绝不影响 shell 自身运行 —— 预取是纯优化。
 */

/** 模块级标记:保证同一渲染进程只预取一次。 */
let prefetchStarted = false;

/**
 * entry URL 归一化。
 *
 * dev 的 entry 是**协议相对**的 `//localhost:7992`(见 config/micro-apps.ts 的
 * `DEFAULT_DEV_ENTRY_BASE`),而 `new URL(path, base)` 要求 base 带 scheme ——
 * 直接传会抛 `Invalid URL`。这里补上当前页面的协议。
 */
export function normalizeEntryBase(entryUrl: string): string {
  if (!entryUrl.startsWith('//')) return entryUrl;
  const protocol = typeof location !== 'undefined' ? location.protocol : 'http:';
  return `${protocol}${entryUrl}`;
}

/** 把 entry HTML 里的相对路径绝对化。URL 非法时返回 null(不抛)。 */
export function resolveAgainstEntry(path: string, entryUrl: string): string | null {
  try {
    return new URL(path, normalizeEntryBase(entryUrl)).toString();
  } catch {
    return null;
  }
}

/**
 * 提取 dev 形态的入口模块:inline `import('...')`。
 *
 * 匹配的是 vite-plugin-qiankun 的改写产物,两种形态:
 * - `import('/src/main.ts')`
 * - `import((window.proxy ? (window.proxy.__INJECTED_PUBLIC_PATH_BY_QIANKUN__ + '..') : '') + '/src/main.ts')`
 *
 * 捕获组要求路径以 `/` 开头 —— 否则第二个形态会先匹配到 `'..'`(那是 base 前缀,
 * 不是模块路径)。
 */
export function extractInlineImportModules(html: string, entryUrl: string): string[] {
  const modules: string[] = [];
  for (const match of html.matchAll(/import\(\s*(?:[^;]*?\+\s*)?['"](\/[^'"]+)['"]\s*\)/g)) {
    const url = resolveAgainstEntry(match[1], entryUrl);
    if (url && !modules.includes(url)) modules.push(url);
  }
  return modules;
}

/** 收集 entry HTML 里的外链资源(绝对化):JS 模块与样式表。 */
export function extractExternalResources(html: string, entryUrl: string): { scripts: string[]; styles: string[] } {
  const scripts: string[] = [];
  const styles: string[] = [];

  for (const match of html.matchAll(/<script\b[^>]*>/g)) {
    const tag = match[0];
    const src = tag.match(/\ssrc=["']([^"']+)["']/);
    if (!src) continue;
    const url = resolveAgainstEntry(src[1], entryUrl);
    if (url && !scripts.includes(url)) scripts.push(url);
  }

  for (const match of html.matchAll(/<link\b[^>]*>/g)) {
    const tag = match[0];
    if (!/\srel=["'][^"']*stylesheet[^"']*["']/.test(tag)) continue;
    const href = tag.match(/\shref=["']([^"']+)["']/);
    if (!href) continue;
    const url = resolveAgainstEntry(href[1], entryUrl);
    if (url && !styles.includes(url)) styles.push(url);
  }

  return { scripts, styles };
}

/** 空闲调度:优先 requestIdleCallback,缺失时退化为 setTimeout。 */
function scheduleIdle(cb: () => void, timeout = 4000): void {
  if (typeof window === 'undefined') return;
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(cb, { timeout });
  } else {
    setTimeout(cb, 200);
  }
}

/**
 * 注入 preload link 预热资源。
 *
 * `modulepreload` 对模块脚本是必须的:它会连带预取该模块的静态依赖图
 * (dev 下就是整个 Vite 模块图)。跨源时浏览器按 CORS 模式取,子应用的 dev server
 * 与 app:// 协议 handler 都带了 `Access-Control-Allow-Origin`。
 */
export function preloadResource(href: string, as: 'script' | 'style'): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('link');
  link.rel = as === 'script' ? 'modulepreload' : 'preload';
  link.as = as;
  // modulepreload 一律走 CORS 模式,跨源必须显式声明。
  if (as === 'script') link.crossOrigin = 'anonymous';
  link.href = href;
  // 预取专用标记:便于排查,避免与 shell 自身的资源混淆。
  link.dataset.microAppPrefetch = 'true';
  link.addEventListener('error', () => {
    console.warn(`[micro-app-prefetch] preload failed: ${href}`);
  });
  document.head.appendChild(link);
}

/**
 * 预取单个子应用:拉 entry HTML,解析资源并预热。绝不抛错。
 *
 * 两条腿:
 * 1. `prefetchApps` —— 填充 import-html-entry 的模块级缓存(prod 形态有效)。
 * 2. 注入 preload link —— 填充浏览器缓存与模块缓存(dev 形态有效)。
 */
export async function prefetchMicroApp(name: string): Promise<void> {
  const config = getMicroAppConfig(name);
  const entry = config.entry;

  const res = await fetch(entry, { credentials: 'omit' });
  if (!res.ok) {
    console.warn(`[micro-app-prefetch] "${name}" entry unavailable: ${entry} (${res.status})`);
    return;
  }
  const html = await res.text();

  // 腿 1:qiankun 官方预取(import-html-entry 的 scriptCache/styleCache)。
  // 失败不影响腿 2 —— dev 形态下这里本来就抓不到东西。
  try {
    const { prefetchApps } = await import('qiankun');
    prefetchApps([{ name: config.name, entry }]);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[micro-app-prefetch] "${name}" prefetchApps failed:`, message);
  }

  // 腿 2:preload link。
  const { scripts, styles } = extractExternalResources(html, entry);
  for (const url of scripts) preloadResource(url, 'script');
  for (const url of styles) preloadResource(url, 'style');
  // dev 形态:入口是 inline import,import-html-entry 认不出来,靠 modulepreload。
  for (const url of extractInlineImportModules(html, entry)) preloadResource(url, 'script');
}

/**
 * 启动入口:空闲时逐个预取所有已注册的子应用。
 *
 * 幂等 —— 重复调用只生效第一次。调用方负责判断微应用总开关
 * (`isMicroAppEnabled`),这里只管预取本身。
 */
export function prefetchMicroApps(): void {
  if (prefetchStarted) return;
  prefetchStarted = true;

  scheduleIdle(() => {
    for (const name of Object.keys(MICRO_APP_DEFAULTS)) {
      // 逐个捕获:一个子应用失败不能阻断其余的。
      void prefetchMicroApp(name).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[micro-app-prefetch] "${name}" prefetch failed:`, message);
      });
    }
  });
}

/** 测试专用:重置幂等标记,让每个用例都能重新触发预取。 */
export function __resetPrefetchStateForTests(): void {
  prefetchStarted = false;
}
