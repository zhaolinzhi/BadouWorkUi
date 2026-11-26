/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 「AI 帮写」面板的结构与行为测试。
 *
 * 面板目前是**静态骨架**（AI 还没接后端），所以锁的是：
 *   1. 头部、三个能力 tab、结果区、输入区的结构与设计稿一致；
 *   2. 还没接上的交互（能力 tab、模型选择器、四个结果操作、发送键）全是禁用态；
 *   3. 「收起」按钮回调 onClose。
 *
 * i18n mock 直接返回 **key**（不是 defaultValue）—— 这样断言锁的是「用了哪个词条」，
 * 而不是某个语言的兜底文案；组件以后改文案不会连带把测试改红。
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty' as const, init: () => {} },
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (k: string) => k,
  }),
}));

import AiWritePanel from '../AiWritePanel';

describe('AI 帮写面板', () => {
  it('渲染头部、三个能力 tab 与结果区', () => {
    render(<AiWritePanel onClose={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'settings.notesAiWrite' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabPolish' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabExpand' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabSummarize' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'settings.notesAiWriteResultTitle' })).toBeTruthy();
    expect(screen.getByText('settings.notesAiWriteDescription')).toBeTruthy();
  });

  it('第一个能力 tab 是选中态', () => {
    render(<AiWritePanel onClose={vi.fn()} />);

    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabPolish' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabExpand' })).toHaveAttribute(
      'aria-selected',
      'false'
    );
  });

  it('还没接上的交互全是禁用态', () => {
    render(<AiWritePanel onClose={vi.fn()} />);

    expect(screen.getByRole('tab', { name: 'settings.notesAiWriteTabPolish' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteCopy' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteRegenerate' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteReplace' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteInsert' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteSend' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'settings.notesAiWriteDefaultModel' })).toBeDisabled();
  });

  it('「收起」按钮回调 onClose', () => {
    const onClose = vi.fn();
    render(<AiWritePanel onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'settings.notesAiWriteCollapse' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
