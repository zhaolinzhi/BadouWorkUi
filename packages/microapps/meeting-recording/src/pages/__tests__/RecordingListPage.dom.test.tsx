/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
// jest-dom 的可见性断言（toBeVisible）—— 类型增强随这条 import 生效。
import '@testing-library/jest-dom/vitest';

/**
 * `t` 必须稳定引用:页面里的 `refresh` 以 `t` 为依赖,`t` 每次渲染都换新的话
 * `refresh` 也会换新 → useEffect 反复触发 → 列表被反复重置。
 */
const i18nMocks = vi.hoisted(() => ({
  t: (k: string, opts?: Record<string, unknown>) => (typeof opts?.defaultValue === 'string' ? opts.defaultValue : k),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    // 有 defaultValue 就用它,没有就返回 key —— 与 react-i18next 未初始化时的行为一致。
    t: i18nMocks.t,
  }),
}));

const ipcMocks = vi.hoisted(() => ({
  listMock: vi.fn(async () => [] as unknown[]),
  /** 「是否已确认过设置」的读值 —— 各用例改它来模拟首次 / 非首次。 */
  settingsConfirmedMock: vi.fn(async () => false),
  setSettingsConfirmedMock: vi.fn(async () => {}),
}));

/** 录音机 mock —— `start` 必须跨渲染稳定，否则断言不到调用。 */
const recorderMocks = vi.hoisted(() => ({
  start: vi.fn(async (_options?: { name?: string }) => {}),
}));

vi.mock('../../__qiankun__/ipc', () => ({
  ipcBridge: {
    get meetingRecording() {
      return {
        list: { invoke: ipcMocks.listMock },
        chunkTranscribed: { on: () => () => {} },
      };
    },
    get localAsr() {
      return {
        getSettingsConfirmed: { invoke: ipcMocks.settingsConfirmedMock },
        setSettingsConfirmed: { invoke: ipcMocks.setSettingsConfirmedMock },
      };
    },
  },
}));

vi.mock('../../hooks/useMeetingRecorder', () => ({
  useMeetingRecorder: () => ({
    status: 'idle' as const,
    durationMs: 0,
    errorCode: undefined,
    start: recorderMocks.start,
    stop: vi.fn(async () => undefined),
    reset: vi.fn(),
  }),
}));

// 弹窗内部会读本地转写配置 / 模型清单（走真实 IPC）—— 页面级测试只关心
// 「谁触发弹窗、确认时开不开录」，这里把数据源换成静态值，避免依赖 IPC 注入。
vi.mock('../../hooks/useLocalAsrSettings', () => ({
  useLocalAsrSettings: () => ({
    config: { engine: 'remote' },
    catalog: { runtimes: [], models: [] },
    progress: {},
    loading: false,
    error: null,
    runtimeReady: false,
    updateConfig: vi.fn(async () => {}),
    startModelDownload: vi.fn(async () => {}),
    startRuntimeDownload: vi.fn(async () => {}),
  }),
}));

import RecordingListPage from '../RecordingListPage';
import type { MeetingRecording } from '@common/types/meetingRecording';

const recording = (id: string, name: string, transcription = ''): MeetingRecording =>
  ({
    id,
    name,
    createdAt: Date.now(),
    mimeType: 'audio/webm',
    durationMs: 60000,
    chunks: [{ index: 0, durationMs: 60000, audioUrl: '/tmp/x.webm', transcription, status: 'pending' }],
  }) as unknown as MeetingRecording;

describe('RecordingListPage', () => {
  beforeEach(() => {
    // mockResolvedValue 会跨用例留存 —— 每个用例前恢复默认值。
    ipcMocks.settingsConfirmedMock.mockReset().mockResolvedValue(false);
    ipcMocks.setSettingsConfirmedMock.mockReset().mockResolvedValue(undefined);
    recorderMocks.start.mockReset().mockResolvedValue(undefined);
  });

  it('一条录音都没有时,换成设计稿的空态版式', async () => {
    ipcMocks.listMock.mockResolvedValue([]);
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByTestId('recording-empty-state')).toBeTruthy());
    expect(screen.getByText('录音')).toBeTruthy();
    // 空态屏的副标题与列表屏不是同一句
    expect(screen.getByText('录下讨论，整理成纪要，也可以继续向 AI 提问')).toBeTruthy();
    expect(screen.getByText('还没有录音')).toBeTruthy();
    expect(screen.getByText('点击开始，自动转写并整理纪要')).toBeTruthy();
    expect(screen.getByRole('button', { name: '开始录音' })).toBeTruthy();
    // 空态屏没有工具行、表格与底栏
    expect(screen.queryByTestId('empty-state')).toBeNull();
    expect(screen.queryByTestId('recording-search')).toBeNull();
  });

  it('空态里的「导入已有音频」置灰,「录音设置」可点开弹窗', async () => {
    ipcMocks.listMock.mockResolvedValue([]);
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByTestId('recording-empty-state')).toBeTruthy());
    expect((screen.getByRole('button', { name: '导入已有音频' }) as HTMLButtonElement).disabled).toBe(true);
    const settingsButton = screen.getByRole('button', { name: '录音设置' }) as HTMLButtonElement;
    expect(settingsButton.disabled).toBe(false);
    fireEvent.click(settingsButton);
    // 空态的「录音设置」链接开的是**转写设置**形态（只改设置，不开录）。
    await waitFor(() => expect(screen.getByText('选择转写引擎与模型，改动即时生效。')).toBeTruthy());
  });

  it('首次点「开始录音」先开设置弹窗,确认后按弹窗里的名字开录', async () => {
    ipcMocks.listMock.mockResolvedValue([]);
    ipcMocks.settingsConfirmedMock.mockResolvedValue(false);
    recorderMocks.start.mockClear();
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByTestId('recording-empty-state')).toBeTruthy());
    // 等「已确认过」的读值落地 —— 否则点按钮时状态还没定。
    await waitFor(() => expect(ipcMocks.settingsConfirmedMock).toHaveBeenCalled());

    // 点主按钮 → 弹窗（不是直接开录）
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }));
    await waitFor(() => expect(screen.getByText('按需调整声音来源，确认后开始录音。')).toBeTruthy());
    expect(recorderMocks.start).not.toHaveBeenCalled();

    // 展开「更多设置」改名字 → 确认 → 按这个名字开录
    fireEvent.click(screen.getByRole('button', { name: '更多设置' }));
    fireEvent.change(screen.getByLabelText('录音名称（选填）'), { target: { value: '周会录音' } });
    fireEvent.click(screen.getByTestId('recording-settings-start'));
    await waitFor(() => expect(recorderMocks.start).toHaveBeenCalledWith({ name: '周会录音' }));
    // 确认过设置 → 标记被写回
    await waitFor(() => expect(ipcMocks.setSettingsConfirmedMock).toHaveBeenCalledWith(true));
  });

  it('已经确认过设置后,点「开始录音」直接开录,不再弹窗', async () => {
    ipcMocks.listMock.mockResolvedValue([recording('rec-1', '周会')]);
    ipcMocks.settingsConfirmedMock.mockResolvedValue(true);
    recorderMocks.start.mockClear();
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
    await waitFor(() => expect(ipcMocks.settingsConfirmedMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '开始录音' }));
    await waitFor(() => expect(recorderMocks.start).toHaveBeenCalled());
    // 没弹窗 —— 但弹窗组件常驻,断言的是「不可见」
    expect(screen.queryByText('按需调整声音来源，确认后开始录音。')).toBeNull();
  });

  it('录音按钮旁的设置按钮开的是转写设置弹窗,确认只保存不开录', async () => {
    ipcMocks.listMock.mockResolvedValue([recording('rec-1', '周会')]);
    ipcMocks.settingsConfirmedMock.mockResolvedValue(true);
    recorderMocks.start.mockClear();
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());

    fireEvent.click(screen.getByTestId('recorder-settings-button'));
    await waitFor(() => expect(screen.getByText('选择转写引擎与模型，改动即时生效。')).toBeVisible());
    // 转写设置形态不显示录音来源与「更多设置」
    expect(screen.queryByText('录音来源（可多选）')).toBeNull();

    fireEvent.click(screen.getByTestId('recording-settings-start'));
    // Arco 关窗后 DOM 仍在（只是不可见）—— 所以断言的是「不可见」而不是「不存在」
    await waitFor(() => expect(screen.getByText('选择转写引擎与模型，改动即时生效。')).not.toBeVisible());
    expect(recorderMocks.start).not.toHaveBeenCalled();
  });

  it('tab 上显示录音条数,底栏显示同步状态', async () => {
    ipcMocks.listMock.mockResolvedValue([recording('rec-1', '周会')]);
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
    expect(screen.getByText('全部录音 1')).toBeTruthy();
    expect(screen.getByText('1 条录音 · 已同步')).toBeTruthy();
  });

  it('搜索框按标题过滤列表', async () => {
    ipcMocks.listMock.mockResolvedValue([recording('rec-1', '周会'), recording('rec-2', '客户访谈')]);
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '客户' } });
    expect(screen.queryByText('周会')).toBeNull();
    expect(screen.getByText('客户访谈')).toBeTruthy();
  });

  it('搜索没匹配上时,表头保留,下面换成设计稿的空结果态', async () => {
    ipcMocks.listMock.mockResolvedValue([recording('rec-1', '周会')]);
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '客户回访' } });

    // 录音行没了,但表头还在 —— 设计稿的空结果态是「表头 + 下面的空态块」
    expect(screen.queryByText('周会')).toBeNull();
    expect(screen.getByText('录音名称')).toBeTruthy();

    expect(screen.getByTestId('recording-no-results')).toBeTruthy();
    expect(screen.getByText('没有找到相关录音')).toBeTruthy();
    // 说明句里带上了用户搜的关键词
    expect(screen.getByText('未找到与“客户回访”匹配的标题或转写内容')).toBeTruthy();
    expect(screen.getByTestId('recording-clear-search')).toBeTruthy();
  });

  it('有查询时搜索框旁出现清除按钮,点它把关键词清空', async () => {
    ipcMocks.listMock.mockResolvedValue([recording('rec-1', '周会')]);
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());

    // 没有查询 → 没有清除按钮
    expect(screen.queryByTestId('recording-search-clear')).toBeNull();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '客户回访' } });
    const clearButton = screen.getByTestId('recording-search-clear');
    expect(clearButton.getAttribute('aria-label')).toBe('清除录音搜索');

    fireEvent.click(clearButton);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('recording-no-results')).toBeNull();
  });

  it('空结果块里的「清空搜索」也能把关键词清空', async () => {
    ipcMocks.listMock.mockResolvedValue([recording('rec-1', '周会')]);
    render(<RecordingListPage />);
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '客户回访' } });
    fireEvent.click(screen.getByTestId('recording-clear-search'));
    await waitFor(() => expect(screen.getByText('周会')).toBeTruthy());
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  });
});
