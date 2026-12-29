import { describe, expect, it } from 'vitest';
// 直接对着 package.json 断言:硬编码同一字符串的话,改包名测试不会红。
import pkg from '../package.json';
import { PACKAGE_NAME } from './index';

/**
 * 入口必须导出的运行时值。
 *
 * 类型导出在运行时不存在,由 typecheck 保证;这里只盯**值导出**。
 *
 * 这条断言是防「空壳入口」的护栏:曾经入口只导出一个字符串常量,
 * 产物小得离谱却照样能被 `package.json` 的 exports 指到,没有任何关卡拦住。
 * 入口导出清单一旦缩水,这里立刻红。
 */
const REQUIRED_VALUE_EXPORTS = [
  'PACKAGE_NAME',
  'FileWorkspace',
  'FileTree',
  'FileTreeContextMenu',
  'FileTreeSearch',
  'FilePreviewPanel',
  'FilePreviewTabs',
  'FilePreviewToolbar',
  'FileStateMessage',
  'CodeViewer',
  'DiffViewer',
  'ImageViewer',
  'MarkdownViewer',
  'FileWorkspaceLabelsProvider',
  'useLabels',
  'zhCNLabels',
  'enLabels',
  'defaultTheme',
  'themeToStyle',
  'createMemorySource',
  'createMemoryDeltaSource',
  'createTreeStore',
  'createPreviewStore',
  'isDirty',
] as const;

describe('file-workspace 包入口', () => {
  it('导出包名且与 package.json 一致', () => {
    expect(PACKAGE_NAME).toBe(pkg.name);
  });

  it('导出关键 API:入口不能是空壳', async () => {
    const mod = await import('./index');
    const keys = Object.keys(mod);
    for (const name of REQUIRED_VALUE_EXPORTS) {
      expect(keys, `入口应导出 ${name}`).toContain(name);
    }
    // 反向也查一遍:入口多导出了没登记的名字时也会红,避免清单与实现悄悄分叉。
    expect(keys.toSorted()).toEqual([...REQUIRED_VALUE_EXPORTS].toSorted());
  });
});
