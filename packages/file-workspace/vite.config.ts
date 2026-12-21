import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      formats: ['es', 'cjs'],
      fileName: (format) => (format === 'es' ? 'esm/index.js' : 'cjs/index.cjs'),
      // `fileName` 是函数时 vite 6 不会推导 CSS 产物名，会回落成 `<pkgName>.css`
      // （即 `file-workspace.css`），与 package.json 的 `./styles.css` 导出对不上 ——
      // 消费者 `import '@badouwork/file-workspace/styles.css'` 直接 MODULE_NOT_FOUND。
      // 显式指定后产物恒为 `dist/styles.css`。
      cssFileName: 'styles',
    },
    rollupOptions: {
      // peer 依赖不进产物；其余（codemirror / diff2html 等）打进包。
      // 用锚定正则而非精确字符串：rollup 对字符串只匹配完全相同的 id，
      // `@arco-design/web-react/es/Button`、`react/jsx-dev-runtime` 这类深 import
      // 会被打进产物 —— Arco 的 React Context 就变成两份实例，主题/Context 失效。
      external: [/^react($|\/)/, /^react-dom($|\/)/, /^@arco-design\/web-react($|\/)/, /^@icon-park\/react($|\/)/],
      output: {
        // 去掉 .map 里的 sourcesContent —— 否则完整的 TS 源码原文会随 tarball 发布，
        // 装包者可直接拿到源码。（sourcemapExcludeSources 是 rollup 的选项，
        // vite 的 build 顶层没有这个键，必须走 rollupOptions.output。）
        sourcemapExcludeSources: true,
      },
    },
    cssCodeSplit: false,
    // hidden: 照常产出 .map（崩溃时能还原堆栈位置），但不写 sourceMappingURL ——
    // 避免消费者 bundler 把它当源码入口自动加载。
    sourcemap: 'hidden',
  },
});
