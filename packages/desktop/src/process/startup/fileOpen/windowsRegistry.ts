/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawnSync } from 'node:child_process';
import { app } from 'electron';
import { SUPPORTED_DOCUMENT_EXTENSIONS } from '@/common/utils/fileAssociations';

/**
 * 所有扩展名共享的 ProgID。一个 ProgID 覆盖全部文档类型 —— 它们的打开命令完全相同，
 * 分成多个 ProgID 只会让注册表多一堆条目，用户侧没有任何区别。
 */
const PROG_ID = 'BadouWork.Document';

/** 文件类型的显示名（资源管理器"类型"列）。 */
const TYPE_DESCRIPTION = 'BadouWork Document';

/** 每个扩展名对应的 MIME 类型提示，缺省按文本处理。 */
const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  mdown: 'text/markdown',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  yaml: 'text/yaml',
  yml: 'text/yaml',
};

const DEFAULT_MIME = 'text/plain';

/** reg.exe 的调用结果 —— 只取我们用得到的几个字段。 */
type RegResult = {
  /** 退出码；spawn 失败时为 null。 */
  status: number | null;
  stdout: string;
  /** spawn 本身失败（reg.exe 不存在、超时等）时的错误。 */
  error?: Error;
};

/**
 * 跑一次 reg.exe。
 *
 * 永远不抛 —— 注册表被企业策略锁住、reg.exe 不存在都是正常场景，
 * 注册失败最多是双击不走 BadouWork，不该让应用起不来。
 */
const runReg = (args: string[]): RegResult => {
  try {
    // encoding: 'utf8' —— reg.exe 的输出是文本，不指定编码时 stdout 是 Buffer，
    // 下面的正则匹配就没法直接用了。
    const result = spawnSync('reg', args, { windowsHide: true, timeout: 5000, encoding: 'utf8' });
    return {
      status: result.status ?? null,
      stdout: result.stdout ?? '',
      error: result.error ?? undefined,
    };
  } catch (error) {
    return { status: null, stdout: '', error: error instanceof Error ? error : new Error(String(error)) };
  }
};

/**
 * 读回一个键的 **(Default) 值**（未命名值）；读不到返回 null。
 *
 * `reg query` 的输出形如：
 * ```
 * HKEY_CURRENT_USER\Software\Classes\.md
 *     (Default)    REG_SZ    BadouWork.Document
 * ```
 * `(Default)` 是 reg.exe 对"未命名值"的显示名 —— 它不是字面量值名。
 */
const readDefaultValue = (key: string): string | null => {
  const result = runReg(['query', key]);
  if (result.status !== 0) return null;
  const match = /\(Default\)\s+REG_(?:SZ|EXPAND_SZ)\s+(.+)$/m.exec(result.stdout);
  return match ? match[1].trim() : null;
};

/**
 * 写一个键的 **(Default) 值**；失败只记日志，绝不让启动失败。
 *
 * ⚠️ 必须用 `/ve` 而不是 `/v Default` —— `reg add <key> /v Default` 会创建一个
 * **名叫 "Default" 的具名值**，而我们要设置的是那个未命名的默认值。写成具名值
 * Windows 完全不认，关联注册等于没做。
 *
 * 类型用 `REG_EXPAND_SZ`：`%1` 之外的东西若含 `%VAR%` 形式仍可被展开，且与系统
 * 自身写文件关联时的习惯一致。
 */
const writeDefaultValue = (key: string, value: string, valueType: 'REG_SZ' | 'REG_EXPAND_SZ' = 'REG_SZ'): void => {
  const result = runReg(['add', key, '/ve', '/t', valueType, '/d', value, '/f']);
  if (result.error) {
    console.warn(`[FileAssociations] registry write failed for ${key}:`, result.error.message);
  } else if (result.status !== 0) {
    console.warn(`[FileAssociations] failed to write ${key} (status ${result.status})`);
  }
};

/**
 * 写一个具名的附加值（例如 `Content Type`）；失败只记日志。
 */
const writeNamedValue = (key: string, name: string, value: string): void => {
  const result = runReg(['add', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f']);
  if (result.error) {
    console.warn(`[FileAssociations] registry write failed for ${key}\\${name}:`, result.error.message);
  } else if (result.status !== 0) {
    console.warn(`[FileAssociations] failed to write ${key}\\${name} (status ${result.status})`);
  }
};

/**
 * 把 BadouWork 注册成当前用户这些文档类型的默认打开方式。
 *
 * **为什么不交给安装器**：electron-builder 的 `fileAssociations` 在 Windows 上只在
 * `nsis.perMachine: true` 下生效，那会把安装范围从"仅当前用户"扩大到全机器并需要
 * UAC 提权。写 `HKCU\Software\Classes` 是 per-user 语义，不需要任何提权。
 *
 * **为什么幂等**：每次启动都写一遍注册表是无害的，但也没必要 —— 已经注册过的键
 * 直接跳过，减少启动开销与磁盘写入。判定方式是"现有 (Default) 值是否已指向我们的
 * ProgID"。
 *
 * **为什么不抢 HKLM**：`HKCR` 是 `HKLM\Software\Classes` 与 `HKCU\Software\Classes`
 * 的合并视图。写 `HKCU` 只对当前用户生效，不会影响同一台机器上的其他用户 —— 这正是
 * 我们想要的语义。
 *
 * 任何一步失败都只记日志：注册表被企业策略锁住是正常场景，用户最坏情况是双击仍走
 * 系统默认应用，而不是 BadouWork 启动失败。
 */
export const registerWindowsDocumentAssociations = (): void => {
  if (process.platform !== 'win32') return;
  if (!app.isPackaged) return;

  const exePath = app.getPath('exe');
  if (!exePath) return;

  const progIdKey = `HKCU\\Software\\Classes\\${PROG_ID}`;
  const commandKey = `${progIdKey}\\shell\\open\\command`;

  // 先看哪些扩展名还没指向我们 —— 全部已经指向就直接结束，一个字节都不写。
  // 扩展名才是"用户能不能双击打开"的本体；ProgID 与打开命令是它的实现细节，
  // 只要有扩展名需要补写，就把它俩一并写好。
  const pendingExtensions = SUPPORTED_DOCUMENT_EXTENSIONS.filter(
    (extension) => readDefaultValue(`HKCU\\Software\\Classes\\.${extension}`) !== PROG_ID
  );
  if (pendingExtensions.length === 0) return;

  // ProgID 本体。(Default) 是显示名，open 命令单独写。
  writeDefaultValue(progIdKey, TYPE_DESCRIPTION);
  writeDefaultValue(commandKey, `"${exePath}" "%1"`, 'REG_EXPAND_SZ');

  for (const extension of pendingExtensions) {
    const extKey = `HKCU\\Software\\Classes\\.${extension}`;
    writeDefaultValue(extKey, PROG_ID);

    // Content Type 是可选的类型提示，写失败不影响打开。
    writeNamedValue(extKey, 'Content Type', MIME_BY_EXTENSION[extension] ?? DEFAULT_MIME);
  }
};
