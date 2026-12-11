/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const getRecording = vi.fn();

vi.mock('../../api/recordings', () => ({
  getRecording: (...args: unknown[]) => getRecording(...args),
}));

const pending = (id: string) => ({
  id,
  name: 'n',
  createdAt: 0,
  updatedAt: 0,
  mimeType: 'audio/webm',
  durationMs: 0,
  chunks: [{ index: 0, durationMs: 0, status: 'pending' as const, transcription: '' }],
});

const done = (id: string) => ({
  id,
  name: 'n',
  createdAt: 0,
  updatedAt: 0,
  mimeType: 'audio/webm',
  durationMs: 0,
  chunks: [{ index: 0, durationMs: 0, status: 'transcribed' as const, transcription: '你好' }],
});

describe('useRecordingPolling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getRecording.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('对有 pending 切片的录音轮询', async () => {
    const { useRecordingPolling } = await import('../useRecordingPolling');
    const onUpdate = vi.fn();
    getRecording.mockResolvedValue(done('mr_1'));

    renderHook(() => useRecordingPolling([pending('mr_1')], onUpdate));

    await vi.advanceTimersByTimeAsync(2000);
    expect(getRecording).toHaveBeenCalledWith('mr_1');
    expect(onUpdate).toHaveBeenCalled();
  });

  it('全部切片完成后不再轮询', async () => {
    const { useRecordingPolling } = await import('../useRecordingPolling');
    const onUpdate = vi.fn();
    getRecording.mockResolvedValue(done('mr_1'));

    renderHook(() => useRecordingPolling([done('mr_1')], onUpdate));

    await vi.advanceTimersByTimeAsync(5000);
    expect(getRecording).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('轮询失败不抛异常', async () => {
    const { useRecordingPolling } = await import('../useRecordingPolling');
    const onUpdate = vi.fn();
    getRecording.mockRejectedValue(new Error('network'));

    renderHook(() => useRecordingPolling([pending('mr_1')], onUpdate));

    await vi.advanceTimersByTimeAsync(2000);
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
