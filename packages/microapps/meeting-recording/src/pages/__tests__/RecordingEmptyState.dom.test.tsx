/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) => (typeof opts?.defaultValue === 'string' ? opts.defaultValue : k),
  }),
}));

vi.mock('../../hooks/useRecordingName', () => ({
  useRecordingName: () => ({
    buildDefaultName: () => '录音 · 10月26日 10:24',
  }),
}));

import RecordingEmptyState from '../RecordingEmptyState';
import type { MeetingRecorder } from '../../components/RecorderPanel';

/**
 * 「录音设置」链接的弹窗由**页面**持有（`RecordingListPage`），空态只负责触发 ——
 * 完整的「开弹窗 → 改名字 → 开始录音」链路在 `RecordingListPage.dom.test.tsx` 里测。
 */

const createRecorder = (overrides: Partial<MeetingRecorder> = {}): MeetingRecorder =>
  ({
    status: 'idle',
    durationMs: 0,
    errorCode: undefined,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => undefined),
    reset: vi.fn(),
    ...overrides,
  }) as MeetingRecorder;

describe('RecordingEmptyState', () => {
  it('渲染标题、描述与默认输入提示', () => {
    render(<RecordingEmptyState recorder={createRecorder()} />);
    expect(screen.getByText('还没有录音')).toBeTruthy();
    expect(screen.getByText('点击开始，自动转写并整理纪要')).toBeTruthy();
    expect(screen.getByText('默认麦克风 · 中文普通话')).toBeTruthy();
  });

  it('「导入已有音频」尚未上线,置灰不可点', () => {
    render(<RecordingEmptyState recorder={createRecorder()} />);
    expect((screen.getByRole('button', { name: '导入已有音频' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('「开始录音」是可用的录音入口', () => {
    render(<RecordingEmptyState recorder={createRecorder()} />);
    expect((screen.getByRole('button', { name: '开始录音' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('「录音设置」把请求抛给页面 —— 弹窗由页面持有', () => {
    const onRequestSettings = vi.fn();
    render(<RecordingEmptyState recorder={createRecorder()} onRequestSettings={onRequestSettings} />);

    const settingsButton = screen.getByRole('button', { name: '录音设置' }) as HTMLButtonElement;
    expect(settingsButton.disabled).toBe(false);
    fireEvent.click(settingsButton);

    expect(onRequestSettings).toHaveBeenCalledTimes(1);
  });
});
