/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { Message } from '@arco-design/web-react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDetailDto, ProjectEntryDto } from '@/common/types/project';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const openPreview = vi.fn();
vi.mock('@/renderer/pages/conversation/Preview', () => ({ usePreviewContext: () => ({ openPreview }) }));

const fsRead = vi.fn();
vi.mock('@/renderer/pages/conversation/explorer/monitorTransport', () => ({
  initExplorerRuntime: () => ({ request: (m: string, p: unknown) => fsRead(m, p) }),
}));

const emit = vi.fn();
vi.mock('@/renderer/utils/emitter', () => ({ emitter: { emit: (...a: unknown[]) => emit(...a) } }));

// 「添加到笔记」读正文时会查一次预览的大小上限设置；测试里不发真实请求。
vi.mock('@/renderer/services/clientBusinessSettings', () => ({
  getClientBusinessSetting: async () => undefined,
}));

const copyText = vi.fn();
vi.mock('@/renderer/utils/ui/clipboard', () => ({ copyText: (t: string) => copyText(t) }));

const globalNavigate = vi.fn();
vi.mock('@/renderer/utils/navigation', () => ({ globalNavigate: (...a: unknown[]) => globalNavigate(...a) }));

const copyAbsolutePath = vi.fn<(p: { pe_id: string; relative_path: string }) => Promise<void>>();
const notebooksList = vi.fn();
const notebooksCreate = vi.fn();
const notesCreate = vi.fn();

// Controllable active conversation id for add-to-chat targeting.
let activeConversationId: string | null = null;
vi.mock('@/renderer/pages/conversation/explorer/currentConversationStore', () => ({
  useCurrentConversation: () => activeConversationId,
}));

// Mock the new package-based panel so the test targets only the container's
// action wiring. Context-menu items are resolved through the REAL adapter factory
// (so the root gating / label i18n key assertions remain meaningful).
vi.mock('@/renderer/pages/conversation/explorer/AionExplorerPanel', async () => {
  const R = await import('react');
  const { createAionContextMenuItems } = await import('@/renderer/adapters/fileWorkspace/contextMenuItems');
  type Handlers = Parameters<typeof createAionContextMenuItems>[0];
  const MockPanel = R.forwardRef(
    (
      props: {
        entries?: unknown[];
        activeConversationId?: string | null;
        onRemoveRoot?: Handlers['onRemoveRoot'];
        onOpenFile?: (pe: string, rel: string) => void;
        onAddToChat?: Handlers['onAddToChat'];
        onAddToNote?: Handlers['onAddToNote'];
        onRevealInFolder?: Handlers['onRevealInFolder'];
        onCopyRelativePath?: Handlers['onCopyRelativePath'];
        onCopyAbsolutePath?: Handlers['onCopyAbsolutePath'];
        onRename?: Handlers['onRename'];
        onDelete?: Handlers['onDelete'];
        onImportFiles?: (pe: string, rel: string, paths: string[]) => void;
      },
      _ref: unknown
    ) => {
      const {
        activeConversationId: activeConversationIdProp,
        onRemoveRoot,
        onOpenFile,
        onAddToChat,
        onAddToNote,
        onRevealInFolder,
        onCopyRelativePath,
        onCopyAbsolutePath,
        onRename,
        onDelete,
        onImportFiles,
      } = props;
      const [rootItemCount, setRootItemCount] = R.useState(-1);
      const items = createAionContextMenuItems({
        t: (k: string) => k,
        activeConversationId: activeConversationIdProp,
        onAddToChat,
        onAddToNote,
        onRevealInFolder,
        onCopyRelativePath,
        onCopyAbsolutePath,
        onRename,
        onDelete,
        onRemoveRoot,
      });
      const fileItems = items({ ref: 'peA\0src/main.ts', name: 'main.ts', kind: 'file', childrenLoaded: true });
      return (
        <div>
          <span data-testid='roots'>ok</span>
          <span data-testid='add-to-chat-enabled'>{onAddToChat ? 'yes' : 'no'}</span>
          <span data-testid='context-menu-root-count'>{rootItemCount}</span>
          <span data-testid='context-menu-add-label'>{fileItems?.[0]?.label}</span>
          <button data-testid='do-copy-rel' onClick={() => onCopyRelativePath?.('peA', 'src/main.ts', 'main.ts')}>
            copy-rel
          </button>
          <button data-testid='do-copy-rel-root' onClick={() => onCopyRelativePath?.('peA', '', 'Root')}>
            copy-rel-root
          </button>
          <button data-testid='do-copy-abs' onClick={() => onCopyAbsolutePath?.('peA', 'src/main.ts')}>
            copy-abs
          </button>
          <button data-testid='do-copy-abs-root' onClick={() => onCopyAbsolutePath?.('peA', '')}>
            copy-abs-root
          </button>
          <button data-testid='do-remove' onClick={() => onRemoveRoot?.('peA')}>
            rm
          </button>
          <button data-testid='do-open' onClick={() => onOpenFile?.('peA', 'docs/readme.md')}>
            open
          </button>
          <button data-testid='do-add-to-chat' onClick={() => onAddToChat?.('peA', 'src/main.ts', 'main.ts', true)}>
            add
          </button>
          <button data-testid='do-import' onClick={() => onImportFiles?.('peA', 'sub', ['/os/a.txt', '/os/b.txt'])}>
            import
          </button>
          <button
            data-testid='do-context-menu-add'
            onClick={() => {
              const target = fileItems?.find((item) => item.key === 'addToNote');
              target?.onSelect();
            }}
          >
            context-menu-add
          </button>
          <button
            data-testid='do-context-menu-add-image'
            onClick={() => onAddToNote?.('peA', 'img/logo.png', 'logo.png', true)}
          >
            context-menu-add-image
          </button>
          <button data-testid='do-context-menu-add-folder' onClick={() => onAddToNote?.('peA', 'src', 'src', false)}>
            context-menu-add-folder
          </button>
          <button
            data-testid='do-context-menu-root'
            onClick={() => {
              // A PE ROOT is a project binding, not content — the host is expected
              // to offer no custom item there.
              const rootItems = items({ ref: 'peA\0', name: 'Root', kind: 'dir', childrenLoaded: false });
              setRootItemCount(rootItems.filter((item) => item.key === 'addToNote').length);
            }}
          >
            context-menu-root
          </button>
        </div>
      );
    }
  );
  MockPanel.displayName = 'MockAionExplorerPanel';
  return { AionExplorerPanel: MockPanel };
});

const projectGet = vi.fn<(p: { project_id: string }) => Promise<ProjectDetailDto>>();
const attachFolder = vi.fn();
const removeFolder = vi.fn();
const showOpen = vi.fn();
const copyFiles = vi.fn();
const readContent = vi.fn();
const getContentMetadata = vi.fn();
vi.mock('@/common', () => ({
  ipcBridge: {
    project: {
      get: { invoke: (p: { project_id: string }) => projectGet(p) },
      attachFolder: { invoke: (p: unknown) => attachFolder(p) },
      removeFolder: { invoke: (p: unknown) => removeFolder(p) },
    },
    fs: {
      copyFilesToProject: { invoke: (p: unknown) => copyFiles(p) },
      copyAbsolutePath: { invoke: (p: { pe_id: string; relative_path: string }) => copyAbsolutePath(p) },
      readContent: { invoke: (p: unknown) => readContent(p) },
      // Opening a file goes through resolvePreviewPayload, which stats it first:
      // size decides whether the content is read at all, lastModified becomes the
      // save-time If-Match.
      getContentMetadata: { invoke: (p: unknown) => getContentMetadata(p) },
    },
    dialog: { showOpen: { invoke: (p: unknown) => showOpen(p) } },
    notebooks: {
      list: { invoke: () => notebooksList() },
      create: { invoke: (p: unknown) => notebooksCreate(p) },
    },
    notes: { create: { invoke: (p: unknown) => notesCreate(p) } },
  },
}));

import { ExplorerContainer } from '@/renderer/pages/conversation/explorer/ExplorerContainer';
import { resetExplorerStore } from '@/renderer/pages/conversation/explorer/explorerStore';
import { getEventBus } from '@/renderer/micro-app/services/event-bus';

const entry = (over: Partial<ProjectEntryDto>): ProjectEntryDto => ({
  pe_id: 'peA',
  role: 'workspace',
  display_name: 'Root',
  display_path: '/x',
  order_index: 0,
  runtime_status: 'available',
  ...over,
});
const detail = (entries: ProjectEntryDto[]): ProjectDetailDto => ({
  project_id: 'p1',
  name: 'Proj',
  explorer: { workspace_pe_id: entries[0]?.pe_id ?? '', entries },
});
const backendErr = (code: string) => ({ name: 'BackendHttpError', status: 409, code });

const renderIt = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <ExplorerContainer projectId='p1' />
    </SWRConfig>
  );

beforeEach(() => {
  resetExplorerStore();
  projectGet.mockReset().mockResolvedValue(detail([entry({ pe_id: 'peA', display_name: 'Root' })]));
  attachFolder.mockReset();
  removeFolder.mockReset();
  showOpen.mockReset();
  openPreview.mockReset();
  copyFiles.mockReset().mockResolvedValue({ copied_files: [], failed_files: [] });
  emit.mockReset();
  copyText.mockReset().mockResolvedValue(undefined);
  copyAbsolutePath.mockReset().mockResolvedValue(undefined);
  globalNavigate.mockReset();
  notebooksList.mockReset().mockResolvedValue([{ id: 'nb-1', name: '笔记' }]);
  notebooksCreate.mockReset();
  notesCreate.mockReset().mockResolvedValue({ id: 'note-9', title: 'main.ts' });
  activeConversationId = null;
  fsRead.mockReset().mockResolvedValue({ content: 'hello', encoding: 'utf-8' });
  readContent.mockReset().mockResolvedValue('hello');
  // Small file, well within the preview size ceiling.
  getContentMetadata.mockReset().mockResolvedValue({
    name: 'readme.md',
    path: '/abs/readme.md',
    size: 5,
    type: 'file',
    lastModified: 1_717_000_000,
  });
  vi.spyOn(Message, 'info').mockImplementation(() => '' as never);
  vi.spyOn(Message, 'warning').mockImplementation(() => '' as never);
  vi.spyOn(Message, 'error').mockImplementation(() => '' as never);
  vi.spyOn(Message, 'success').mockImplementation(() => '' as never);
  try {
    localStorage.clear();
  } catch {
    /* jsdom */
  }
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const clickAdd = async () => {
  await screen.findByTestId('roots');
  fireEvent.click(screen.getByLabelText('conversation.explorer.addFolder'));
};

describe('ExplorerContainer attach/remove', () => {
  it('attaches a picked directory as a file:// URI and revalidates the tree', async () => {
    showOpen.mockResolvedValue(['/Users/me/lib']);
    attachFolder.mockResolvedValue(entry({ pe_id: 'peB', role: 'attached' }));
    renderIt();
    await clickAdd();

    await waitFor(() => expect(attachFolder).toHaveBeenCalledWith({ project_id: 'p1', uri: 'file:///Users/me/lib' }));
    await waitFor(() => expect(projectGet).toHaveBeenCalledTimes(2)); // initial + revalidate
  });

  it('does nothing when the directory picker is cancelled', async () => {
    showOpen.mockResolvedValue(undefined);
    renderIt();
    await clickAdd();
    await waitFor(() => expect(showOpen).toHaveBeenCalled());
    expect(attachFolder).not.toHaveBeenCalled();
  });

  it('shows an info message on a duplicate-folder 409 (already in project)', async () => {
    showOpen.mockResolvedValue(['/dup']);
    attachFolder.mockRejectedValue(backendErr('project_explorer_duplicate'));
    renderIt();
    await clickAdd();
    await waitFor(() => expect(Message.info).toHaveBeenCalledWith('conversation.explorer.attachDuplicate'));
  });

  it('shows a warning on an overlap 409', async () => {
    showOpen.mockResolvedValue(['/overlap']);
    attachFolder.mockRejectedValue(backendErr('project_explorer_overlap'));
    renderIt();
    await clickAdd();
    await waitFor(() => expect(Message.warning).toHaveBeenCalledWith('conversation.explorer.attachOverlap'));
  });

  it('shows a generic error on other attach failures', async () => {
    showOpen.mockResolvedValue(['/x']);
    attachFolder.mockRejectedValue(new Error('network'));
    renderIt();
    await clickAdd();
    await waitFor(() => expect(Message.error).toHaveBeenCalledWith('conversation.explorer.attachFailed'));
  });

  it('opens a selected file in preview via /content by ChatFileRef (pe_id + relative_path, no absolute path)', async () => {
    renderIt();
    await screen.findByTestId('roots');
    fireEvent.click(screen.getByTestId('do-open'));
    // Text content is read by Project ChatFileRef over /api/fs/content (utf8), not WS fs/read.
    await waitFor(() =>
      expect(readContent).toHaveBeenCalledWith({
        file: { kind: 'project', pe_id: 'peA', relative_path: 'docs/readme.md' },
        encoding: 'utf8',
      })
    );
    expect(fsRead).not.toHaveBeenCalled();
    await waitFor(() => expect(openPreview).toHaveBeenCalled());
    const [content, type, metadata] = openPreview.mock.calls[0];
    expect(content).toBe('hello');
    expect(type).toBe('markdown'); // readme.md → markdown
    // Carries the Project ref so preview I/O addresses the file by pe identity.
    expect(metadata.fileRef).toEqual({ kind: 'project', pe_id: 'peA', relative_path: 'docs/readme.md' });
  });

  it('removes an attached folder and revalidates the tree', async () => {
    removeFolder.mockResolvedValue(undefined);
    renderIt();
    await screen.findByTestId('roots');
    fireEvent.click(screen.getByTestId('do-remove'));
    await waitFor(() => expect(removeFolder).toHaveBeenCalledWith({ project_id: 'p1', pe_id: 'peA' }));
    await waitFor(() => expect(projectGet).toHaveBeenCalledTimes(2));
  });
});

describe('ExplorerContainer add-to-chat', () => {
  it('disables add-to-chat when there is no active conversation (e.g. non-chat route)', async () => {
    activeConversationId = null;
    renderIt();
    expect(await screen.findByTestId('add-to-chat-enabled')).toHaveTextContent('no');
  });

  it('emits the append on all agent prefixes carrying the active conversation id (targeted)', async () => {
    activeConversationId = 'c1';
    renderIt();
    expect(await screen.findByTestId('add-to-chat-enabled')).toHaveTextContent('yes');
    fireEvent.click(screen.getByTestId('do-add-to-chat'));
    await waitFor(() => expect(emit).toHaveBeenCalledTimes(3));
    const payload = [
      {
        path: 'src/main.ts',
        name: 'main.ts',
        isFile: true,
        chatRef: { kind: 'project', pe_id: 'peA', relative_path: 'src/main.ts' },
      },
    ];
    // Every prefix carries the target id 'c1' — only the box whose conversation
    // matches consumes it (ids are unique), so same-type team peers don't leak.
    expect(emit).toHaveBeenCalledWith('acp.selected.file.append', payload, 'c1');
    expect(emit).toHaveBeenCalledWith('codex.selected.file.append', payload, 'c1');
    expect(emit).toHaveBeenCalledWith('aionrs.selected.file.append', payload, 'c1');
  });
});

describe('ExplorerContainer A-paste import', () => {
  it('copies dropped files to the pe-targeted dir via /api/fs/copy', async () => {
    copyFiles.mockResolvedValue({ copied_files: ['/ws/sub/a.txt', '/ws/sub/b.txt'], failed_files: [] });
    renderIt();
    fireEvent.click(await screen.findByTestId('do-import'));
    await waitFor(() =>
      expect(copyFiles).toHaveBeenCalledWith({
        file_paths: ['/os/a.txt', '/os/b.txt'],
        target: { pe_id: 'peA', relative_path: 'sub' },
      })
    );
    await waitFor(() => expect(Message.success).toHaveBeenCalled());
  });

  it('warns (does not silently drop) when some files fail — name conflicts or unsupported', async () => {
    copyFiles.mockResolvedValue({
      copied_files: ['/ws/sub/a.txt'],
      failed_files: [{ path: '/os/b.txt', reason: 'exists' }],
    });
    renderIt();
    fireEvent.click(await screen.findByTestId('do-import'));
    await waitFor(() => expect(Message.warning).toHaveBeenCalledWith('conversation.explorer.importPartialFailed'));
    expect(Message.success).not.toHaveBeenCalled();
  });

  it('errors (not warns) when every file fails — nothing was imported', async () => {
    copyFiles.mockResolvedValue({
      copied_files: [],
      failed_files: [
        { path: '/os/a.txt', reason: 'exists' },
        { path: '/os/b.txt', reason: 'directories not supported yet' },
      ],
    });
    renderIt();
    fireEvent.click(await screen.findByTestId('do-import'));
    await waitFor(() => expect(Message.error).toHaveBeenCalledWith('conversation.explorer.importFailed'));
    expect(Message.warning).not.toHaveBeenCalled();
    expect(Message.success).not.toHaveBeenCalled();
  });

  it('surfaces an error toast when the copy request throws', async () => {
    copyFiles.mockRejectedValue(new Error('network'));
    renderIt();
    fireEvent.click(await screen.findByTestId('do-import'));
    await waitFor(() => expect(Message.error).toHaveBeenCalledWith('conversation.explorer.importFailed'));
  });

  it('copy relative path: a child node copies its relative_path + success toast', async () => {
    renderIt();
    fireEvent.click(await screen.findByTestId('do-copy-rel'));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith('src/main.ts'));
    await waitFor(() => expect(Message.success).toHaveBeenCalledWith('conversation.explorer.pathCopied'));
  });

  it('copy relative path: a pe-root (relative_path "") copies "." — not an empty string nor the node name', async () => {
    renderIt();
    fireEvent.click(await screen.findByTestId('do-copy-rel-root'));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith('.'));
    // `name` may be a custom label or the internal pe_id — never copy it as a path.
    expect(copyText).not.toHaveBeenCalledWith('');
    expect(copyText).not.toHaveBeenCalledWith('Root');
  });

  it('copy relative path: a clipboard failure surfaces an error toast', async () => {
    copyText.mockRejectedValueOnce(new Error('denied'));
    renderIt();
    fireEvent.click(await screen.findByTestId('do-copy-rel'));
    await waitFor(() => expect(Message.error).toHaveBeenCalledWith('conversation.explorer.copyFailed'));
  });

  it('copy absolute path: calls the backend copy endpoint (which writes the clipboard) + success toast — front end never touches the abs', async () => {
    renderIt();
    fireEvent.click(await screen.findByTestId('do-copy-abs'));
    await waitFor(() => expect(copyAbsolutePath).toHaveBeenCalledWith({ pe_id: 'peA', relative_path: 'src/main.ts' }));
    await waitFor(() => expect(Message.success).toHaveBeenCalledWith('conversation.explorer.pathCopied'));
    // The abs never reaches the front end, so it must NOT clipboard-copy locally.
    expect(copyText).not.toHaveBeenCalled();
  });

  it('copy absolute path: a pe-root (relative_path "") is sent as-is; the backend resolves the root abs', async () => {
    renderIt();
    fireEvent.click(await screen.findByTestId('do-copy-abs-root'));
    await waitFor(() => expect(copyAbsolutePath).toHaveBeenCalledWith({ pe_id: 'peA', relative_path: '' }));
    await waitFor(() => expect(Message.success).toHaveBeenCalledWith('conversation.explorer.pathCopied'));
  });

  it('copy absolute path: a backend/clipboard failure surfaces an error toast', async () => {
    copyAbsolutePath.mockRejectedValueOnce(new Error('not a local path'));
    renderIt();
    fireEvent.click(await screen.findByTestId('do-copy-abs'));
    await waitFor(() => expect(Message.error).toHaveBeenCalledWith('conversation.explorer.copyFailed'));
  });
});

describe('ExplorerContainer context-menu placeholder (add to note)', () => {
  it('creates a note in the first notebook, hands off the id and navigates to /notes', async () => {
    const received: unknown[] = [];
    const off = getEventBus().on('notes:open-note', (payload) => received.push(payload));
    try {
      renderIt();
      await screen.findByTestId('roots');
      fireEvent.click(screen.getByTestId('do-context-menu-add'));

      await waitFor(() =>
        expect(notesCreate).toHaveBeenCalledWith({ notebook_id: 'nb-1', title: 'main.ts', content: 'hello' })
      );
      expect(notebooksCreate).not.toHaveBeenCalled();
      expect(received).toEqual([{ noteId: 'note-9' }]);
      expect(localStorage.getItem('aionui_notes_open_note')).toBe('note-9');
      expect(globalNavigate).toHaveBeenCalledWith('/notes');
    } finally {
      off();
    }
  });

  it('creates the default notebook first when the project has no notebooks', async () => {
    notebooksList.mockResolvedValue([]);
    notebooksCreate.mockResolvedValue({ id: 'nb-new', name: '我的笔记' });
    renderIt();
    await screen.findByTestId('roots');
    fireEvent.click(screen.getByTestId('do-context-menu-add'));

    await waitFor(() =>
      expect(notesCreate).toHaveBeenCalledWith({ notebook_id: 'nb-new', title: 'main.ts', content: 'hello' })
    );
    expect(notebooksCreate).toHaveBeenCalledWith({ name: 'settings.notesDefaultNotebook' });
  });

  it('二进制类型（图片）不读内容：笔记正文留空', async () => {
    renderIt();
    await screen.findByTestId('roots');
    fireEvent.click(screen.getByTestId('do-context-menu-add-image'));

    await waitFor(() =>
      expect(notesCreate).toHaveBeenCalledWith({ notebook_id: 'nb-1', title: 'logo.png', content: '' })
    );
    // 图片转成文本没有意义 —— 不该为它发读取请求。
    expect(readContent).not.toHaveBeenCalled();
  });

  it('目录没有正文：笔记只带标题', async () => {
    renderIt();
    await screen.findByTestId('roots');
    fireEvent.click(screen.getByTestId('do-context-menu-add-folder'));

    await waitFor(() => expect(notesCreate).toHaveBeenCalledWith({ notebook_id: 'nb-1', title: 'src', content: '' }));
    expect(readContent).not.toHaveBeenCalled();
  });

  it('surfaces an error and does not navigate when note creation fails', async () => {
    notesCreate.mockRejectedValue(new Error('boom'));
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderIt();
    await screen.findByTestId('roots');
    fireEvent.click(screen.getByTestId('do-context-menu-add'));

    await waitFor(() => expect(Message.error).toHaveBeenCalledWith('conversation.explorer.addToNoteFailed'));
    expect(globalNavigate).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('labels the item with the context-menu i18n key (a mistyped key must not pass)', async () => {
    renderIt();
    await screen.findByTestId('roots');
    // The label is the item's only user-visible text; the toast key sits one
    // namespace level away, so the two are easy to mix up.
    await waitFor(() =>
      expect(screen.getByTestId('context-menu-add-label').textContent).toBe(
        'conversation.explorer.contextMenu.addToNote'
      )
    );
  });

  it('does not offer the item on a pe root (project binding, not content)', async () => {
    renderIt();
    await screen.findByTestId('roots');
    fireEvent.click(screen.getByTestId('do-context-menu-root'));
    await waitFor(() => expect(screen.getByTestId('context-menu-root-count').textContent).toBe('0'));
  });
});
