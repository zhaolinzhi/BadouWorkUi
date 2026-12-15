/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { findQiankunUnparsableChunks } from '../../../scripts/build-micro-apps.mjs';

const REPO_ROOT = resolve(__dirname, '../../..');

/**
 * 造一个假的子应用 `dist/`,里面放指定的 JS chunk。
 *
 * Make a fake micro-app `dist/` holding the given JS chunks.
 */
function makeDist(chunks: Record<string, string>): string {
  const dist = mkdtempSync(join(tmpdir(), 'aionui-micro-app-dist-'));
  const assets = join(dist, 'assets');
  mkdirSync(assets, { recursive: true });
  for (const [name, code] of Object.entries(chunks)) {
    writeFileSync(join(assets, name), code);
  }
  return dist;
}

/**
 * 子应用产物必须能被 qiankun eval。
 *
 * 背景:打包态下 qiankun 的 import-html-entry 是 fetch + eval 执行子应用 bundle 的,
 * 上下文是 **classic script** 而不是 ES module。产物里出现任何 `import.meta` 都是
 * 解析期 SyntaxError,整份子应用直接打不开 —— 界面表现就是 shell 把这个错误当页面
 * 渲染出来。最典型的触发点是位图 import:超过 `assetsInlineLimit`(默认 4096 字节)
 * 的图片会被 Vite 改写成 `new URL('x.png', import.meta.url).href`。
 */
describe('子应用产物的 qiankun 可执行性', () => {
  it('产物里有 import.meta 时被拦下,并带上解析错误', () => {
    const dist = makeDist({
      // 修复前 knowledge-base 产物的真实形态
      'index-broken.js': 'const a=""+new URL("load-failed-D6jDZX3x.png",import.meta.url).href;',
    });
    try {
      const offenders = findQiankunUnparsableChunks(dist);
      expect(offenders).toHaveLength(1);
      expect(offenders[0]?.file).toBe('index-broken.js');
      expect(offenders[0]?.message).toContain("Cannot use 'import.meta' outside a module");
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('图片走 data URI 内联时产物可解析', () => {
    const dist = makeDist({
      // 加 `?inline` 之后的形态:没有独立资源文件,也就没有 import.meta.url
      'index-ok.js': 'const a="data:image/png;base64,iVBORw0KGgo=";',
    });
    try {
      expect(findQiankunUnparsableChunks(dist)).toEqual([]);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('没有 assets 目录时返回空,不误伤', () => {
    const dist = mkdtempSync(join(tmpdir(), 'aionui-micro-app-empty-'));
    try {
      expect(findQiankunUnparsableChunks(dist)).toEqual([]);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('当前仓库里三个子应用的产物都通过检查', () => {
    const microAppsDir = join(REPO_ROOT, 'packages', 'microapps');
    const names = ['knowledge-base', 'meeting-recording', 'notes'];
    for (const name of names) {
      const dist = join(microAppsDir, name, 'dist');
      // 产物是 gitignore 的,本地没构建过就跳过 —— 真正的把关在 `build:all`。
      if (!existsSync(join(dist, 'assets'))) continue;
      expect(findQiankunUnparsableChunks(dist), `${name} 的产物无法被 qiankun eval`).toEqual([]);
    }
  });
});
