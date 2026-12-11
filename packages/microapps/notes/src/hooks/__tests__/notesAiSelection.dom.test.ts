/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 「AI 帮写」选区快照的存活判据 —— 见 notesAiSelection.ts 的 isSelectionSnapshotAlive。
 */

/**
 * 选区快照的「存活」判据。
 *
 * Range 是 clone 出来的**快照**，不会跟着 DOM 走：内容被删掉之后它仍然指着
 * 那个节点（Vditor 常常只改节点的 data、不换节点），只是那儿的文本已经不是
 * 当初引用的那段了 —— 于是「替换选中内容」会替换掉**残留的别的文字**。
 *
 * 真机量测（Playwright 驱动真实 Vditor）：
 *   删除后 selectionchange 上报空选区的那一刻，
 *   range.startContainer.isConnected === true（还连着文档！判不出来），
 *   但 range.toString() !== 快照文本 —— 这才是真正的判据。
 */
import { describe, expect, it } from 'vitest';

import { isSelectionSnapshotAlive } from '../notesAiSelection';

/**
 * 选区快照的「存活」判据。
 *
 * Range 是 clone 出来的**快照**，不会跟着 DOM 走：内容被删掉之后它仍然指着
 * 那个节点（Vditor 常常只改节点的 data、不换节点），只是那儿的文本已经不是
 * 当初引用的那段了 —— 于是「替换选中内容」会替换掉**残留的别的文字**。
 *
 * 真机量测（Playwright 驱动真实 Vditor）：
 *   删除后 selectionchange 上报空选区的那一刻，
 *   range.startContainer.isConnected === true（还连着文档！判不出来），
 *   但 range.toString() !== 快照文本 —— 这才是真正的判据。
 */
describe('选区快照存活判据', () => {
  /** 造一个选中了 textNode 前 len 个字符的快照。 */
  const makeSnapshot = (text: string, len: number) => {
    const host = document.createElement('div');
    const textNode = document.createTextNode(text);
    host.appendChild(textNode);
    document.body.appendChild(host);
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, len);
    return { text: text.slice(0, len), range };
  };

  it('内容还在 —— 快照有效', () => {
    const snapshot = makeSnapshot('被选中的文字还在', 6);
    expect(isSelectionSnapshotAlive(snapshot)).toBe(true);
  });

  it('选中的内容被删掉了 —— 快照失效', () => {
    const snapshot = makeSnapshot('被选中的文字被删了', 6);
    // 只改文本节点的数据，节点本身还在（真机就是这种情况）
    snapshot.range.startContainer.textContent = '被选中的文字被删了';

    expect(isSelectionSnapshotAlive(snapshot)).toBe(false);
  });

  it('选中的节点整个被移除 —— 快照失效', () => {
    const snapshot = makeSnapshot('被选中的文字', 6);
    snapshot.range.startContainer.parentElement?.remove();

    expect(isSelectionSnapshotAlive(snapshot)).toBe(false);
  });

  it('没有 range（刷新恢复的历史轮次）—— 位置拿不回，但引用文本仍然有效', () => {
    // 后端不存 Range，恢复的历史轮次引用原文还在 —— 引用框该照常显示，
    // 只是「替换选中内容」不可用（那一层由调用方按 range 是否存在决定）。
    expect(isSelectionSnapshotAlive({ text: '被选中的文字' })).toBe(true);
    expect(isSelectionSnapshotAlive({ text: '被选中的文字', range: null })).toBe(true);
  });

  it('空快照 / 空选择 —— 快照失效', () => {
    expect(isSelectionSnapshotAlive(null)).toBe(false);
    expect(isSelectionSnapshotAlive(undefined)).toBe(false);
  });
});
