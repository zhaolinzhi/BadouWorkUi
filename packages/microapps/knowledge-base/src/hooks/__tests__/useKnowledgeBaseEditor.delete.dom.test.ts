/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 编辑器 hook 的删除流程：真调后端删除接口，成功才动本地列表，失败保留弹窗。
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@aionui/microapp-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aionui/microapp-shared')>()),
  emitAuthExpired: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('../../AppContext', () => ({
  useAppRuntime: () => ({ token: 'test-token' }),
}));

const { useKnowledgeBaseEditor } = await import('../useKnowledgeBaseEditor');

const item = {
  id: 'kb-1',
  name: '产品设计资料',
  description: '设计规范',
  icon: '📚',
  isShared: false,
  source: 'user' as const,
  documentCount: 8,
};

const setup = () => {
  const setPersonalItems = vi.fn();
  const setSharedItems = vi.fn();
  const message = {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
    clear: vi.fn(),
    normal: vi.fn(),
  };
  const { result } = renderHook(() =>
    useKnowledgeBaseEditor({
      activeKnowledgeBase: item,
      setActiveKnowledgeBaseId: vi.fn(),
      loadKnowledgeBases: vi.fn(async () => {}),
      setPersonalItems,
      setSharedItems,
      // Arco 的 MessageApi 方法都是可选的，这里给全。
      message: message as never,
    })
  );
  return { result, setPersonalItems, setSharedItems, message };
};

describe('useKnowledgeBaseEditor · 删除知识库', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('删除成功后把知识库从列表里移除并关掉弹窗', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 200 }))
    );
    const { result, setPersonalItems, setSharedItems, message } = setup();

    await act(async () => {
      await result.current.handleDeleteConfirm();
    });

    expect(setPersonalItems).toHaveBeenCalledTimes(1);
    expect(setSharedItems).not.toHaveBeenCalled();
    expect(result.current.deleteConfirmVisible).toBe(false);
    expect(message.success).toHaveBeenCalledWith('知识库已删除');
  });

  it('删除失败时不动列表、弹窗留着，并提示失败', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('boom', { status: 500 }))
    );
    const { result, setPersonalItems, message } = setup();

    await act(async () => {
      await result.current.handleDeleteConfirm();
    });

    expect(setPersonalItems).not.toHaveBeenCalled();
    expect(message.error).toHaveBeenCalledWith('删除失败，请稍后重试');
    expect(message.success).not.toHaveBeenCalled();
  });
});
