/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 会议录音 API 层 —— 数据通道必须是宿主的 bridge,不是微应用自己 fetch。
 *
 * 回归背景:微应用 bundle 里带的是**自己那份** httpBridge 模块副本,
 * `currentBackendPort` 恒为 0;qiankun 沙箱下又读不到 `window.__backendPort`,
 * `getBaseUrl()` 于是返回 `''`,请求打到 Vite dev server 上 404。表现是
 * 「记录建成了、切片一片都没上传」,后端日志里连 PUT 都没有。
 *
 * 这些测试守住「音频字节不自己发」这条不变量。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

const bridgeMocks = vi.hoisted(() => ({
  uploadChunk: vi.fn(),
  chunkBytes: vi.fn(),
}));

vi.mock('../../__qiankun__/ipc', () => ({
  ipcBridge: {
    get meetingRecording() {
      return {
        uploadChunk: { invoke: bridgeMocks.uploadChunk },
        chunkBytes: { invoke: bridgeMocks.chunkBytes },
      };
    },
  },
}));

import { fetchChunkBytes, uploadChunk } from '../recordings';

describe('meeting-recording api', () => {
  let fetchSpy: Mock<() => void>;
  let xhrSpy: Mock<() => void>;

  beforeEach(() => {
    bridgeMocks.uploadChunk.mockReset();
    bridgeMocks.chunkBytes.mockReset();
    bridgeMocks.uploadChunk.mockResolvedValue({
      index: 0,
      durationMs: 0,
      status: 'pending',
      transcription: '',
    });

    fetchSpy = vi.fn();
    xhrSpy = vi.fn();
    // 只关心「有没有人 new 出 XHR」—— 所以桩件只需可被 `new`，不模拟真实 XHR。
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', function XhrStub(this: unknown) {
      xhrSpy();
    });
  });

  describe('uploadChunk', () => {
    it('把音频交给宿主的 uploadChunk', async () => {
      const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' });

      await uploadChunk('mr_1', 2, blob);

      expect(bridgeMocks.uploadChunk).toHaveBeenCalledWith({ recordingId: 'mr_1', chunkIndex: 2, blob });
    });

    it('不自己发请求', async () => {
      await uploadChunk('mr_1', 0, new Blob([new Uint8Array([1])]));

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhrSpy).not.toHaveBeenCalled();
    });

    it('宿主拒绝上传时把错误抛给调用方', async () => {
      bridgeMocks.uploadChunk.mockRejectedValue(new Error('UPLOAD_FAILED:409'));

      await expect(uploadChunk('mr_1', 0, new Blob([new Uint8Array([1])]))).rejects.toThrow('UPLOAD_FAILED:409');
    });
  });

  describe('fetchChunkBytes', () => {
    it('返回音频字节与它的 MIME', async () => {
      const blob = new Blob([new Uint8Array([1, 2])], { type: 'audio/webm' });
      bridgeMocks.chunkBytes.mockResolvedValue(blob);

      const result = await fetchChunkBytes('mr_1', 0);

      expect(bridgeMocks.chunkBytes).toHaveBeenCalledWith({ id: 'mr_1', chunkIndex: 0 });
      expect(result.bytes).toBe(blob);
      expect(result.mimeType).toBe('audio/webm');
    });

    it('字节没有 MIME 时回退到 audio/webm', async () => {
      bridgeMocks.chunkBytes.mockResolvedValue(new Blob([new Uint8Array([1])]));

      const result = await fetchChunkBytes('mr_1', 0);

      expect(result.mimeType).toBe('audio/webm');
    });

    it('不自己发请求', async () => {
      bridgeMocks.chunkBytes.mockResolvedValue(new Blob([new Uint8Array([1])]));

      await fetchChunkBytes('mr_1', 0);

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhrSpy).not.toHaveBeenCalled();
    });
  });
});
