/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 转写进度轮询。
 *
 * 后端的转写是后台任务，没有推送通道 —— 前端对**还有 pending 切片**的录音
 * 定期拉一次 `GET /api/meeting-recordings/{id}`。全部切片转写完成（或失败）
 * 后停止轮询。
 */
import { useEffect, useRef } from 'react';
import { getRecording } from '../api/recordings';
import type { MeetingRecording } from '@common/types/meetingRecording';

/** 轮询间隔（毫秒）。 */
export const POLL_INTERVAL_MS = 2000;

/** 一条录音是否还有未完成的切片。 */
export const hasUnfinishedChunks = (recording: MeetingRecording): boolean =>
  recording.chunks.some((c) => c.status === 'pending');

/**
 * 对未完成转写的录音轮询。
 *
 * @param recordings  当前列表
 * @param onUpdate   某条录音的转写进度更新时回调
 */
export const useRecordingPolling = (
  recordings: MeetingRecording[],
  onUpdate: (recording: MeetingRecording) => void
): void => {
  // 用 ref 存回调，避免每次渲染都重建定时器。
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  // 需要轮询的 id 列表 —— 依赖它判断要不要重启定时器。
  const pendingIds = recordings
    .filter(hasUnfinishedChunks)
    .map((r) => r.id)
    .join(',');

  useEffect(() => {
    if (!pendingIds) return;

    const ids = pendingIds.split(',');
    let cancelled = false;

    const timer = setInterval(() => {
      for (const id of ids) {
        if (cancelled) return;
        void getRecording(id)
          .then((fresh) => {
            if (!cancelled) onUpdateRef.current(fresh);
          })
          .catch(() => {
            // 单次轮询失败不打断整个轮询循环 —— 下一轮再试。
          });
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pendingIds]);
};
