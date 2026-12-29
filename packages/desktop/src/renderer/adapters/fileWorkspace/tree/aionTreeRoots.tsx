/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FileTreeRoot } from '@badouwork/file-workspace';
import { Caution } from '@icon-park/react';
import React from 'react';

import type { ProjectEntryDto } from '@/common/types/project';

import { canRemoveRoot } from '../../../pages/conversation/explorer/explorerModel';
import { entryToRootRef } from '../../../pages/conversation/explorer/projectRoots';
import { peKey } from '../peRef';

/**
 * 项目详情 → 包的根节点描述。
 *
 * 显示名沿用桌面既有的三级回退（`display_name` → `display_path` 的 basename →
 * `pe_id`），由 `entryToRootRef` 提供 —— 不在这里重写一份。
 *
 * `unavailable` 映射自 `runtime_status`（不是 `available` 即不可达）—— 桌面今天
 * 就是这个口径（`ExplorerPanel.tsx:198`）。**宿主侧必须保证这种根的
 * `listChildren` 返回空数组而不是抛错**，否则包会渲染成红色错误占位，
 * 置灰与状态图标全丢（`FileTreeRootMeta.unavailable` 的契约）。
 */
/**
 * 不可达根的图标——模块级常量，每次 `toAionRoots` 复用同一个元素实例。
 *
 * 包的 `syncRoots` 按引用比较 `statusIcon`：每次新建 `<Caution/>` 会让
 * `sameMeta` 恒为 false，宿主每次 render 调 `syncRoots` 都会触发一次视图写入。
 */
const UNAVAILABLE_STATUS_ICON = <Caution theme='outline' size='14' className='flex-shrink-0' />;

export const toAionRoots = (
  entries: ProjectEntryDto[],
  opts: { workspacePeId?: string } = {}
): FileTreeRoot<string>[] =>
  entries.map(entryToRootRef).map((root) => {
    const unavailable = root.runtimeStatus !== 'available';
    return {
      ref: peKey(root.pe_id, ''),
      name: root.title,
      meta: {
        unavailable,
        statusIcon: unavailable ? UNAVAILABLE_STATUS_ICON : undefined,
        removable: canRemoveRoot(root.role, root.pe_id, opts.workspacePeId),
      },
    };
  });
