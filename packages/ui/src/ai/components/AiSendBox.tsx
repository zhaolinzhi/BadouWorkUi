/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 输入框外壳 —— 文本域 + 工具条 + 发送 / 停止键。
 *
 * **只做外壳**：模型选择器之类的工具由调用方通过 `toolbar` slot 传进来，
 * 发送之后要不要清空、要不要排队，全由调用方决定 —— 共享层不认这些语义。
 *
 * 两个应用的行为差异用 prop 调，不用各自的实现：
 *
 * - **回车 vs 换行**：`newlineKeys` 列出「按下这些修饰键 + 回车 = 换行」。
 *   KB 只用 `shift`（默认），desktop 用 `alt/ctrl/meta/shift`。
 * - **发送 vs 停止**：生成中显示停止键，否则显示发送键。
 *
 * **零面向用户的文案**：placeholder、按钮的无障碍名称都由调用方传入
 * （共享层不在 shell 的 i18n 词条体系里，硬编码会违反项目规则）。
 */

import { Button, Input } from '@arco-design/web-react';
import React from 'react';

import AppIcon from '../../components/AppIcon';

/** 修饰键名 —— 「按下这些键 + 回车 = 换行」。 */
export type AiSendBoxNewlineKey = 'shift' | 'alt' | 'ctrl' | 'meta';

export type AiSendBoxProps = {
  /** 输入框内容。 */
  value: string;
  /** 内容变化。 */
  onChange: (value: string) => void;
  /** 发送（问题为空时不发）。 */
  onSend: () => void;
  /** 停止生成。 */
  onStop?: () => void;
  /** 是否正在生成 —— 决定显示发送键还是停止键。 */
  streaming?: boolean;
  /** 工具条插槽 —— 模型选择器等由调用方传入。 */
  toolbar?: React.ReactNode;
  /** 输入框占位文案 —— 由调用方用 i18n 算好。 */
  placeholder?: string;
  /** 发送键禁用。 */
  sendDisabled?: boolean;
  /** 外层容器 className。 */
  className?: string;
  /** 输入框的 className。 */
  inputClassName?: string;
  /** 发送键 / 停止键的 className。 */
  actionClassName?: string;
  /**
   * 「这些修饰键 + 回车 = 换行」——
   * 默认只把 `shift` 当换行键（KB 的行为）；
   * desktop 传 `['alt', 'ctrl', 'meta', 'shift']`。
   */
  newlineKeys?: AiSendBoxNewlineKey[];
  /**
   * 发送键的无障碍名称（必填）—— 由调用方用 i18n 算好。
   *
   * 两个键都只有图标没有文字，`aria-label` 是它们唯一的可访问名称 ——
   * 缺了它读屏软件只能念出「按钮」。共享层不带文案，所以由调用方给。
   */
  sendAriaLabel: string;
  /** 停止键的无障碍名称（必填）—— 同上。 */
  stopAriaLabel: string;
  /** 发送键图标 —— 默认是向上的箭头。 */
  sendIcon?: React.ReactNode;
  /** 停止键图标 —— 默认是一个居中的方块。 */
  stopIcon?: React.ReactNode;
};

const DEFAULT_NEWLINE_KEYS: AiSendBoxNewlineKey[] = ['shift'];

export const AiSendBox: React.FC<AiSendBoxProps> = ({
  value,
  onChange,
  onSend,
  onStop,
  streaming = false,
  toolbar,
  placeholder,
  sendDisabled = false,
  className,
  inputClassName,
  actionClassName,
  newlineKeys = DEFAULT_NEWLINE_KEYS,
  sendAriaLabel,
  stopAriaLabel,
  sendIcon,
  stopIcon,
}) => {
  const canSend = !sendDisabled && value.trim().length > 0;

  const handleSend = (): void => {
    // 问题为空不发 —— 与「发送键禁用」保持同一个判据。
    if (!canSend) return;
    onSend();
  };

  /**
   * 回车 —— 要发还是换行，取决于修饰键。
   *
   * Arco 的 `onPressEnter` **不看 `e.key`**，只认 `keyCode`（13）；
   * 事件本身带 `shiftKey` / `altKey` 等修饰键信息，直接读即可。
   *
   * 换行时**不** `preventDefault` —— 让文本域自己插入换行；
   * 发送时 `preventDefault`，否则回车会同时插入一个换行。
   */
  const handlePressEnter = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    const isNewline = newlineKeys.some((key) => event[`${key}Key`]);
    if (isNewline) return;
    event.preventDefault();
    handleSend();
  };

  return (
    <div className={className}>
      <Input.TextArea
        className={inputClassName}
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        onPressEnter={handlePressEnter}
        data-testid='ai-send-box-input'
      />
      {toolbar ? (
        <div className='ai-send-box-toolbar' data-testid='ai-send-box-toolbar'>
          {toolbar}
        </div>
      ) : null}
      {streaming ? (
        <Button
          shape='circle'
          type='secondary'
          className={actionClassName}
          aria-label={stopAriaLabel}
          // 默认是一个居中的方块 —— 颜色继承按钮的文字色（`currentColor`），不硬编码色值。
          icon={stopIcon ?? <span className='inline-block w-8px h-8px bg-current rd-1px' aria-hidden='true' />}
          onClick={onStop}
          data-testid='ai-send-box-stop'
        />
      ) : (
        <Button
          shape='circle'
          type='primary'
          className={actionClassName}
          aria-label={sendAriaLabel}
          disabled={!canSend}
          icon={sendIcon ?? <AppIcon name='arrow-up' size={16} />}
          onClick={handleSend}
          data-testid='ai-send-box-send'
        />
      )}
    </div>
  );
};

export default AiSendBox;
