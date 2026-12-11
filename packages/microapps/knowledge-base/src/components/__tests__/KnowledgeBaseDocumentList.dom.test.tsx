/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 共享文档列表组件：工具行、文档行、空态、底部。
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeBaseDocumentListProps } from '../KnowledgeBaseDocumentList';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

vi.mock('@icon-park/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@icon-park/react')>()),
  MoreOne: () => null,
}));

const { default: KnowledgeBaseDocumentList } = await import('../KnowledgeBaseDocumentList');

const doc = (id: string, name: string, type = 'MD', records = 12) => ({
  id,
  name,
  type,
  records,
  updatedAt: '2026-11-17 15:09:47.0',
  createdAt: '2026-11-17',
  splitStatus: 'done' as const,
});

const baseProps: KnowledgeBaseDocumentListProps = {
  documents: [doc('d1', 'AppIcon.md')],
  total: 1,
  loading: false,
  error: null,
  keyword: '',
  activeKeyword: '',
  onKeywordChange: vi.fn(),
  searching: false,
  onSearchingChange: vi.fn(),
  sortOrder: 'desc',
  onToggleSort: vi.fn(),
  variant: 'detail',
  hasMore: false,
  onLoadMore: vi.fn(),
  onRetry: vi.fn(),
};

const renderList = (overrides: Partial<KnowledgeBaseDocumentListProps> = {}) => {
  const props = { ...baseProps, ...overrides };
  return { props, ...render(<KnowledgeBaseDocumentList {...props} />) };
};

describe('KnowledgeBaseDocumentList（detail 变体）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('渲染工具行计数与文档行', () => {
    renderList();
    expect(screen.getByTestId('kb-doc-list-count').textContent).toBe('内容 (1)');
    expect(screen.getByTestId('kb-document-d1').textContent).toContain('AppIcon.md');
    expect(screen.getByTestId('kb-document-d1').textContent).toContain('MD');
    expect(screen.getByTestId('kb-document-d1').textContent).toContain('12 条数据');
    expect(screen.getByTestId('kb-document-d1').textContent).toContain('2026-11-17 15:09');
  });

  it('点搜索图标会请求展开搜索框', () => {
    const { props } = renderList();
    fireEvent.click(screen.getByTestId('kb-doc-list-search-toggle'));
    expect(props.onSearchingChange).toHaveBeenCalledWith(true);
  });

  it('搜索框里的输入交给外部', () => {
    const onKeywordChange = vi.fn();
    renderList({ searching: true, onKeywordChange });
    fireEvent.change(screen.getByTestId('kb-doc-list-search'), { target: { value: 'App' } });
    expect(onKeywordChange).toHaveBeenCalledWith('App');
  });

  it('清除搜索会清空搜索词并收起搜索框', () => {
    const onKeywordChange = vi.fn();
    const onSearchingChange = vi.fn();
    renderList({ searching: true, onKeywordChange, onSearchingChange });
    fireEvent.click(screen.getByTestId('kb-doc-list-search-close'));
    expect(onKeywordChange).toHaveBeenCalledWith('');
    expect(onSearchingChange).toHaveBeenCalledWith(false);
  });

  it('排序按钮把方向交给外部', () => {
    const { props } = renderList();
    fireEvent.click(screen.getByTestId('kb-doc-list-sort'));
    expect(props.onToggleSort).toHaveBeenCalled();
  });

  /*
   * 排序方向必须体现在按钮的标签上 —— 图标本身是纯视觉的（箭头的朝向），
   * 读屏用户拿不到方向信息。
   */
  it('排序按钮的标签随排序方向变化', () => {
    const { unmount } = renderList({ sortOrder: 'desc' });
    const descLabel = screen.getByTestId('kb-doc-list-sort').getAttribute('aria-label');
    expect(descLabel).toBe('按创建时间排序（最新在前）');
    unmount();

    renderList({ sortOrder: 'asc' });
    const ascLabel = screen.getByTestId('kb-doc-list-sort').getAttribute('aria-label');
    expect(ascLabel).toBe('按创建时间排序（最早在前）');
    expect(ascLabel).not.toBe(descLabel);
  });

  it('空列表渲染空态标题与描述', () => {
    renderList({ documents: [], total: 0 });
    expect(screen.getByTestId('empty-state-title').textContent).toBe('添加第一份文档');
  });

  it('加载中渲染加载态', () => {
    renderList({ documents: [], total: 0, loading: true });
    expect(screen.getByTestId('kb-doc-list-loading').textContent).toBe('正在加载文档…');
  });

  it('加载失败时渲染错误态并能重试', () => {
    const { props } = renderList({ error: 'boom' });
    expect(screen.getByTestId('kb-doc-list-error').textContent).toBe('加载文档失败');
    fireEvent.click(screen.getByTestId('async-boundary-retry'));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('还有更多时渲染加载更多，没有更多时渲染结束语', () => {
    const { unmount } = renderList({ hasMore: true, total: 10 });
    expect(screen.getByTestId('kb-doc-list-load-more')).toBeTruthy();
    unmount();
    renderList({ hasMore: false });
    expect(screen.getByTestId('kb-doc-list-end').textContent).toBe('没有更多内容了');
  });

  it('点「加载更多」回调一次', () => {
    const onLoadMore = vi.fn();
    renderList({ hasMore: true, total: 10, onLoadMore });
    fireEvent.click(screen.getByTestId('kb-doc-list-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('ask 变体用两行式渲染，类型与条数据在同一行', () => {
    renderList({ variant: 'ask' });
    const row = screen.getByTestId('kb-document-d1');
    expect(row.textContent).toContain('AppIcon.md');
    expect(row.textContent).toContain('MD · 12 条数据');
  });

  it('ask 变体不渲染「添加资料」入口', () => {
    renderList({ variant: 'ask', renderAddMaterial: () => <span data-testid='add-material'>添加</span> });
    expect(screen.queryByTestId('add-material')).toBeNull();
  });

  it('detail 变体渲染「添加资料」入口', () => {
    renderList({ variant: 'detail', renderAddMaterial: () => <span data-testid='add-material'>添加</span> });
    expect(screen.getByTestId('add-material')).toBeTruthy();
  });

  it('行内的「更多」菜单渲染在对应文档行里', () => {
    renderList({
      documents: [doc('d1', 'AppIcon.md'), doc('d2', '其他.md')],
      total: 2,
      renderRowMenu: (item) => <span data-testid={`row-menu-${item.id}`}>菜单</span>,
    });
    const menu = screen.getByTestId('row-menu-d1');
    expect(menu).toBeTruthy();
    expect(screen.getByTestId('kb-document-d1').contains(menu)).toBe(true);
    expect(screen.getByTestId('kb-document-d2').contains(screen.getByTestId('row-menu-d2'))).toBe(true);
  });
});

describe('KnowledgeBaseDocumentList（activeKeyword 与 keyword 的区分）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /*
   * 回归用例 —— 计数标签与空态标题必须按「已作用到数据上的搜索词」判断。
   *
   * 用户敲下第一个字符的瞬间，输入框里的 keyword 已经有值，但请求还没发出去，
   * 列表仍是未过滤的旧数据。此时标签不能提前变成「搜索结果」。
   */
  it('keyword 有值但 activeKeyword 为空时，计数标签仍是「内容」', () => {
    renderList({ keyword: 'App', activeKeyword: '' });
    expect(screen.getByTestId('kb-doc-list-count').textContent).toBe('内容 (1)');
  });

  it('activeKeyword 有值时，计数标签是「搜索结果」', () => {
    renderList({ keyword: 'App', activeKeyword: 'App' });
    expect(screen.getByTestId('kb-doc-list-count').textContent).toBe('搜索结果 (1)');
  });

  it('activeKeyword 为空时，空态标题是「添加第一份文档」', () => {
    renderList({ documents: [], total: 0, keyword: 'App', activeKeyword: '' });
    expect(screen.getByTestId('empty-state-title').textContent).toBe('添加第一份文档');
  });

  it('activeKeyword 有值时，空态标题是「暂无搜索结果」', () => {
    renderList({ documents: [], total: 0, keyword: 'App', activeKeyword: 'App' });
    expect(screen.getByTestId('empty-state-title').textContent).toBe('暂无搜索结果');
  });

  /*
   * 回归用例 —— 空态描述同样按「已作用到数据上的搜索词」判断，
   * 否则标题说「暂无搜索结果」而描述却在教用户上传文档，文案自相矛盾。
   */
  it('activeKeyword 为空时，空态描述是「上传文档后…」', () => {
    renderList({ documents: [], total: 0, keyword: 'App', activeKeyword: '' });
    expect(screen.getByTestId('empty-state-description').textContent).toBe(
      '上传文档后，即可在这里集中管理和使用知识。'
    );
  });

  it('activeKeyword 有值时，空态描述是「试试其他关键词…」', () => {
    renderList({ documents: [], total: 0, keyword: 'App', activeKeyword: 'App' });
    expect(screen.getByTestId('empty-state-description').textContent).toBe('试试其他关键词，或清除搜索。');
  });

  /*
   * 回归用例 —— 搜索框里的值必须始终是输入框的即时值 `keyword`，
   * 不是 `activeKeyword`。否则用户输入的内容会被后端已生效的搜索词覆盖，
   * 输入框与用户所见不一致。
   */
  it('搜索框的 value 是 keyword（输入框即时值），不是 activeKeyword', () => {
    renderList({ searching: true, keyword: 'App', activeKeyword: 'AppIcon' });
    expect((screen.getByTestId('kb-doc-list-search') as HTMLInputElement).value).toBe('App');
  });
});

describe('KnowledgeBaseDocumentList（空态文案由调用方覆盖）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('非搜索态用调用方传的标题与描述', () => {
    renderList({
      documents: [],
      total: 0,
      activeKeyword: '',
      emptyTitle: '这个知识库还没有资料',
      emptyDescription: '先上传一份文档试试。',
    });
    expect(screen.getByTestId('empty-state-title').textContent).toBe('这个知识库还没有资料');
    expect(screen.getByTestId('empty-state-description').textContent).toBe('先上传一份文档试试。');
  });

  /*
   * 护栏 —— 搜索态优先于调用方覆盖。
   *
   * 搜索无结果时说「这个知识库还没有资料」是错的：这个库明明有资料，
   * 只是没搜到。搜索态一律用「暂无搜索结果」那套文案。
   */
  it('搜索态忽略调用方传的标题与描述', () => {
    renderList({
      documents: [],
      total: 0,
      activeKeyword: 'App',
      emptyTitle: '这个知识库还没有资料',
      emptyDescription: '先上传一份文档试试。',
    });
    expect(screen.getByTestId('empty-state-title').textContent).toBe('暂无搜索结果');
    expect(screen.getByTestId('empty-state-description').textContent).toBe('试试其他关键词，或清除搜索。');
  });

  it('非搜索态渲染空态操作按钮', () => {
    renderList({
      documents: [],
      total: 0,
      activeKeyword: '',
      emptyAction: <span data-testid='empty-action'>上传文件</span>,
    });
    expect(screen.getByTestId('empty-action').textContent).toBe('上传文件');
  });

  /*
   * 护栏 —— 搜索态不渲染空态操作按钮。
   *
   * 搜索无结果时给一个「上传文件」按钮会误导用户（问题不在缺文件），
   * 而且点击后弹窗会挡住他继续调整搜索词。
   */
  it('搜索态不渲染空态操作按钮', () => {
    renderList({
      documents: [],
      total: 0,
      activeKeyword: 'App',
      emptyAction: <span data-testid='empty-action'>上传文件</span>,
    });
    expect(screen.queryByTestId('empty-action')).toBeNull();
  });
});
