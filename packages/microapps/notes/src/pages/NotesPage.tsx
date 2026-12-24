/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Message } from '@arco-design/web-react';
import { AppIcon, AsyncBoundary, ConfirmModal, EmptyState, cx } from '@aionui/ui';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppContext } from '../AppContext';
import { useKnowledgeBaseOptions } from '../hooks/useKnowledgeBaseOptions';
import { useNotebookList } from '../hooks/useNotebookList';
import { useNotesEditor } from '../hooks/useNotesEditor';
import { isSelectionSnapshotAlive } from '../hooks/notesAiSelection';
import { uploadNoteToKnowledgeBase, type KnowledgeBaseOption } from '../api/knowledgeBases';
import type { NoteItem } from '../api/types';
import { isStandaloneMockActive, mockUploadDocumentToKnowledgeBase } from '../__qiankun__/standaloneMock';
import AiWritePanel from '../components/AiWritePanel';
import NotesListPanel from '../components/NotesListPanel';
import StandaloneMockNotice from '../components/StandaloneMockNotice';
import VditorEditor, { type NoteSelection, type VditorEditorHandle } from '../components/VditorEditor';
import { resolveNoteMarkdown } from './resolveNoteMarkdown';
import styles from './NotesPage.module.css';

const NotesPage: React.FC = () => {
  const { t } = useTranslation();
  const ctx = useAppContext();
  const [deleteNoteId, setDeleteNoteId] = useState<string | null>(null);
  // 「AI 帮写」面板的展开状态 —— 面板是纯展示组件，状态留在页面这一层。
  const [aiWriteOpen, setAiWriteOpen] = useState(false);
  // 编辑器句柄 —— 「AI 帮写」的结果回填（替换选中 / 插入下方）要调它。
  const editorRef = useRef<VditorEditorHandle | null>(null);
  // 编辑器当前选区 —— 面板据此显示「引用选区」chip。
  const [noteSelection, setNoteSelection] = useState<NoteSelection | null>(null);

  /*
   * 选区上报的**快照**处理。
   *
   * 用户划词后点进面板输入框打字，编辑器里的选区会被清空（折叠成光标），
   * selectionchange 会以「空上报」触发。空上报一律清掉的话，面板已经拿到的
   * 引用会被冲掉 —— 所以不能无条件清。
   *
   * 但**也不能无条件留**：用户把选中的文字**删掉**，同样是空上报。
   * 无条件留就会让引用框继续显示「已经被删掉的那段文字」，而且那个快照的
   * Range 已经悬空 —— 点「替换选中内容」会替换掉残留的别的文字，
   * 插入位置也不对。
   *
   * 判据 = 快照是否**仍然指向它当初引用的内容**（见 isSelectionSnapshotAlive）。
   * 真机量测过：光标折叠时快照内容没变 → 留 ✓；删除后内容变了 → 清 ✓。
   * 真正的「没有引用」仍由面板在发送 / 新会话时通过 onQuoteConsumed 告诉我们。
   */
  const handleNoteSelectionChange = useCallback((next: NoteSelection | null) => {
    setNoteSelection((prev) => {
      if (next && next.text.trim()) return next;
      // 空上报：快照还活着就留着（用户只是点了别处），悬空了就清掉（内容被删了）。
      return isSelectionSnapshotAlive(prev) ? prev : null;
    });
  }, []);

  // Arco 把 useMessage 的返回方法标成可选(见知识库微应用 useKnowledgeBaseEditor
  // 里的同一个处理),这里统一当成必选来用。
  const [messageApi, messageContext] = Message.useMessage({ maxCount: 3 });
  const message = messageApi as Required<typeof messageApi>;

  const list = useNotebookList();
  // 「添加到知识库」下拉里的知识库列表:页面级状态,菜单只负责渲染。
  const knowledgeBases = useKnowledgeBaseOptions();
  const editor = useNotesEditor({
    notes: list.notes,
    updateNoteContent: list.updateNoteContent,
    loadNoteContent: list.loadNoteContent,
    renameNote: list.renameNote,
  });
  const { activeNote } = editor;

  /*
   * 切笔记 —— 两件事要跟着重置:
   * 1. 旧笔记的选区快照不能残留在新笔记上;
   * 2. **「AI 帮写」面板收起** —— 每条笔记一条会话,面板开着切到别的笔记会
   *    换掉里面正在进行的会话,用户容易以为刚才那段对话丢了。
   *    想在新笔记里继续用,重新点开即可。
   */
  useEffect(() => {
    setNoteSelection(null);
    setAiWriteOpen(false);
  }, [activeNote?.id]);

  /**
   * 新建笔记 —— 界面上没有笔记本层级了,笔记统一落到第一个笔记本;
   * 一个笔记本都没有时先建一个默认笔记本,让笔记有落点。
   */
  const handleCreateNote = useCallback(async () => {
    const title = t('settings.notesUntitled', { defaultValue: 'Untitled note' });
    try {
      const notebookId = list.notebooks[0]?.id;
      if (!notebookId) {
        const notebook = await list.createNotebook(t('settings.notesDefaultNotebook', { defaultValue: 'My notes' }));
        const created = await list.createNote(notebook.id, title);
        editor.selectNote(created.id);
        return;
      }
      const created = await list.createNote(notebookId, title);
      editor.selectNote(created.id);
    } catch (error) {
      console.error('[NotesPage] create note failed', error);
    }
  }, [editor, list, t]);

  /**
   * 模型改过当前笔记 —— 重新拉一遍。
   *
   * 模型是用内置笔记 MCP 改的**后端**那一份；编辑器里显示的还是打开这篇
   * 笔记时拉下来的那一份。不刷新的话用户会看到「模型说改好了，正文却没动」，
   * 更糟的是用户接着编辑保存，会把模型的修改整个盖掉。
   *
   * 刷新后 `activeNote.content` 变了，编辑器自己会 setValue（见 VditorEditor
   * 里那个跟着 `value` prop 走的 effect）—— 这里不用碰编辑器。
   */
  const handleNoteWrite = useCallback(() => {
    const id = editor.activeNoteId;
    if (!id) return;
    void list.refreshNote(id).catch((error: unknown) => {
      console.error('[NotesPage] refresh note after AI write failed:', error);
    });
  }, [editor.activeNoteId, list]);

  const requestDeleteNote = useCallback(
    (id: string) => {
      if (activeNote?.id === id) editor.deselectNote();
      setDeleteNoteId(id);
    },
    [activeNote, editor]
  );

  const handleDeleteConfirm = useCallback(() => {
    if (!deleteNoteId) return;
    void list.deleteNote(deleteNoteId);
    setDeleteNoteId(null);
  }, [deleteNoteId, list]);

  const handleDeleteCancel = useCallback(() => setDeleteNoteId(null), []);

  /** 右键菜单「移动到笔记本」—— 把笔记挪到另一个分组。 */
  const handleMoveNoteToNotebook = useCallback(
    (id: string, notebookId: string) => {
      void list.moveNoteToNotebook(id, notebookId);
    },
    [list]
  );

  /**
   * 新建分组。
   *
   * `moveNoteId` 不为空时(右键菜单「移动到笔记本 › 新建笔记本」),建好把这条
   * 笔记挪进新分组;分组区的「+」新建出来的是空分组。
   */
  const handleCreateNotebook = useCallback(
    async (name: string, moveNoteId: string | null) => {
      try {
        const notebook = await list.createNotebook(name);
        if (moveNoteId) await list.moveNoteToNotebook(moveNoteId, notebook.id);
      } catch (error) {
        console.error('[NotesPage] create notebook failed', error);
      }
    },
    [list]
  );

  /** 重命名分组。 */
  const handleRenameNotebook = useCallback(
    async (id: string, name: string) => {
      try {
        await list.renameNotebook(id, name);
      } catch (error) {
        console.error('[NotesPage] rename notebook failed', error);
      }
    },
    [list]
  );

  /** 删除分组 —— 连同组里的笔记一起没了。 */
  const handleDeleteNotebook = useCallback(
    async (id: string) => {
      try {
        await list.deleteNotebook(id);
      } catch (error) {
        console.error('[NotesPage] delete notebook failed', error);
      }
    },
    [list]
  );

  /**
   * 右键菜单「添加到知识库 › 某个知识库」。
   *
   * 流程:取笔记正文(markdown)→ 当成 .md 文件上传到目标知识库。
   * 正文本就不在列表接口里,只有 `notes.raw` 这一条通道 —— 见
   * `resolveNoteMarkdown`。
   */
  const handleAddToKnowledgeBase = useCallback(
    async (knowledgeBase: KnowledgeBaseOption, note: NoteItem) => {
      try {
        const markdown = await resolveNoteMarkdown({
          note,
          activeNoteId: editor.activeNoteId,
          activeNote: editor.activeNote,
          loadNoteContent: list.loadNoteContent,
        });
        const fileName = `${(note.title || 'note').replace(/[\\/:*?"<>|]/g, '_')}.md`;
        if (isStandaloneMockActive()) {
          // 独立运行模式没有后端 —— 假装上传成功。
          mockUploadDocumentToKnowledgeBase({
            knowledgeBaseId: knowledgeBase.id,
            fileName,
            bytes: markdown.length,
          });
        } else {
          await uploadNoteToKnowledgeBase({
            knowledgeBaseId: knowledgeBase.id,
            token: ctx.token,
            fileName,
            markdown,
            baseApi: ctx.baseApi,
          });
        }
        message.success(t('settings.notesContextMenuKnowledgeBaseAddSuccess', { defaultValue: '已添加到知识库' }));
      } catch (error) {
        console.error('[NotesPage] 加入知识库失败', error);
        message.error(t('settings.notesContextMenuKnowledgeBaseAddFailed', { defaultValue: '添加到知识库失败' }));
      }
    },
    [ctx.token, editor, list, message, t]
  );

  return (
    /*
     * 根节点是**列**:最上面是独立运行模式的「演示数据」提示条(被 shell 托管时
     * 它返回 null,不占位),下面一行才是「列表 + 编辑器」。
     *
     * 高度链:外层 h-full → 行 flex-1 + min-h-0 → 列表面板 height:100% / 编辑器
     * flex-1。少任何一环,子应用都会退化成内容高度(下方留白)。
     *
     * loading / error 交给共享层的 `AsyncBoundary` 渲染 —— 它固定「loading >
     * error > content」的优先级,顺带保证出错时不会把上一次的列表露出来。
     */
    <AsyncBoundary
      loading={list.loading}
      error={list.error}
      errorContent={t('common.error', { defaultValue: 'Error' })}
      className='h-full min-h-0 justify-center'
    >
      <div className='flex h-full min-h-0 flex-col overflow-hidden bg-transparent'>
        <StandaloneMockNotice />
        {messageContext}
        <div className='flex min-h-0 flex-1 overflow-hidden'>
          <NotesListPanel
            notes={list.notes}
            notebooks={list.notebooks}
            activeNoteId={editor.activeNoteId}
            onSelectNote={editor.selectNote}
            onCreateNote={() => void handleCreateNote()}
            onToggleStar={(id) => void list.toggleNoteStar(id)}
            onRenameNote={list.renameNote}
            onDeleteNote={requestDeleteNote}
            onMoveNoteToNotebook={handleMoveNoteToNotebook}
            onCreateNotebook={handleCreateNotebook}
            onRenameNotebook={handleRenameNotebook}
            onDeleteNotebook={handleDeleteNotebook}
            knowledgeBaseMenu={knowledgeBases}
            onRequestKnowledgeBases={knowledgeBases.ensureLoaded}
            onAddToKnowledgeBase={handleAddToKnowledgeBase}
          />
          <div className='flex min-w-0 flex-1 flex-col'>
            <div className={cx(styles.editorContainer, aiWriteOpen && styles.editorContainerPanelOpen)}>
              {activeNote ? (
                <VditorEditor
                  key={activeNote.id}
                  ref={editorRef}
                  noteId={activeNote.id}
                  value={activeNote.content ?? ''}
                  onChange={(value) => void editor.handleContentChange(activeNote.id, value)}
                  onBlur={() => editor.commitTitle(activeNote.id)}
                  onLeaveFirstLine={(content) => editor.commitTitle(activeNote.id, content)}
                  onSelectionChange={handleNoteSelectionChange}
                  theme={ctx.theme}
                  placeholder={t('settings.notesPlaceholder', { defaultValue: 'Start writing in Markdown...' })}
                />
              ) : (
                <EmptyState
                  icon={<AppIcon name='notes' size={48} />}
                  title={t('settings.notesNoSelection', { defaultValue: 'Select a note to start editing' })}
                  description={t('settings.notesNoSelectionHint', {
                    defaultValue: 'Choose a note from the sidebar, or create a new one.',
                  })}
                />
              )}
              {/*
               * 「AI 帮写」入口 —— 贴在编辑区右上角，视觉上就是工具栏最右端。
               * 没有选中笔记时不显示（没有正文可帮写）；面板展开时按钮隐藏
               * （设计稿规则），收起后自动回来。
               */}
              {!aiWriteOpen && activeNote && (
                <Button
                  className={styles.aiWriteToggle}
                  onClick={() => setAiWriteOpen(true)}
                  aria-label={t('settings.notesAiWrite', { defaultValue: 'AI Write' })}
                  title={t('settings.notesAiWrite', { defaultValue: 'AI Write' })}
                  data-testid='notes-ai-write-toggle'
                >
                  <AppIcon name='assistant-brand' size={18} />
                  <span className={styles.aiWriteToggleLabel}>
                    {t('settings.notesAiWrite', { defaultValue: 'AI Write' })}
                  </span>
                </Button>
              )}
            </div>
          </div>
          {aiWriteOpen && (
            <AiWritePanel
              key={activeNote?.id}
              noteId={activeNote?.id ?? ''}
              noteTitle={activeNote?.title}
              locale={ctx.locale}
              onClose={() => setAiWriteOpen(false)}
              editorRef={editorRef}
              selection={noteSelection}
              onQuoteConsumed={() => setNoteSelection(null)}
              onNoteWrite={handleNoteWrite}
            />
          )}
          <ConfirmModal
            visible={deleteNoteId !== null}
            title={t('settings.notesDeleteNote', { defaultValue: 'Delete Note' })}
            description={t('settings.notesDeleteNoteConfirm', {
              defaultValue: 'Are you sure you want to delete this note?',
            })}
            okText={t('common.delete', { defaultValue: 'Delete' })}
            cancelText={t('common.cancel', { defaultValue: 'Cancel' })}
            danger
            onCancel={handleDeleteCancel}
            onOk={handleDeleteConfirm}
          />
        </div>
      </div>
    </AsyncBoundary>
  );
};

export default NotesPage;
