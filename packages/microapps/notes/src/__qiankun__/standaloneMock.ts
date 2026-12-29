/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * standalone(直接 `vite dev` 打开 7992)时的内存假 bridge
 *
 * 背景
 * ====
 * notes 的数据通道是宿主注入的 `window.ipcBridge.notebooks` / `.notes`。
 * 独立运行时没有宿主(也没有 Electron 主进程),bridge 根本不存在 ——
 * `__qiankun__/ipc.ts` 的 resolver 会直接抛错。而 `useNotebookList` 在
 * **渲染期**就取 bridge(`api/notebooks.ts` 里的 `const bridge = ipcBridge.notebooks`),
 * 于是整页被 React error boundary 接管,报 "Unexpected Application Error!"。
 *
 * 做法
 * ====
 * 独立运行时由 `main.ts` 把这份假 bridge 装到 `window.ipcBridge` 上 ——
 * 相当于「自己当自己的宿主」。装完之后 resolver 的间接 eval 分支照样命中,
 * 页面正常渲染,增删改查都作用在内存数据上,调 UI 不需要起 Electron + 后端。
 *
 * 边界
 * ====
 * - 只在 dev 装(见 `main.ts` 里的 `import.meta.env.DEV` 判断):生产产物由宿主
 *   提供真 bridge,万一脱离宿主直接打开,宁可报错也不要拿假数据糊弄人。
 * - 宿主已经注入过 bridge 时不覆盖(见 `installStandaloneMockBridge`)。
 * - 数据只在内存里:刷新页面即回到种子数据,不会写进用户的真实笔记本。
 */
import type {
  AssistantsBridge,
  ConversationBridge,
  CreateNoteBridgeParams,
  DatabaseBridge,
  ListNotesBridgeParams,
  ModeBridge,
  NotebooksBridge,
  NotesAssistant,
  NotesBridge,
  NotesConversationStreamEvent,
  NotesProvider,
  UpdateNoteBridgeParams,
} from './ipc';
import type { KnowledgeBaseOption, KnowledgeBaseScope } from '../api/knowledgeBases';
import type { NoteItem, Notebook } from '../api/types';

/** 内存里的假数据。notebooks / notes 一一对应,靠 `notebookId` 关联。 */
interface MockData {
  notebooks: Notebook[];
  notes: NoteItem[];
}

/** 种子数据:两本笔记本 + 四条笔记,够把侧栏 / 编辑器 / 空状态 / 目录面板都点一遍。 */
function createSeedData(): MockData {
  const createdAt = '2026-01-01T00:00:00.000Z';
  const updatedAt = '2026-01-01T00:00:00.000Z';

  const notebooks: Notebook[] = [
    {
      id: 'nb_mock_1',
      name: 'Inbox',
      description: 'Standalone dev mock notebook',
      createdAt,
      updatedAt,
    },
    {
      id: 'nb_mock_2',
      name: 'Work',
      description: '',
      createdAt,
      updatedAt,
    },
  ];

  const notes: NoteItem[] = [
    {
      id: 'nt_mock_1',
      title: 'Standalone dev',
      notebookId: 'nb_mock_1',
      filePath: 'notes/nt_mock_1.md',
      summary: 'How the mock bridge works',
      tags: ['mock'],
      star: false,
      content: '# Standalone dev\n\nThis note is served by the in-memory mock bridge.\n',
      createdAt,
      updatedAt,
    },
    {
      id: 'nt_mock_2',
      title: 'Try me',
      notebookId: 'nb_mock_1',
      filePath: 'notes/nt_mock_2.md',
      summary: '',
      tags: [],
      star: true,
      content: 'Rename me, star me, delete me — the mock keeps it all in memory.\n',
      createdAt,
      updatedAt,
    },
    {
      id: 'nt_mock_3',
      title: 'Meeting notes',
      notebookId: 'nb_mock_2',
      filePath: 'notes/nt_mock_3.md',
      summary: '',
      tags: ['mock', 'work'],
      star: false,
      content: '## Agenda\n\n- item 1\n- item 2\n',
      createdAt,
      updatedAt,
    },
    {
      // 目录功能的多层级标题样本 —— h1/h2/h3 混排 + 一个跳级(h1 直接到 h3),
      // 用来验缩进算的是**累积嵌套深度**(跳级只缩进一级、同级兄弟齐平)。
      // 假数据要打标(见 standaloneMock.ts 顶部约定),标题里点明它是演示数据。
      id: 'nt_mock_4',
      title: '目录演示：多层级标题',
      notebookId: 'nb_mock_2',
      filePath: 'notes/nt_mock_4.md',
      summary: '',
      tags: ['mock'],
      star: false,
      content: [
        '# 深圳院',
        '',
        '正文段落,不带 # 前缀 —— 不该进目录。',
        '',
        '## 一、整体交流情况',
        '',
        '### 1.1 已投入的ai创新',
        '',
        '正文段落,不是标题。',
        '',
        '# 二、最新进展',
        '',
        '### 2.1 跳级的小节',
        '',
        '```',
        '# 代码块里的 # 不算标题',
        '```',
        '',
      ].join('\n'),
      createdAt,
      updatedAt,
    },
  ];

  return { notebooks, notes };
}

const cloneNotebook = (notebook: Notebook): Notebook => ({ ...notebook });

const cloneNote = (note: NoteItem): NoteItem => ({ ...note, tags: [...note.tags] });

// ---------------------------------------------------------------------------
// 假知识库列表 —— 「添加到知识库」下拉用
// ---------------------------------------------------------------------------

/**
 * 独立运行时没有 AIPaaS,「添加到知识库」的下拉会一直空着 —— 补一份内存假数据,
 * 下拉才有东西可点(也能顺手验「加载更多」)。
 *
 * 名字都带「演示」字样,配合页面上那条「独立运行模式」提示条,不会被当成真实知识库。
 */
const MOCK_PERSONAL_KNOWLEDGE_BASES: KnowledgeBaseOption[] = [
  { id: 'kb_mock_personal_1', name: '演示知识库 · 产品文档', scope: 'personal', documentCount: 12 },
  { id: 'kb_mock_personal_2', name: '演示知识库 · 会议纪要', scope: 'personal', documentCount: 5 },
  { id: 'kb_mock_personal_3', name: '演示知识库 · 灵感收集', scope: 'personal' },
];

/** 共享库给 22 条 —— 够触发「加载更多」(每页 20 条)。 */
const MOCK_SHARED_KNOWLEDGE_BASES: KnowledgeBaseOption[] = Array.from({ length: 22 }, (_unused, index) => ({
  id: `kb_mock_shared_${index + 1}`,
  name: `演示共享知识库 ${index + 1}`,
  scope: 'shared' as const,
  owner: '演示同事',
  documentCount: index + 1,
}));

/**
 * 取一页假知识库(分页规则与真接口一致:按 `perPageSize` 切页)。
 */
export function createStandaloneMockKnowledgeBasePage(params: {
  scope: KnowledgeBaseScope;
  pageNo: number;
  perPageSize: number;
}): { items: KnowledgeBaseOption[]; total: number | null } {
  const all = params.scope === 'personal' ? MOCK_PERSONAL_KNOWLEDGE_BASES : MOCK_SHARED_KNOWLEDGE_BASES;
  const start = (params.pageNo - 1) * params.perPageSize;
  return { items: all.slice(start, start + params.perPageSize), total: all.length };
}

/**
 * 独立运行模式下的「上传文档」—— 没有后端,直接当作成功。
 *
 * 只打一行日志(知识库名、文件名、字节数),让人看得出传了什么。
 */
export function mockUploadDocumentToKnowledgeBase(params: {
  knowledgeBaseId: string;
  fileName: string;
  bytes: number;
}): void {
  console.info('[notes standalone mock] uploadDocument', params);
}

const now = (): string => new Date().toISOString();

/**
 * 剥掉传输层拼在用户原文后面的**隐藏选区提示**。
 *
 * 提示是给模型看的（`以下是用户在笔记中选中的内容…<note_selection>…`），
 * 假回复复述原文时必须先剥掉 —— 否则隐藏提示会原样出现在聊天气泡里。
 */
export const stripSelectionHint = (input: string): string => {
  const marker = '以下是用户在笔记中选中的内容';
  const index = input.indexOf(marker);
  return (index === -1 ? input : input.slice(0, index)).trim();
};

/**
 * 造一份内存 bridge。方法签名与 `__qiankun__/ipc.ts` 声明的
 * `NotebooksBridge` / `NotesBridge` 严格对齐(宿主那侧由
 * `withResponseMap(fromApi*)` 完成的反序列化,这里直接产出业务对象)。
 */
export function createStandaloneMockBridge(): {
  notebooks: NotebooksBridge;
  notes: NotesBridge;
  conversation: ConversationBridge;
  database: DatabaseBridge;
  assistants: AssistantsBridge;
  mode: ModeBridge;
} {
  const data = createSeedData();
  let sequence = 100;
  const nextId = (prefix: string): string => `${prefix}_mock_${++sequence}`;

  const findNotebook = (id: string): Notebook | undefined => data.notebooks.find((nb) => nb.id === id);
  const findNote = (id: string): NoteItem | undefined => data.notes.find((note) => note.id === id);
  const notesOf = (notebookId: string): NoteItem[] => data.notes.filter((note) => note.notebookId === notebookId);

  const makeNote = (params: {
    notebook_id?: string | null;
    title: string;
    content?: string;
    tags?: string[];
    summary?: string;
  }): NoteItem => {
    const id = nextId('nt');
    const timestamp = now();
    return {
      id,
      title: params.title,
      notebookId: params.notebook_id ?? null,
      filePath: `notes/${id}.md`,
      summary: params.summary ?? '',
      tags: params.tags ? [...params.tags] : [],
      star: false,
      content: params.content ?? '',
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  };

  const notebooks: NotebooksBridge = {
    list: {
      invoke: async () => data.notebooks.map(cloneNotebook),
    },
    get: {
      invoke: async ({ id }) => {
        const notebook = findNotebook(id);
        if (!notebook) throw new Error(`[notes standalone mock] notebook "${id}" not found`);
        return { notebook: cloneNotebook(notebook), notes: notesOf(id).map(cloneNote) };
      },
    },
    create: {
      invoke: async ({ name, description }) => {
        const timestamp = now();
        const notebook: Notebook = {
          id: nextId('nb'),
          name,
          description: description ?? '',
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        data.notebooks.push(notebook);
        return cloneNotebook(notebook);
      },
    },
    update: {
      invoke: async ({ id, name, description }) => {
        const notebook = findNotebook(id);
        if (!notebook) throw new Error(`[notes standalone mock] notebook "${id}" not found`);
        if (name !== undefined) notebook.name = name;
        // `description: null` 的语义是「清空」,对应成 undefined(字段可选)。
        if (description !== undefined) notebook.description = description ?? undefined;
        notebook.updatedAt = now();
        return cloneNotebook(notebook);
      },
    },
    delete: {
      invoke: async ({ id }) => {
        data.notebooks = data.notebooks.filter((nb) => nb.id !== id);
        data.notes = data.notes.filter((note) => note.notebookId !== id);
      },
    },
    listNotes: {
      invoke: async ({ id }) => notesOf(id).map(cloneNote),
    },
    createNote: {
      invoke: async (params: CreateNoteBridgeParams) => {
        const note = makeNote(params);
        data.notes.push(note);
        return cloneNote(note);
      },
    },
  };

  const notes: NotesBridge = {
    list: {
      invoke: async (params?: ListNotesBridgeParams) => {
        const { notebook_id, tag, starred, q, limit, offset } = params ?? {};
        let result = data.notes;
        if (notebook_id !== undefined) {
          result = result.filter((note) => note.notebookId === notebook_id);
        }
        if (tag !== undefined) {
          result = result.filter((note) => note.tags.includes(tag));
        }
        if (starred !== undefined) {
          result = result.filter((note) => note.star === starred);
        }
        if (q !== undefined && q !== '') {
          const needle = q.toLowerCase();
          result = result.filter(
            (note) => note.title.toLowerCase().includes(needle) || (note.content ?? '').toLowerCase().includes(needle)
          );
        }
        const start = offset ?? 0;
        const page = limit === undefined ? result.slice(start) : result.slice(start, start + limit);
        return page.map(cloneNote);
      },
    },
    get: {
      invoke: async ({ id }) => {
        const note = findNote(id);
        if (!note) throw new Error(`[notes standalone mock] note "${id}" not found`);
        return cloneNote(note);
      },
    },
    raw: {
      invoke: async ({ id }) => findNote(id)?.content ?? '',
    },
    create: {
      invoke: async (params: CreateNoteBridgeParams) => {
        const note = makeNote(params);
        data.notes.push(note);
        return cloneNote(note);
      },
    },
    update: {
      invoke: async ({ id, ...params }: UpdateNoteBridgeParams) => {
        const note = findNote(id);
        if (!note) throw new Error(`[notes standalone mock] note "${id}" not found`);
        if (params.title !== undefined) note.title = params.title;
        if (params.content !== undefined) note.content = params.content;
        if (params.notebook_id !== undefined) note.notebookId = params.notebook_id;
        if (params.summary !== undefined) note.summary = params.summary ?? undefined;
        if (params.tags !== undefined) note.tags = [...params.tags];
        if (params.star !== undefined) note.star = params.star;
        note.updatedAt = now();
        return cloneNote(note);
      },
    },
    delete: {
      invoke: async ({ id }) => {
        data.notes = data.notes.filter((note) => note.id !== id);
      },
    },
    star: {
      invoke: async ({ id }) => {
        const note = findNote(id);
        if (!note) throw new Error(`[notes standalone mock] note "${id}" not found`);
        note.star = !note.star;
        note.updatedAt = now();
        return note.star;
      },
    },
  };

  /*
   * 假会话桥 —— 让独立运行模式也能看到 AI 帮写的会话流。
   *
   * **回复内容带 `[Mock]` 标识** —— 假数据和真数据长得一样，不打标会被
   * 当成真实回复（页面上还有「独立运行模式」的提示条，两边一起看）。
   */
  const streamHandlers: Array<(event: NotesConversationStreamEvent) => void> = [];
  let conversationSequence = 0;

  const conversation: ConversationBridge = {
    create: {
      invoke: async (params) => {
        const id = `conv_mock_${++conversationSequence}`;
        return { id, name: params.name ?? id };
      },
    },
    sendMessage: {
      invoke: async ({ conversation_id, input }) => {
        const msgId = `msg_mock_${++conversationSequence}`;
        const turnId = `turn_mock_${++conversationSequence}`;
        /*
         * 假回复：把用户问的话复述一遍，并明确标出是假数据。
         * 分两段推 —— 顺便让打字机效果在独立运行模式下也能看到。
         *
         * 复述前先剥掉隐藏的选区提示 —— 那是给模型看的（`<note_selection>` 那段
         * 是传输层拼在原文后面的），复述到气泡里就是 bug。
         */
        const chunks = ['[Mock] ', `这是独立运行模式的假回复。`, `\n\n你问的是：${stripSelectionHint(input)}`];
        /*
         * 假数据也要能复现「模型只思考、正文一个字没给」的情况 ——
         * 问句里带 __empty 就走这条路：推思考、不推正文就结束。
         */
        const emptyAnswer = input.includes('__empty');
        /*
         * 先推一段「思考」—— 真实后端（aionrs）会先推 thought 帧，面板里
         * 会出现可折叠的思考块。独立运行模式也推一段，才能验到折叠交互。
         */
        setTimeout(() => {
          streamHandlers.forEach((handler) =>
            handler({
              type: 'thought',
              conversation_id,
              data: { description: '[Mock] 思考中：先看看这段文字讲了什么，再决定怎么改。' },
            })
          );
        }, 20);
        /*
         * 再推一段「工具执行中」—— 真实后端在模型调工具时也会推 tool_call 帧。
         * 这段时间既没有正文也没有思考，界面要据此提示「正在调用工具」，
         * 否则只剩一个走秒的计时器，看着像卡死。
         */
        setTimeout(() => {
          streamHandlers.forEach((handler) =>
            handler({
              type: 'tool_call',
              conversation_id,
              data: { name: 'read_file', status: 'running' },
            })
          );
        }, 80);
        if (emptyAnswer) {
          setTimeout(() => {
            streamHandlers.forEach((handler) => handler({ type: 'finish', conversation_id }));
          }, 200);
        }
        chunks.forEach((content, index) => {
          if (emptyAnswer) return;
          setTimeout(
            () => {
              streamHandlers.forEach((handler) => handler({ type: 'content', conversation_id, data: { content } }));
              if (index === chunks.length - 1) {
                streamHandlers.forEach((handler) => handler({ type: 'finish', conversation_id }));
              }
            },
            120 + index * 60
          );
        });
        return { msg_id: msgId, turn_id: turnId };
      },
    },
    stop: { invoke: async () => undefined },
    responseStream: {
      on: (handler) => {
        streamHandlers.push(handler);
        return () => {
          const index = streamHandlers.indexOf(handler);
          if (index >= 0) streamHandlers.splice(index, 1);
        };
      },
    },
  };

  const database: DatabaseBridge = {
    getConversationMessages: { invoke: async () => ({ items: [] }) },
  };

  const assistants: AssistantsBridge = {
    list: {
      invoke: async () =>
        [
          {
            id: 'assistant_mock_aionrs',
            name: '[Mock] BadouWork 管家',
            enabled: true,
            source: 'builtin',
            agent: { type: 'aionrs', source: 'internal' },
          },
        ] satisfies NotesAssistant[],
    },
    get: {
      invoke: async () => ({ defaults: { model: { mode: 'fixed', value: 'gpt-4o-mini' } } }),
    },
  };

  const mode: ModeBridge = {
    listProviders: {
      invoke: async () =>
        [{ id: 'mock_provider', name: '[Mock] 演示服务商', models: ['gpt-4o-mini'] }] satisfies NotesProvider[],
    },
  };

  return { notebooks, notes, conversation, database, assistants, mode };
}

/**
 * 当前是否装着内存假 bridge。
 *
 * UI 用它决定要不要显示「演示数据」提示条 —— 假数据和真数据长得一模一样
 * (同样是 Inbox / Work 两本笔记本),不标出来的话很容易被当成真实笔记本,
 * 也会让人误以为「嵌到主应用里数据丢了」。
 */
let standaloneMockActive = false;

/**
 * 内存假 bridge 是否正在生效。
 *
 * 只在**独立运行 + dev**下为 true(见 `main.ts`):此时没有宿主、也没有后端,
 * 页面上的一切都是内存里的种子数据。被 shell 托管时恒为 false。
 */
export function isStandaloneMockActive(): boolean {
  return standaloneMockActive;
}

/**
 * 把内存假 bridge 装到 `window.ipcBridge` 上。
 *
 * 宿主(shell)已经注入过 bridge 时**不覆盖** —— 真数据优先。
 *
 * @returns 是否真的装上了(没装 = 宿主已经有真 bridge,或不在浏览器环境)。
 */
export function installStandaloneMockBridge(): boolean {
  if (typeof window === 'undefined') return false;
  const carrier = window as unknown as { ipcBridge?: Record<string, unknown> };
  const existing = carrier.ipcBridge;
  if (existing && existing.notebooks) return false;

  const bridge = createStandaloneMockBridge();
  // `...existing`:existing 是 undefined 时展开也不会报错(等价于展开空对象)
  carrier.ipcBridge = {
    ...existing,
    notebooks: bridge.notebooks,
    notes: bridge.notes,
    conversation: bridge.conversation,
    database: bridge.database,
    assistants: bridge.assistants,
    mode: bridge.mode,
  };
  standaloneMockActive = true;
  // eslint-disable-next-line no-console
  console.info('[notes] standalone dev: using in-memory mock bridge (data resets on reload)');
  return true;
}
