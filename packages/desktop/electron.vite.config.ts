import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import UnoCSS from 'unocss/vite';
import unoConfig from '../../uno.config.ts';
import { viteStaticCopy } from 'vite-plugin-static-copy';

import { aionuiGlobalComponentsPlugin, aionuiSvgIconPlugin } from '../ui/src/vite/index.ts';

// Read the real AionUi version from the repo-root package.json.
// `packages/desktop/package.json` is a workspace-internal placeholder pinned
// at "0.0.0" — never use it for user-visible version strings.
const rootPackageJson = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf-8')) as {
  version: string;
};

// Build builtin MCP servers after main process bundle so they survive out/main/ cleanup.
function buildMcpServersPlugin() {
  return {
    name: 'vite-plugin-build-mcp-servers',
    closeBundle() {
      execSync(`node "${resolve('scripts/build-mcp-servers.js')}"`, { stdio: 'inherit' });
    },
  };
}

// Icon Park transform plugin (replaces webpack icon-park-loader)
function iconParkPlugin() {
  return {
    name: 'vite-plugin-icon-park',
    enforce: 'pre' as const,
    transform(source: string, id: string) {
      if (!id.endsWith('.tsx') || id.includes('node_modules')) return null;
      if (!source.includes('@icon-park/react')) return null;
      const transformedSource = source.replace(
        /import\s+\{\s+([a-zA-Z, ]*)\s+\}\s+from\s+['"]@icon-park\/react['"](;?)/g,
        function (str, match) {
          if (!match) return str;
          const components = match.split(',');
          const importComponent = str.replace(
            match,
            components.map((key: string) => `${key} as _${key.trim()}`).join(', ')
          );
          const hoc = `import IconParkHOC from '@renderer/components/IconParkHOC';
          ${components.map((key: string) => `const ${key.trim()} = IconParkHOC(_${key.trim()})`).join(';\n')}`;
          return importComponent + ';' + hoc;
        }
      );
      if (transformedSource !== source) return { code: transformedSource, map: null } as { code: string; map: null };
      return null;
    },
  };
}

// Common path aliases for main process and workers
const desktopSrcRoot = resolve('packages/desktop/src');
const rendererRoot = resolve('packages/desktop/src/renderer');

const mainAliases = {
  '@': desktopSrcRoot,
  '@common': resolve('packages/desktop/src/common'),
  '@renderer': rendererRoot,
  '@process': resolve('packages/desktop/src/process'),
  '@worker': resolve('packages/desktop/src/process/worker'),
  '@xterm/headless': resolve('packages/desktop/src/common/utils/shims/xterm-headless.ts'),
};

export default defineConfig(({ mode }) => {
  const isDevelopment = mode === 'development';

  /**
   * 开发时用浏览器打开 Vite dev server（而不是 Electron 窗口）需要后端。
   *
   * 浏览器里没有 preload，渲染层拿不到 `window.__backendPort`，于是
   * `getBaseUrl()` 返回空串——所有 /api 请求都打到 Vite 自己身上，404。
   * WebUI 模式没这个问题：web-host 的静态服务器自带反向代理。
   *
   * 这里给 dev server 补一份同样的代理，目标端口由
   * `AIONUI_DEV_BACKEND_PORT` 指定；没设这个变量就不配代理——桌面端开发
   * 不受影响（它走 preload 注入的端口直连）。
   */
  const devBackendPort = process.env.AIONUI_DEV_BACKEND_PORT;
  const devProxy = devBackendPort
    ? {
        '/api': { target: `http://127.0.0.1:${devBackendPort}`, changeOrigin: true },
        '/login': { target: `http://127.0.0.1:${devBackendPort}`, changeOrigin: true },
        '/logout': { target: `http://127.0.0.1:${devBackendPort}`, changeOrigin: true },
        '/ws': { target: `ws://127.0.0.1:${devBackendPort}`, ws: true, changeOrigin: true },
      }
    : undefined;
  const enableSentrySourceMaps =
    !isDevelopment &&
    !!process.env.SENTRY_AUTH_TOKEN &&
    (process.env.CI !== 'true' || process.env.SENTRY_UPLOAD_SOURCE_MAPS === 'true');
  const sentryReleaseName = process.env.SENTRY_RELEASE ?? `v${rootPackageJson.version}`;

  const sentryPluginOptions = {
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    release: {
      name: sentryReleaseName,
    },
    errorHandler: (error: Error) => {
      throw error;
    },
    sourcemaps: {
      filesToDeleteAfterUpload: ['./out/**/*.map'],
      rewriteSources: (source: string) => {
        // Normalize Windows backslashes and strip leading relative prefixes
        // so Sentry paths match the GitHub repo structure (e.g.
        // packages/desktop/src/process/...)
        return source.replace(/\\/g, '/').replace(/^(\.\.\/)+(packages\/desktop\/src\/)/, '$2');
      },
    },
  };

  return {
    main: {
      plugins: [
        // externalizeDepsPlugin replaces our custom getExternalDeps() + pluginExternalizeDynamicImports.
        // 'fix-path' excluded so it gets bundled inline (only 3KB).
        // '@aionui/web-host' excluded so its TS sources (which use ESM ".js" import specifiers)
        // are bundled by esbuild rather than left as `require('@aionui/web-host')`, which Node
        // cannot resolve because the package ships no compiled .js files (workspace-only).
        externalizeDepsPlugin({ exclude: ['fix-path', '@aionui/web-host'], include: ['builder-util-runtime'] }),
        ...(isDevelopment
          ? [
              {
                name: 'dev-build-mcp-servers',
                closeBundle() {
                  execSync(`node "${resolve(__dirname, '../../scripts/build-mcp-servers.js')}"`, {
                    stdio: 'inherit',
                  });
                },
              },
            ]
          : []),
        ...(!isDevelopment
          ? [
              viteStaticCopy({
                structured: false,
                // electron-vite builds main process as SSR; viteStaticCopy defaults
                // to environment: "client" and silently skips non-client environments.
                environment: 'ssr',
                targets: [
                  // Use single * glob to copy top-level items (directories) with their contents intact.
                  // Using ** would flatten all nested files into the dest root.
                  { src: 'packages/desktop/src/renderer/assets/logos/*', dest: 'static/images' },
                ],
              }),
            ]
          : []),
        ...(enableSentrySourceMaps ? [sentryVitePlugin(sentryPluginOptions)] : []),
        ...(isDevelopment ? [buildMcpServersPlugin()] : []),
      ],
      resolve: { alias: mainAliases, extensions: ['.ts', '.tsx', '.js', '.json'] },
      build: {
        sourcemap: enableSentrySourceMaps ? 'hidden' : isDevelopment,
        reportCompressedSize: false,
        rollupOptions: {
          input: {
            index: resolve('packages/desktop/src/index.ts'),
            // Built-in MCP server entry points (compiled by scripts/build-mcp-servers.js via esbuild,
            // not vite — esbuild bundles all deps for self-contained execution by external node processes)
          },
          onwarn(warning, warn) {
            if (warning.code === 'EVAL') return;
            warn(warning);
          },
        },
      },
      define: {
        'process.env.NODE_ENV': JSON.stringify(mode),
        'process.env.env': JSON.stringify(process.env.env),
        'process.env.SENTRY_DSN': JSON.stringify(process.env.SENTRY_DSN ?? ''),
        // Discontinued-build fork flag (see discontinuedBuild.ts). Only AionUi's
        // final `-final` tag build sets IS_DISCONTINUED_BUILD=true in CI.
        'process.env.IS_DISCONTINUED_BUILD': JSON.stringify(process.env.IS_DISCONTINUED_BUILD === 'true'),
      },
    },

    preload: {
      // Bundle @sentry/electron/preload so its hookupIpc() runs in the preload
      // context. Externalized dependencies leave a runtime require('...') in
      // the output, which Electron's sandbox-mode preload cannot resolve from
      // node_modules (→ "module not found"). Bundling inlines the few hundred
      // bytes of IPC wiring we actually need.
      // We also bundle 'electron' itself so that `require('electron')` returns
      // the real { contextBridge, ipcRenderer } object in the preload, not
      // undefined.
      plugins: [externalizeDepsPlugin({ exclude: ['@sentry/electron', 'electron'] })],
      resolve: {
        alias: {
          '@': resolve('packages/desktop/src'),
          '@common': resolve('packages/desktop/src/common'),
        },
        extensions: ['.ts', '.tsx', '.js', '.json'],
      },
      build: {
        sourcemap: false,
        reportCompressedSize: false,
        rollupOptions: {
          input: {
            index: resolve('packages/desktop/src/preload/main.ts'),
            petPreload: resolve('packages/desktop/src/preload/petPreload.ts'),
            petHitPreload: resolve('packages/desktop/src/preload/petHitPreload.ts'),
            petConfirmPreload: resolve('packages/desktop/src/preload/petConfirmPreload.ts'),
          },
        },
      },
    },

    renderer: {
      // The renderer workspace moved under packages/desktop/src/renderer in M1.
      // Make the root explicit so Vite emits page names relative to that directory
      // instead of leaking source-relative ../../ paths into HTML asset names.
      root: rendererRoot,
      // `.env` 文件在 packages/desktop/ 下,不在 Vite 的 root(rendererRoot)里。
      // electron-vite 默认把 envDir 设成 `options.root || process.cwd()` —— CLI 没带
      // `[root]` 位置参数,所以是仓库根;那里一个 .env 都没有,于是
      // packages/desktop/.env.production / .env.development 永远读不到,里面的
      // VITE_* 变量全部失效(文档 02-config.md 2.3.1 描述的加载顺序因此从未成立)。
      // 显式指到本包目录,让它们真正生效。
      //
      // 注意优先级:Vite 里 `process.env` 高于 .env 文件 —— 所以 `bun run build:all`
      // 注入的 VITE_MICRO_APP_ENABLED=true / app://microapps 依旧盖得住这里的占位值。
      envDir: resolve(__dirname),
      base: './',
      publicDir: resolve('public'),
      appType: 'mpa',
      server: {
        // Default to 5173; when occupied (e.g. another AionUi clone is running),
        // Vite auto-increments to the next available port.
        // electron-vite reads the actual port and sets ELECTRON_RENDERER_URL accordingly.
        port: 5173,
        // Explicit HMR host so Vite client connects directly to the Vite dev server,
        // not to the WebUI proxy server (which would reject the WebSocket and cause infinite reload).
        // Port is omitted so it automatically matches the server port.
        hmr: {
          host: 'localhost',
        },
        // 见上面 devProxy：浏览器直连 dev server 时，把 API 流量转给后端。
        proxy: devProxy,
      },
      resolve: {
        alias: {
          '@': resolve('packages/desktop/src'),
          '@common': resolve('packages/desktop/src/common'),
          '@renderer': resolve('packages/desktop/src/renderer'),
          '@process': resolve('packages/desktop/src/process'),
          '@worker': resolve('packages/desktop/src/process/worker'),
          // 主应用与三个 qiankun 微应用共用的 UI 组件层。
          // 源码级共享 —— 包内不发布构建产物,各自的 bundler 把用到的部分
          // 打进自己的 chunk(与 `@aionui/microapp-shared` 同一模式)。
          '@aionui/ui': resolve('packages/ui/src/index.ts'),
          // 文件工作区组件包（`@badouwork/file-workspace`）—— 同样源码级共享,
          // 桌面把「文件树 + 预览面板」交给包渲染,桌面只当 adapter。
          // 注意:字符串 alias 是前缀匹配,子路径 import
          // (`@badouwork/file-workspace/styles.css`)会被拼成
          // `.../src/index.ts/styles.css` —— 桌面只引根入口,不走子路径。
          '@badouwork/file-workspace': resolve('packages/file-workspace/src/index.ts'),
          // Force ESM version of streamdown
          streamdown: resolve('node_modules/streamdown/dist/index.js'),
        },
        extensions: ['.ts', '.tsx', '.js', '.jsx', '.css'],
        // CodeMirror relies on module-level singletons (highlighterFacet, tag
        // sets). If Vite pre-bundles two copies of @codemirror/language (one for
        // our direct import, one nested under @uiw/react-codemirror), our custom
        // markdown HighlightStyle registers on a facet the editor never reads,
        // so the source view silently falls back to near-monochrome. Dedupe the
        // singleton packages to a single physical copy. Only packages hoisted to
        // the top-level node_modules may be deduped here — @lezer/common is not
        // hoisted under bun's isolated layout, so listing it breaks the Rollup
        // production build (cannot resolve from nested @codemirror/lang-* dirs).
        dedupe: [
          'react',
          'react-dom',
          'react-router-dom',
          '@codemirror/state',
          '@codemirror/view',
          '@codemirror/language',
          '@lezer/highlight',
        ],
      },
      plugins: [
        UnoCSS(unoConfig),
        iconParkPlugin(),
        // 全局注册 @aionui/ui 的图标 / 按钮:<AppIcon />、<IconButton /> 不用再 import。
        // enforce:'pre',要赶在 esbuild 的 JSX 转换之前 —— 之后源码里就没有 JSX 标签了。
        aionuiGlobalComponentsPlugin(),
        // `*.svg?component` 编译成图标组件 —— 定制图标放在 @aionui/ui 的 svg 目录里,
        // 构建期转成普通 React 组件,运行时零开销。
        aionuiSvgIconPlugin(),
        viteStaticCopy({
          // Vditor hardcodes requests like `${cdn}/dist/js/i18n/zh_CN.js`
          // and `${cdn}/dist/js/lute/lute.min.js`. The renderer root is
          // packages/desktop/src/renderer, so a relative `src` would be
          // resolved against that directory — which has no `node_modules`
          // (the workspace hoists vditor to the repo root). Using an absolute
          // path lets the glob find it, and the resolved `base` becomes
          // `dist`, which fileMap keys as `/vditor/dist` to match Vditor's
          // hardcoded URLs.
          //
          // On Windows, `resolve()` returns backslash separators
          // (D:\a\...\node_modules\vditor\dist), which tinyglobby treats as
          // glob escapes and matches nothing — vite-plugin-static-copy then
          // fails with "No file was found to copy". Normalize to forward
          // slashes so the absolute-path glob works on every platform.
          targets: [
            {
              src: resolve(__dirname, '../../node_modules/vditor/dist').replace(/\\/g, '/'),
              dest: 'vditor',
            },
          ],
        }),
        ...(enableSentrySourceMaps ? [sentryVitePlugin(sentryPluginOptions)] : []),
      ],
      build: {
        target: 'es2022',
        sourcemap: enableSentrySourceMaps ? 'hidden' : isDevelopment,
        minify: !isDevelopment,
        reportCompressedSize: false,
        chunkSizeWarningLimit: 1500,
        cssCodeSplit: true,
        rollupOptions: {
          input: {
            index: resolve(rendererRoot, 'index.html'),
            pet: resolve(rendererRoot, 'pet/pet.html'),
            'pet-hit': resolve(rendererRoot, 'pet/pet-hit.html'),
            'pet-confirm': resolve(rendererRoot, 'pet/pet-confirm.html'),
          },
          external: ['node:crypto', 'crypto'],
          onwarn(warning, warn) {
            if (warning.code === 'EVAL') return;
            warn(warning);
          },
          output: {
            manualChunks(id: string) {
              if (!id.includes('node_modules')) return undefined;
              // Keep React and every vendor tightly coupled to it in ONE chunk.
              //
              // Splitting these into separate manual chunks (vendor-react,
              // vendor-arco, vendor-highlight, vendor-markdown, vendor-editor)
              // produced circular ESM imports between the emitted chunks:
              //   vendor-react -> vendor-editor -> vendor-highlight
              //     -> vendor-arco -> vendor-react
              // (the loose `/react/` match also pulled React wrappers such as
              // @monaco-editor/react into vendor-react, wiring it to the editor
              // chunk). With a chunk cycle, ESM evaluation order left React's
              // exports uninitialized when vendor-arco's top level ran
              // `React.createContext`, throwing
              // "Cannot read properties of undefined (reading 'createContext')"
              // and leaving #root empty — a full white screen in the packaged
              // build (dmg + electron-vite preview). Co-locating them removes the
              // cross-chunk edges entirely; a single vendor chunk is loaded from
              // disk (file://) so the extra granularity bought nothing.
              if (
                id.includes('/react-dom/') ||
                id.includes('/react/') ||
                id.includes('/@arco-design/') ||
                id.includes('/react-markdown/') ||
                id.includes('/remark-') ||
                id.includes('/rehype-') ||
                id.includes('/unified/') ||
                id.includes('/mdast-') ||
                id.includes('/hast-') ||
                id.includes('/micromark') ||
                id.includes('/react-syntax-highlighter/') ||
                id.includes('/refractor/') ||
                id.includes('/highlight.js/') ||
                id.includes('/monaco-editor/') ||
                id.includes('/@monaco-editor/') ||
                id.includes('/codemirror/') ||
                id.includes('/@codemirror/') ||
                id.includes('/katex/')
              )
                return 'vendor';
              if (id.includes('/@icon-park/')) return 'vendor-icons';
              if (id.includes('/diff2html/')) return 'vendor-diff';
              return undefined;
            },
          },
        },
      },
      define: {
        'process.env.NODE_ENV': JSON.stringify(mode),
        'process.env.env': JSON.stringify(process.env.env),
        'process.env.AIONUI_MULTI_INSTANCE': JSON.stringify(process.env.AIONUI_MULTI_INSTANCE ?? ''),
        'process.env.SENTRY_DSN': JSON.stringify(process.env.SENTRY_DSN ?? ''),
        // Inject the real AionUi version (root package.json) so renderer code
        // can show it without importing packages/desktop/package.json, which is
        // a workspace-internal placeholder frozen at "0.0.0".
        __APP_VERSION__: JSON.stringify(rootPackageJson.version),
        // Renderer-side discontinued-build flag; consumed via discontinuedBuild.ts.
        __IS_DISCONTINUED_BUILD__: JSON.stringify(process.env.IS_DISCONTINUED_BUILD === 'true'),
        global: 'globalThis',
      },
      optimizeDeps: {
        exclude: ['electron'],
        include: [
          'react',
          'react-dom',
          'react-router-dom',
          'react-i18next',
          'i18next',
          '@arco-design/web-react',
          '@icon-park/react',
          'react-markdown',
          'react-syntax-highlighter',
          'react-virtuoso',
          'classnames',
          'swr',
          'eventemitter3',
          'katex',
          'diff2html',
          'remark-gfm',
          'remark-math',
          'remark-breaks',
          'rehype-raw',
          'rehype-katex',
          // Pre-bundle the CodeMirror entry points together so they share a
          // single @codemirror/language copy (see dedupe note above); otherwise
          // the markdown source view loses its custom syntax highlighting.
          '@uiw/react-codemirror',
          '@codemirror/lang-markdown',
          '@codemirror/language',
          'vditor',
          // qiankun pulls in import-html-entry + single-spa + lodash + @babel/runtime;
          // listing it explicitly avoids the first-launch optimizeDeps stall that
          // leaves the renderer white-screening (see bug report 2026-10-15).
          'qiankun',
        ],
      },
    },
  };
});
