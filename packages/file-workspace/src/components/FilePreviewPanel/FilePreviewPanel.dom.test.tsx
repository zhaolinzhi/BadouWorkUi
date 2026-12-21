import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FilePreviewAdapter } from '../../core/ports';
import { zhCNLabels } from '../../i18n/labels';
import { FilePreviewPanel } from './FilePreviewPanel';

const adapter = (overrides: Partial<FilePreviewAdapter<string>> = {}): FilePreviewAdapter<string> => ({
  read: vi.fn(async () => ({ content: '# 内容', contentType: 'markdown' as const, metadata: { title: 'a.md' } })),
  save: vi.fn(async () => ({ kind: 'ok' as const })),
  ...overrides,
});

describe('预览面板', () => {
  it('渲染 tab 栏与内容区', async () => {
    render(<FilePreviewPanel adapter={adapter()} fileRef='a.md' />);
    await waitFor(() => expect(screen.getByText('内容')).toBeTruthy());
    expect(screen.getByText('a.md')).toBeTruthy();
  });

  it('读不到文件时显示 missing 态', async () => {
    const a = adapter({
      read: vi.fn(async () => ({ content: '', contentType: 'markdown' as const, metadata: { missingFile: true } })),
    });
    render(<FilePreviewPanel adapter={a} fileRef='a.md' />);
    await waitFor(() => expect(screen.getByTestId('file-state-missing')).toBeTruthy());
  });

  it('未注册 viewer 的类型显示 unsupported 态', async () => {
    const a = adapter({
      read: vi.fn(async () => ({ content: '', contentType: 'word' as const, metadata: {} })),
    });
    render(<FilePreviewPanel adapter={a} fileRef='a.doc' />);
    await waitFor(() => expect(screen.getByTestId('file-state-unsupported')).toBeTruthy());
  });

  it('注入 viewer 后渲染宿主提供的预览', async () => {
    const a = adapter({
      read: vi.fn(async () => ({ content: 'X', contentType: 'word' as const, metadata: {} })),
    });
    render(
      <FilePreviewPanel
        adapter={a}
        fileRef='a.doc'
        viewers={{ word: ({ content }) => <div data-testid='host-viewer'>{content}</div> }}
      />
    );
    await waitFor(() => expect(screen.getByTestId('host-viewer').textContent).toBe('X'));
  });

  it('保存冲突时提示冲突', async () => {
    const a = adapter({
      read: vi.fn(async () => ({ content: 'x', contentType: 'markdown' as const, metadata: {} })),
      save: vi.fn(async () => ({ kind: 'conflict' as const })),
    });
    render(<FilePreviewPanel adapter={a} fileRef='a.md' />);
    await waitFor(() => expect(screen.getByText('x')).toBeTruthy());

    // 点工具栏的保存按钮 → 面板走 store.save → adapter.save
    fireEvent.click(screen.getByText(zhCNLabels.save));
    await waitFor(() => expect(screen.getByText(zhCNLabels.saveConflict)).toBeTruthy());
    // 保存走的是 adapter，参数是 ref + 当前内容 + 乐观并发条件
    expect(a.save).toHaveBeenCalledWith('a.md', 'x', undefined);
  });

  it('openSeq 变化时重新打开已关闭的 tab', async () => {
    const read = vi.fn(async () => ({ content: 'x', contentType: 'markdown' as const, metadata: { title: 'a.md' } }));
    const a = adapter({ read });
    const { rerender } = render(<FilePreviewPanel adapter={a} fileRef='a.md' openSeq={0} />);
    await waitFor(() => expect(screen.getByText('x')).toBeTruthy());

    // 关掉 tab
    fireEvent.click(screen.getByTitle(zhCNLabels.closeTab));
    await waitFor(() => expect(screen.getByText(zhCNLabels.noTabs)).toBeTruthy());

    // fileRef 没变、只有 openSeq 变了 → 面板必须重新打开这个文件
    rerender(<FilePreviewPanel adapter={a} fileRef='a.md' openSeq={1} />);
    await waitFor(() => expect(screen.getByText('x')).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('openSeq 变化但 tab 还开着时不重读内容', async () => {
    const read = vi.fn(async () => ({ content: 'x', contentType: 'markdown' as const, metadata: { title: 'a.md' } }));
    const a = adapter({ read });
    const { rerender } = render(<FilePreviewPanel adapter={a} fileRef='a.md' openSeq={0} />);
    await waitFor(() => expect(screen.getByText('x')).toBeTruthy());

    rerender(<FilePreviewPanel adapter={a} fileRef='a.md' openSeq={1} />);
    await waitFor(() => expect(screen.getByText('x')).toBeTruthy());
    // 已经打开着的文件不重读
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('onSave 收到编辑后的内容与节点引用', async () => {
    const onSave = vi.fn(async () => ({ kind: 'ok' as const }));
    const a = adapter({
      read: vi.fn(async () => ({ content: '原始内容', contentType: 'code' as const, metadata: { title: 'a.ts' } })),
    });
    render(
      <FilePreviewPanel
        adapter={a}
        fileRef='a.ts'
        onSave={onSave}
        // 注入一个可编辑的宿主 viewer：内置的 CodeViewer 在 jsdom 里不好驱动，
        // 用 textarea 触发 onChange 即可验证「编辑后的内容」确实传出去了。
        viewers={{
          code: ({ content, onChange }) => (
            <textarea data-testid='host-editor' value={content} onChange={(e) => onChange?.(e.target.value)} />
          ),
        }}
      />
    );
    await waitFor(() => expect(screen.getByTestId('host-editor')).toBeTruthy());

    // 先改内容：内容写回面板的私有 store
    fireEvent.change(screen.getByTestId('host-editor'), { target: { value: '改过的内容' } });

    // 再点保存：宿主拿到的必须是**编辑后**的内容
    fireEvent.click(screen.getByText(zhCNLabels.save));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('a.ts', '改过的内容', 'a.ts');
    // 宿主接管保存后，面板不再自己调 adapter.save
    expect(a.save).not.toHaveBeenCalled();
  });

  it('宿主接管保存返回 ok 后脏点消失', async () => {
    const onSave = vi.fn(async () => ({ kind: 'ok' as const }));
    const a = adapter({
      read: vi.fn(async () => ({ content: '原始内容', contentType: 'code' as const, metadata: { title: 'a.ts' } })),
    });
    render(
      <FilePreviewPanel
        adapter={a}
        fileRef='a.ts'
        onSave={onSave}
        viewers={{
          code: ({ content, onChange }) => (
            <textarea data-testid='host-editor' value={content} onChange={(e) => onChange?.(e.target.value)} />
          ),
        }}
      />
    );
    await waitFor(() => expect(screen.getByTestId('host-editor')).toBeTruthy());

    // 改内容 → tab 上出现脏点
    fireEvent.change(screen.getByTestId('host-editor'), { target: { value: '改过的内容' } });
    await waitFor(() => expect(screen.getByTitle(zhCNLabels.unsavedChanges)).toBeTruthy());

    // 宿主回传 ok → 内容已被宿主落盘 → 脏点必须灭
    fireEvent.click(screen.getByText(zhCNLabels.save));
    await waitFor(() => expect(screen.queryByTitle(zhCNLabels.unsavedChanges)).toBeNull());
    expect(onSave).toHaveBeenCalledWith('a.ts', '改过的内容', 'a.ts');
    expect(a.save).not.toHaveBeenCalled();
  });

  it('宿主接管保存返回 conflict 时显示冲突提示并保留脏点', async () => {
    const onSave = vi.fn(async () => ({ kind: 'conflict' as const }));
    const a = adapter({
      read: vi.fn(async () => ({ content: '原始内容', contentType: 'code' as const, metadata: { title: 'a.ts' } })),
    });
    render(
      <FilePreviewPanel
        adapter={a}
        fileRef='a.ts'
        onSave={onSave}
        viewers={{
          code: ({ content, onChange }) => (
            <textarea data-testid='host-editor' value={content} onChange={(e) => onChange?.(e.target.value)} />
          ),
        }}
      />
    );
    await waitFor(() => expect(screen.getByTestId('host-editor')).toBeTruthy());
    fireEvent.change(screen.getByTestId('host-editor'), { target: { value: '改过的内容' } });
    await waitFor(() => expect(screen.getByTitle(zhCNLabels.unsavedChanges)).toBeTruthy());

    fireEvent.click(screen.getByText(zhCNLabels.save));
    await waitFor(() => expect(screen.getByText(zhCNLabels.saveConflict)).toBeTruthy());
    // 冲突：内容还在用户手里，脏点必须留着
    expect(screen.getByTitle(zhCNLabels.unsavedChanges)).toBeTruthy();
  });

  it('宿主接管保存返回 failed 时显示失败提示', async () => {
    const onSave = vi.fn(async () => ({ kind: 'failed' as const, detail: '磁盘满了' }));
    const a = adapter({
      read: vi.fn(async () => ({ content: '原始内容', contentType: 'code' as const, metadata: { title: 'a.ts' } })),
    });
    render(
      <FilePreviewPanel
        adapter={a}
        fileRef='a.ts'
        onSave={onSave}
        viewers={{
          code: ({ content, onChange }) => (
            <textarea data-testid='host-editor' value={content} onChange={(e) => onChange?.(e.target.value)} />
          ),
        }}
      />
    );
    await waitFor(() => expect(screen.getByTestId('host-editor')).toBeTruthy());
    fireEvent.change(screen.getByTestId('host-editor'), { target: { value: '改过的内容' } });

    fireEvent.click(screen.getByText(zhCNLabels.save));
    await waitFor(() => expect(screen.getByText(zhCNLabels.saveFailed)).toBeTruthy());
    expect(screen.getByText('磁盘满了')).toBeTruthy();
  });

  it('宿主接管保存抛异常时按失败处理', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('网络断了');
    });
    const a = adapter({
      read: vi.fn(async () => ({ content: '原始内容', contentType: 'code' as const, metadata: { title: 'a.ts' } })),
    });
    render(
      <FilePreviewPanel
        adapter={a}
        fileRef='a.ts'
        onSave={onSave}
        viewers={{
          code: ({ content, onChange }) => (
            <textarea data-testid='host-editor' value={content} onChange={(e) => onChange?.(e.target.value)} />
          ),
        }}
      />
    );
    await waitFor(() => expect(screen.getByTestId('host-editor')).toBeTruthy());

    fireEvent.click(screen.getByText(zhCNLabels.save));
    await waitFor(() => expect(screen.getByText(zhCNLabels.saveFailed)).toBeTruthy());
    expect(screen.getByText('网络断了')).toBeTruthy();
  });

  it('冲突后再次保存成功则撤下冲突提示', async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'conflict' as const })
      .mockResolvedValueOnce({ kind: 'ok' as const });
    const a = adapter({
      read: vi.fn(async () => ({ content: 'x', contentType: 'markdown' as const, metadata: {} })),
      save,
    });
    render(<FilePreviewPanel adapter={a} fileRef='a.md' />);
    await waitFor(() => expect(screen.getByText('x')).toBeTruthy());

    fireEvent.click(screen.getByText(zhCNLabels.save));
    await waitFor(() => expect(screen.getByText(zhCNLabels.saveConflict)).toBeTruthy());

    fireEvent.click(screen.getByText(zhCNLabels.save));
    await waitFor(() => expect(screen.queryByText(zhCNLabels.saveConflict)).toBeNull());
    // 提示撤下后内容回到可见状态
    await waitFor(() => expect(screen.getByText('x')).toBeTruthy());
  });
});
