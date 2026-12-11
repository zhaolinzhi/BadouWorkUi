/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库微应用的会话桥：形状必须与 shell 侧 `ipcBridge.conversation` 对齐。
 */
import { describe, expect, it } from 'vitest';

import { looksLikeConversationBridge, looksLikeDatabaseBridge } from '../ipc';

describe('looksLikeConversationBridge', () => {
  it('accepts a bridge with create / sendMessage / stop / responseStream', () => {
    expect(
      looksLikeConversationBridge({
        create: { invoke: () => undefined },
        sendMessage: { invoke: () => undefined },
        stop: { invoke: () => undefined },
        responseStream: { on: () => undefined },
      })
    ).toBe(true);
  });

  it('rejects a bridge missing create', () => {
    expect(
      looksLikeConversationBridge({
        sendMessage: { invoke: () => undefined },
        stop: { invoke: () => undefined },
        responseStream: { on: () => undefined },
      })
    ).toBe(false);
  });

  it('rejects a bridge missing responseStream', () => {
    expect(
      looksLikeConversationBridge({
        create: { invoke: () => undefined },
        sendMessage: { invoke: () => undefined },
        stop: { invoke: () => undefined },
      })
    ).toBe(false);
  });
});

describe('looksLikeDatabaseBridge', () => {
  it('accepts a bridge with getConversationMessages', () => {
    expect(looksLikeDatabaseBridge({ getConversationMessages: { invoke: () => undefined } })).toBe(true);
  });

  it('rejects a bridge missing getConversationMessages', () => {
    expect(looksLikeDatabaseBridge({})).toBe(false);
  });
});
