/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const projectRoot = resolve(__dirname, '../../..');

const readProjectFile = (path: string): string => readFileSync(resolve(projectRoot, path), 'utf8');

/**
 * 从 `scripts/build-mcp-servers.js` 里取出所有产出的脚本路径。
 *
 * 那个脚本是「内置 MCP 有哪些」的唯一事实来源 —— 每加一个内置 MCP，
 * 就在那里多一条 esbuild 产出。
 */
const readBuiltMcpScripts = (): string[] => {
  const source = readProjectFile('scripts/build-mcp-servers.js');
  const outfiles = [...source.matchAll(/outfile:\s*path\.join\(ROOT,\s*'([^']+)'\)/g)].map((match) => match[1]);
  expect(outfiles.length).toBeGreaterThan(0);
  return outfiles;
};

/** 取出 electron-builder.yml 里 `asarUnpack:` 段落的条目。 */
const readAsarUnpackEntries = (): string[] => {
  const config = readProjectFile('packages/desktop/electron-builder.yml');
  const startMatch = config.match(/^asarUnpack:\s*$/m);
  if (!startMatch || startMatch.index === undefined) return [];

  const blockStart = startMatch.index + startMatch[0].length;
  const rest = config.slice(blockStart);
  // 段落结束于下一个顶���键（缩进为 0 的 `key:`）。
  const nextTopLevelKey = rest.search(/^[a-zA-Z][a-zA-Z0-9]*:\s*$/m);
  const block = nextTopLevelKey === -1 ? rest : rest.slice(0, nextTopLevelKey);

  return [...block.matchAll(/^\s*-\s*'([^']+)'/gm)].map((match) => match[1]);
};

/**
 * 内置 MCP 脚本必须从 asar 里解包出来。
 *
 * 打包态下 `getBuiltinMcpBaseDir()`（packages/desktop/src/process/utils/initStorage.ts）
 * 把脚本路径从 `app.asar` 重写成 `app.asar.unpacked` —— 外部 node 进程读不了
 * asar 归档里的文件，只能执行解包出来的副本。
 *
 * 漏掉一条的后果是**打包版独有的、且只在用到该 MCP 时才暴露**的故障：
 * 开发版脚本就在磁盘上（out/main/），永远正常；打包版报
 * `Cannot find module '.../app.asar.unpacked/out/main/<name>.js'`，
 * MCP 连不上，模型看不到那批工具 —— 表现为模型反复 ToolSearch 找不到工具、
 * 一轮对话卡上几分钟，而控制台只有一行 WARN。
 */
describe('内置 MCP 脚本的 asarUnpack 配置', () => {
  it('每个内置 MCP 脚本都在 asarUnpack 段落里', () => {
    const unpacked = readAsarUnpackEntries();
    const missing = readBuiltMcpScripts().filter((script) => !unpacked.includes(script));

    expect(missing).toEqual([]);
  });

  it('asarUnpack 段落存在且包含 notes MCP 脚本', () => {
    // 单独点名：notes MCP 是最容易被漏掉的一个（它是后加的），
    // 而它一挂就影响「AI 帮写」整条链路。
    expect(readAsarUnpackEntries()).toContain('out/main/builtin-mcp-notes.js');
  });
});
