/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { AppIcon } from '@aionui/ui';
import { Button, Spin } from '@arco-design/web-react';
import type { useMeetingRecorder } from '../hooks/useMeetingRecorder';
import type { MeetingRecorderErrorCode } from '../hooks/useMeetingRecorder';
import styles from './RecorderPanel.module.css';

const formatMs = (ms: number): string => {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0');
  const s = (totalSeconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
};

const errorKey = (code: MeetingRecorderErrorCode): string => {
  switch (code) {
    case 'permission-denied':
      return 'permissionDenied';
    case 'no-device':
      return 'noDevice';
    case 'recording-unsupported':
      return 'recordingUnsupported';
    case 'save-failed':
      return 'saveFailed';
    case 'unknown':
    default:
      return 'unknown';
  }
};

/**
 * 错误码 → 英文兜底文案。
 *
 * 与 shell 的 `en-US/meeting-recording.json` 一致。standalone(没有 shell 的
 * i18n 实例)时 react-i18next 走 not-ready 分支,只认 `defaultValue` ——
 * 没有兜底的话页面上就是原始 key。
 */
const ERROR_TEXT: Record<MeetingRecorderErrorCode, string> = {
  'permission-denied': 'Microphone access denied',
  'no-device': 'No microphone detected',
  'recording-unsupported': 'Recording is not supported in this environment',
  'save-failed': 'Failed to save recording',
  unknown: 'Unknown error',
};

/**
 * 录音机状态 —— 由**页面**持有。
 *
 * 面板自己不创建录音机:录音设置弹窗的「开始录音」也要能开录,两处必须
 * 共用同一个实例,否则弹窗开了录、面板却还显示「开始录音」。
 */
export type MeetingRecorder = ReturnType<typeof useMeetingRecorder>;

interface RecorderPanelProps {
  /** 页面持有的录音机实例。 */
  recorder: MeetingRecorder;
  /** 录音停止并上传完成后回调 —— 页面用它刷新列表。 */
  onRecorded?: () => void;
  /**
   * 「开始录音」被点击时先走这里 —— 页面据此决定是直接开录还是先弹
   * 首次设置弹窗。不提供则直接开录（仅测试场景）。
   */
  onStartRequest?: () => void;
  /**
   * 提供时在录音按钮旁渲染「设置」按钮（转写引擎等），点击打开设置弹窗。
   * 空态屏不传 —— 那里已有底部的「录音设置」链接。
   */
  onOpenSettings?: () => void;
}

/**
 * 录音开关 —— 设计稿里是页头右上角的「开始录音」主按钮(36px 高、蓝底白字),
 * 录音中切成浅蓝底的「停止」,旁边跟一个计时。
 */
const RecorderPanel: React.FC<RecorderPanelProps> = ({ recorder, onRecorded, onStartRequest, onOpenSettings }) => {
  const { t } = useTranslation();
  const { status, durationMs, errorCode, start, stop } = recorder;

  const handleClick = async () => {
    if (status === 'idle' || status === 'error') {
      // 交给页面决策：首次录音先弹设置弹窗，之后直接开录。
      if (onStartRequest) {
        onStartRequest();
        return;
      }
      await start();
      return;
    }
    if (status === 'recording') {
      // `stop()` 只负责上传 + 触发转写,不再返回录音 —— 录音列表靠
      // `onRecorded`(页面上的 `refresh`)重新拉取。
      await stop();
      if (recorder.status !== 'error' && onRecorded) onRecorded();
    }
  };

  const isRecording = status === 'recording';
  const isBusy = status === 'requesting' || status === 'finalizing';
  const stopLabel = t('meeting-recording.stopRecording', { defaultValue: '停止' });
  const startLabel = t('meeting-recording.startRecording', { defaultValue: '开始录音' });
  const settingsLabel = t('meeting-recording.recordingSettings', { defaultValue: '录音设置' });

  return (
    <div className={styles.panel}>
      <Button
        className={isRecording ? styles.stopButton : styles.startButton}
        onClick={handleClick}
        disabled={isBusy}
        aria-label={isRecording ? stopLabel : startLabel}
      >
        {isBusy ? (
          <Spin size={16} />
        ) : (
          <>
            <AppIcon name={isRecording ? 'record' : 'microphone'} size={16} />
            {isRecording ? stopLabel : startLabel}
          </>
        )}
      </Button>
      {onOpenSettings ? (
        <Button
          className={styles.settingsButton}
          onClick={onOpenSettings}
          aria-label={settingsLabel}
          data-testid='recorder-settings-button'
        >
          <AppIcon name='setting' size={16} />
        </Button>
      ) : null}
      {isRecording || status === 'finalizing' ? (
        <span className={styles.timer} aria-live='polite'>
          {formatMs(durationMs)}
        </span>
      ) : null}
      {errorCode ? (
        <span className={styles.error} role='alert'>
          {t(`meeting-recording.errors.${errorKey(errorCode)}` as never, { defaultValue: ERROR_TEXT[errorCode] })}
        </span>
      ) : null}
    </div>
  );
};

export default RecorderPanel;
