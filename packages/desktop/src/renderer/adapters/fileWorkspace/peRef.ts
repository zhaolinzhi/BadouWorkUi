/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 包内 NodeRef 用的身份 = 桌面的 peKey（`pe_id\0relative_path`）。
 *
 * 为什么用字符串而不是 ChatFileRef 对象：包的字符串逻辑（恢复时的孤儿过滤按 `/`
 * 分段、子树迁移按前缀）对字符串 ref 才生效；对象型 ref 一律原样保留。桌面用
 * 字符串 ref，这些能力就是活的。
 *
 * 这里只做**再导出**，不另造一套身份规则 —— 桌面既有实现（`explorerModel`）是
 * 唯一事实来源，adapter 层不复制粘贴。
 */

export { peKey, keyToRef, joinRel, parentRel, ancestorRels } from '../../pages/conversation/explorer/explorerModel';
export type { DirRef, PeKey } from '../../pages/conversation/explorer/explorerModel';
