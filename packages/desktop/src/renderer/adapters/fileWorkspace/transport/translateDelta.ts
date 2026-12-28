/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FileTreeDelta, FileTreeNode } from '@badouwork/file-workspace';

import type { Change, DirRef, EntryKind } from '../../../pages/conversation/explorer/explorerModel';
import { joinRel, peKey } from '../../../pages/conversation/explorer/explorerModel';

/**
 * 桌面后端推来的增量条目。
 *
 * `op` 是字符串而不是闭合联合 —— 后端可能送来**本构建还不认识**的 op，
 * 那正是这一层要拦住的东西（见 {@link warnUnknownDeltaOp}）。桌面的
 * `Change`（`explorerModel.ts`）是闭合联合，类型上表达不了「不认识」，
 * 但协议层的事实是：后端跑在前面，它随时可以加 op。
 */
export type DeltaChange = {
  op: string;
  name?: string;
  kind?: EntryKind;
  excluded?: boolean;
  from?: string;
  to?: string;
};

/** 编译期断言的类型助手：条件为假时直接报类型错。 */
export type AssertTrue<T extends true> = T;

/**
 * 编译期守住一条契约：桌面的 `Change`（闭合联合）必须能直接喂进
 * {@link translateDelta} —— 现有调用点（拿 `fs/delta` 的 `changes[]`）
 * 不用做任何转换。字段类型若变得不兼容（如 `kind` 换了枚举），
 * 这里会直接报类型错。
 */
export type ChangeFitsDeltaChange = AssertTrue<Change extends DeltaChange ? true : false>;

/**
 * 已报告过的 op。同一个 op 只说一次。
 *
 * 为什么只说一次：一个未知的 op 通常会**跟着这一批 delta 一直来**，
 * 一屏重复的同一行日志会被当成噪音跳过 —— 那根护栏就白设了。
 */
const reportedUnknownOps = new Set<string>();

/**
 * 说一次：这个 op 本构建处理不了，那条变化不会反映到树上。
 *
 * 照 `explorerModel.ts` 的 `warnUnknownDeltaOp` 语义（每个 op 只说一次），
 * 但**在 adapter 这一层重新实现**，因为换包之后桌面那根护栏会跟着
 * `applyDelta` 一起不再被调用 —— 包的 delta 是闭合联合类型，
 * 没有「未知 op」的概念，这条护栏会静默消失。
 *
 * 这根护栏不是形式主义：`modified` op 当初就是这样被漏掉，
 * 五个模块的工作量白费（见 `monitorTransport.ts` 的 `classifyDelta` 注释）。
 */
function warnUnknownDeltaOp(op: string): void {
  if (reportedUnknownOps.has(op)) return;
  reportedUnknownOps.add(op);
  console.warn(
    `[explorer] ignoring unknown fs/delta op "${op}" — this build does not handle it, so the change is not reflected. The frontend is behind the backend's protocol.`
  );
}

/** 已报告过的「op 认识但字段不全」的情况。 */
const reportedMalformedOps = new Set<string>();

/**
 * 说一次：op 认识，但这条变化缺少必需字段 —— 同样不能静默丢弃。
 */
function warnMalformedDeltaOp(op: string, missing: string): void {
  if (reportedMalformedOps.has(op)) return;
  reportedMalformedOps.add(op);
  console.warn(
    `[explorer] ignoring malformed fs/delta op "${op}" — missing "${missing}". The change is not reflected.`
  );
}

/**
 * 把桌面后端推来的增量（`fs/delta` 的 `changes[]`）翻译成包的
 * `FileTreeDelta` 形状。
 *
 * `target` 是被改动的**父目录**（`fs/delta` 的 `params.target`）。
 *
 * 身份沿用桌面的 `peKey`（`pe_id\0relative_path`）—— 包的字符串逻辑
 * （孤儿过滤按 `/` 分段、子树迁移按前缀）对字符串 ref 才生效。
 *
 * 认识的 op 逐条翻译；**不认识的 op 只警告一次并忽略**（不抛错，
 * 好让更新的后端继续工作 —— 但要让漂移说出来，见 {@link warnUnknownDeltaOp}）。
 */
export const translateDelta = (target: DirRef, changes: readonly DeltaChange[]): FileTreeDelta<string>[] => {
  const parent = peKey(target.pe_id, target.relative_path);
  const childKey = (name: string): string => peKey(target.pe_id, joinRel(target.relative_path, name));
  const out: FileTreeDelta<string>[] = [];

  for (const change of changes) {
    switch (change.op) {
      case 'added': {
        if (!change.name) {
          warnMalformedDeltaOp(change.op, 'name');
          break;
        }
        const isDir = change.kind === 'dir';
        const node: FileTreeNode<string> = {
          ref: childKey(change.name),
          name: change.name,
          // 桌面按 `isLeaf = !isDir` 投影 —— symlink 与文件同组，
          // 所以这里 symlink 落成 'file'。
          kind: isDir ? 'dir' : 'file',
          // childrenLoaded 的语义是「**这个节点的子节点是否已取回**」，
          // 不是「它是不是目录」：
          // 新增的文件没有子节点可言（叶子）→ true；
          // 新增的目录子节点**还没取回** → false。
          childrenLoaded: !isDir,
        };
        if (change.excluded) node.excluded = true;
        out.push({ type: 'add', parent, node });
        break;
      }
      case 'removed': {
        if (!change.name) {
          warnMalformedDeltaOp(change.op, 'name');
          break;
        }
        out.push({ type: 'remove', parent, ref: childKey(change.name) });
        break;
      }
      case 'renamed': {
        if (!change.from || !change.to) {
          warnMalformedDeltaOp(change.op, change.from ? 'to' : 'from');
          break;
        }
        out.push({
          type: 'rename',
          parent,
          ref: childKey(change.from),
          name: change.to,
          newRef: childKey(change.to),
        });
        break;
      }
      case 'modified': {
        if (!change.name) {
          warnMalformedDeltaOp(change.op, 'name');
          break;
        }
        out.push({ type: 'modified', parent, ref: childKey(change.name) });
        break;
      }
      default:
        warnUnknownDeltaOp(change.op);
        break;
    }
  }

  return out;
};
