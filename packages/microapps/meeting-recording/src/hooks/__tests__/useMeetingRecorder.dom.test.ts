/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * useMeetingRecorder —— 录音停止后的上传流程。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const createRecording = vi.fn();
const uploadChunk = vi.fn();
const transcribeRecording = vi.fn();

vi.mock('../../api/recordings', () => ({
  createRecording: (...args: unknown[]) => createRecording(...args),
  uploadChunk: (...args: unknown[]) => uploadChunk(...args),
  transcribeRecording: (...args: unknown[]) => transcribeRecording(...args),
}));

vi.mock('../useRecordingName', () => ({
  useRecordingName: () => ({ buildDefaultName: () => '录音 · 默认名' }),
}));

// MediaRecorder 的最小假实现。
class FakeMediaRecorder {
  static isTypeSupported = () => true;
  mimeType = 'audio/webm;codecs=opus';
  state = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  addEventListener = vi.fn();
  stop = vi.fn(() => {
    this.state = 'inactive';
    // 触发一次 dataavailable —— 模拟 stop 期间的尾片。
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])], { type: this.mimeType }) });
    this.addEventListener.mock.calls.forEach(([type, handler]) => {
      if (type === 'stop') handler();
    });
  });
  start = vi.fn(() => {
    this.state = 'recording';
  });
}

describe('useMeetingRecorder', () => {
  let stream: MediaStream;

  beforeEach(() => {
    createRecording.mockReset();
    uploadChunk.mockReset();
    transcribeRecording.mockReset();
    createRecording.mockResolvedValue('mr_1');
    uploadChunk.mockResolvedValue(undefined);
    transcribeRecording.mockResolvedValue(undefined);

    stream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('上传每一片并触发转写', async () => {
    const { useMeetingRecorder } = await import('../useMeetingRecorder');
    const { result } = renderHook(() => useMeetingRecorder());

    await act(async () => {
      await result.current.start({ name: '周会' });
    });
    expect(result.current.status).toBe('recording');

    await act(async () => {
      await result.current.stop();
    });

    await waitFor(() => {
      expect(createRecording).toHaveBeenCalledTimes(1);
    });
    expect(createRecording).toHaveBeenCalledWith({
      name: '周会',
      mimeType: 'audio/webm;codecs=opus',
      durationMs: expect.any(Number),
    });
    expect(uploadChunk).toHaveBeenCalledTimes(1);
    expect(uploadChunk.mock.calls[0][0]).toBe('mr_1');
    expect(uploadChunk.mock.calls[0][1]).toBe(0);
    expect(uploadChunk.mock.calls[0][2]).toBeInstanceOf(Blob);
    expect(transcribeRecording).toHaveBeenCalledWith('mr_1');
  });

  it('上传失败时进入 error 状态', async () => {
    uploadChunk.mockRejectedValue(new Error('boom'));
    const { useMeetingRecorder } = await import('../useMeetingRecorder');
    const { result } = renderHook(() => useMeetingRecorder());

    await act(async () => {
      await result.current.start({ name: 'n' });
    });
    await act(async () => {
      await result.current.stop();
    });

    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(result.current.errorCode).toBe('save-failed');
  });
});
