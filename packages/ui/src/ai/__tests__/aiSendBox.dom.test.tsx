/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * `AiSendBox` —— 输入框外壳：回车发送 / 修饰键换行、发送键与停止键切换、工具条插槽。
 */
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AiSendBox } from '../components/AiSendBox';

const getInput = (): HTMLElement => screen.getByTestId('ai-send-box-input');

describe('AiSendBox', () => {
  it('回车发送', () => {
    const onSend = vi.fn();
    render(
      <AiSendBox
        value='你好'
        onChange={() => undefined}
        onSend={onSend}
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    // Arco 的 `onPressEnter` 只认 keyCode（13），不看 e.key。
    fireEvent.keyDown(getInput(), { key: 'Enter', keyCode: 13, which: 13 });

    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('Shift+回车换行 —— 不发送', () => {
    const onSend = vi.fn();
    render(
      <AiSendBox
        value='你好'
        onChange={() => undefined}
        onSend={onSend}
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    fireEvent.keyDown(getInput(), { key: 'Enter', keyCode: 13, which: 13, shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('问题为空时不发送', () => {
    const onSend = vi.fn();
    render(
      <AiSendBox value='   ' onChange={() => undefined} onSend={onSend} sendAriaLabel='发送' stopAriaLabel='停止生成' />
    );

    fireEvent.keyDown(getInput(), { key: 'Enter', keyCode: 13, which: 13 });

    expect(onSend).not.toHaveBeenCalled();
  });

  it('生成中显示停止键，否则显示发送键', () => {
    const onStop = vi.fn();
    const { rerender } = render(
      <AiSendBox
        value='你好'
        onChange={() => undefined}
        onSend={() => undefined}
        onStop={onStop}
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    expect(screen.getByTestId('ai-send-box-send')).toBeTruthy();
    expect(screen.queryByTestId('ai-send-box-stop')).toBeNull();

    rerender(
      <AiSendBox
        value='你好'
        onChange={() => undefined}
        onSend={() => undefined}
        onStop={onStop}
        streaming
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    expect(screen.getByTestId('ai-send-box-stop')).toBeTruthy();
    expect(screen.queryByTestId('ai-send-box-send')).toBeNull();
  });

  it('点击停止键触发 onStop', () => {
    const onStop = vi.fn();
    render(
      <AiSendBox
        value='你好'
        onChange={() => undefined}
        onSend={() => undefined}
        onStop={onStop}
        streaming
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    fireEvent.click(screen.getByTestId('ai-send-box-stop'));

    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('值为空时发送键禁用', () => {
    const { rerender } = render(
      <AiSendBox
        value=''
        onChange={() => undefined}
        onSend={() => undefined}
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    expect((screen.getByTestId('ai-send-box-send') as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <AiSendBox
        value='你好'
        onChange={() => undefined}
        onSend={() => undefined}
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    expect((screen.getByTestId('ai-send-box-send') as HTMLButtonElement).disabled).toBe(false);
  });

  it('工具条插槽被渲染', () => {
    render(
      <AiSendBox
        value='你好'
        onChange={() => undefined}
        onSend={() => undefined}
        toolbar={<div data-testid='toolbar-content'>模型选择器</div>}
        sendAriaLabel='发送'
        stopAriaLabel='停止生成'
      />
    );

    expect(screen.getByTestId('ai-send-box-toolbar')).toBeTruthy();
    expect(screen.getByTestId('toolbar-content')).toBeTruthy();
  });
});
