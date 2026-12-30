/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 文档扩展名白名单 —— 打包期的系统文件关联与运行时的打开校验共用同一份事实。
 *
 * 打包期的注册清单写在 `packages/desktop/electron-builder.yml`，YAML 与 TS 无法
 * 共享同一份代码，所以两者的一致性由
 * `tests/unit/common/fileAssociations/electronBuilderFileAssociations.test.ts` 断言：
 * 改一边不改另一边，测试就红。
 *
 * 清单按 BadouWork 的**实际渲染能力**分组：
 *  - 文本 / Markdown：内置编辑器能打开、能改、能存
 *  - 数据 / 配置：csv 走文本预览，其余走代码预览
 *  - Office OOXML：officecli 能渲染
 *  - Office 旧版二进制（doc/xls/ppt）：**渲染不了**，预览面板会说明并给出
 *    「用系统默认应用打开」的出口
 *  - PDF：内置阅读器
 */
export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  // 文本 / Markdown
  'md',
  'markdown',
  'mdown',
  'txt',
  'log',
  // 数据 / 配置
  'csv',
  'json',
  'yaml',
  'yml',
  // Office OOXML
  'docx',
  'xlsx',
  'pptx',
  // Office 旧版二进制（能接管打开，但不能在 BadouWork 里渲染）
  'doc',
  'xls',
  'ppt',
  // PDF
  'pdf',
] as const;

export type SupportedDocumentExtension = (typeof SUPPORTED_DOCUMENT_EXTENSIONS)[number];

const SUPPORTED_EXTENSION_SET: ReadonlySet<string> = new Set<string>(SUPPORTED_DOCUMENT_EXTENSIONS);

/**
 * 取路径的小写扩展名（不含点）；没有扩展名返回空串。
 *
 * 目录名里的点不算扩展名 —— `/a.b/report` 没有扩展名，`C:\dir.v2\report.md`
 * 的扩展名是 `md`。末位是点（`report.`）同样视为没有扩展名。
 */
export const getDocumentExtension = (filePath: string): string => {
  if (!filePath) return '';
  const trimmed = filePath.replace(/[\\/]+$/, '');
  const lastDot = trimmed.lastIndexOf('.');
  const lastSeparator = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (lastDot === -1 || lastDot < lastSeparator || lastDot === trimmed.length - 1) return '';
  return trimmed.slice(lastDot + 1).toLowerCase();
};

/** 扩展名是否在白名单里（大小写不敏感）。 */
export const isSupportedDocumentExtension = (extension: string): boolean =>
  SUPPORTED_EXTENSION_SET.has(extension.toLowerCase());

/** 路径指向的扩展名是否在白名单里。 */
export const isSupportedDocumentPath = (filePath: string): boolean =>
  isSupportedDocumentExtension(getDocumentExtension(filePath));
