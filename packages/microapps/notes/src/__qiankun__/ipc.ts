/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * notes micro-app → 主进程 IPC bridge 访问层
 *
 * 走 `(0, eval)('window')` 绕过 qiankun 沙箱 Proxy,拿到 host 注入的
 * `window.ipcBridge.notebooks` / `window.ipcBridge.notes` /
 * `window.ipcBridge.conversation` / `window.ipcBridge.database` /
 * `window.ipcBridge.assistants` / `window.ipcBridge.mode`,与 meeting-recording
 * 同样的间接 eval 模式(参见 `packages/microapps/shared/src/qiankun/ipc.ts` 顶部
 * 长注释)。
 *
 * 数据通道
 * ========
 * 直接复用主进程已有的 HTTP `ipcBridge`(notebooks / notes / conversation /
 * database / assistants / mode;`conversation.responseStream` 另走 WS)——
 * `httpRequest` 内部用 `getBaseUrl()` 解析,Electron 模式下走
 * `http://127.0.0.1:<__backendPort>/api/...` 直连后端;WebUI 浏览器模式(无
 * `__backendPort`)下走 `''` 相对路径,行为与 monolithic 时代一致。
 *
 * 关键设计:不再让微应用自己 fetch + `baseApi`。原因见 plan:
 * Electron 模式下 `MicroAppBootstrap` 不跑 `startMicroApps` → `props.baseApi`
 * 是 undefined → 微应用 fetch 打到 Vite dev server → **404**。改用本桥接后,
 * 数据走主进程 HTTP client,绕开 `baseApi` 依赖。
 *
 * 类型对齐
 * ========
 * 6 个命名空间、22 个方法(`notebooks` 7 + `notes` 7 + `conversation` 4
 * + `database` 1 + `assistants` 2 + `mode` 1)。每个方法都能在主进程
 * `packages/desktop/src/common/adapter/ipcBridge.ts` 的同名 provider 里找到
 * 对应实现:
 *
 * - `notebooks.*`              → HTTP `/api/notebooks/*`
 * - `notes.*`                  → HTTP `/api/notes/*`
 * - `conversation.create`      → `POST /api/conversations`
 * - `conversation.sendMessage` → `POST /api/conversations/:id/messages`
 * - `conversation.stop`        → `POST /api/conversations/:id/cancel`
 * - `conversation.responseStream` → WS `message.stream`
 * - `database.getConversationMessages` → `GET /api/conversations/:id/messages`
 * - `assistants.list` / `assistants.get` → `GET /api/assistants[/:id]`
 * - `mode.listProviders`       → `GET /api/providers`
 *
 * **收窄投影,不是 1:1 对齐**:这里只声明 notes 真正会读的字段,主进程返回的
 * 对象比声明的宽 —— 例如 `assistants.list` 主进程返回 25 字段的 `Assistant`,
 * 这里只投影 5 个(`id` / `name` / `enabled` / `source` / `agent`);同理,
 * 主进程那份 `AssistantDetail` 也远比这里声明的两个字段多。少声明的字段
 * 微应用用不到,但也意味着写错不会被 tsc 拦下来。
 *
 * `notebooks` / `notes` 的 `fromApi*` mapping 在主进程侧已完成,微应用侧拿到的
 * 已经是 `Notebook` / `NoteItem` 业务类型。
 */
import { createIpcResolver } from '@aionui/microapp-shared';
import type { AiHistoryPage, ConversationStreamEvent } from '@aionui/ui';
import type { Notebook, NoteItem } from '../api/types';

type InvokeFn<TParams, TResult> = (params: TParams) => Promise<TResult>;

/** Align with `ipcBridge.notebooks` in `packages/desktop/src/common/adapter/ipcBridge.ts`. */
export interface NotebooksBridge {
  list: { invoke: InvokeFn<void, Notebook[]> };
  get: { invoke: InvokeFn<{ id: string }, { notebook: Notebook; notes: NoteItem[] }> };
  create: { invoke: InvokeFn<{ name: string; description?: string }, Notebook> };
  update: { invoke: InvokeFn<{ id: string; name?: string; description?: string | null }, Notebook> };
  delete: { invoke: InvokeFn<{ id: string }, void> };
  listNotes: { invoke: InvokeFn<{ id: string }, NoteItem[]> };
  createNote: {
    invoke: InvokeFn<
      { notebook_id: string; title: string; content?: string; tags?: string[]; summary?: string },
      NoteItem
    >;
  };
}

/** Align with `ipcBridge.notes` in `packages/desktop/src/common/adapter/ipcBridge.ts`. */
export interface NotesBridge {
  list: { invoke: InvokeFn<ListNotesBridgeParams, NoteItem[]> };
  get: { invoke: InvokeFn<{ id: string }, NoteItem> };
  /** Full Markdown body. Returns '' on orphan rows. */
  raw: { invoke: InvokeFn<{ id: string }, string> };
  create: { invoke: InvokeFn<CreateNoteBridgeParams, NoteItem> };
  /** `params` is `UpdateNoteParams & { id: string }` — id is required by the IPC path. */
  update: { invoke: InvokeFn<UpdateNoteBridgeParams, NoteItem> };
  delete: { invoke: InvokeFn<{ id: string }, void> };
  star: { invoke: InvokeFn<{ id: string }, boolean> };
}

/**
 * Align with `ipcBridge.conversation` in
 * `packages/desktop/src/common/adapter/ipcBridge.ts`.
 *
 * The "AI write" panel talks to the exact same backend as the main app AI
 * chat and the knowledge-base chat: one conversation, `conversation.sendMessage`
 * asks the question and `conversation.responseStream` carries the reply.
 *
 * The only difference from the knowledge-base flow is that no MCP snapshot is
 * attached when the conversation is created — writing help is a plain LLM
 * conversation and needs no knowledge retrieval.
 */
export interface ConversationBridge {
  create: { invoke: (params: NotesCreateConversationParams) => Promise<{ id: string; name?: string }> };
  sendMessage: {
    invoke: (params: { input: string; conversation_id: string }) => Promise<{ msg_id: string; turn_id?: string }>;
  };
  stop: { invoke: (params: { conversation_id: string; turn_id?: string }) => Promise<unknown> };
  /** Conversation event stream (WS `message.stream`). Shared by all conversations — filter by `conversation_id`. */
  responseStream: { on: (handler: (event: NotesConversationStreamEvent) => void) => () => void };
}

/**
 * Conversation creation params — aligned with the shell-side `ICreateConversationParams`.
 *
 * `extra` is **required**. Writing help inlines the built-in notes MCP snapshot
 * so the model in the panel can reach the user's own notes.
 *
 * Why required: the backend rejects a create request whose body has no `extra`
 * key at all — `POST /api/conversations` answers `400 BAD_REQUEST`
 * ("Invalid JSON request body"). Verified against a local AionCore:
 * the same body without `extra` fails, with `extra: {}` succeeds.
 *
 * Why empty: writing help is a plain LLM conversation — it attaches no MCP
 * snapshot. (The knowledge-base flow does put one in `extra` — it inlines the
 * knowledge-server MCP snapshot at creation time, the only MCP mount channel
 * the backend honours.) "No MCP snapshot" means an empty `extra`, **not** a
 * missing one.
 */
export type NotesCreateConversationParams = {
  name?: string;
  /** The selected model (provider id + model name). */
  model?: { id: string; use_model: string };
  /** The assistant — decides which runtime (aionrs) the conversation runs on. */
  assistant?: { id: string; locale?: string };
  /** Required by the backend — pass `{}` when there is nothing to attach. */
  extra: Record<string, unknown>;
};

/**
 * One frame of the conversation stream — the shared-layer type (same shape as
 * the shell-side `IResponseMessage`), re-exported under a notes-local alias so
 * this module keeps a single vocabulary for its own bridge signatures.
 */
export type NotesConversationStreamEvent = ConversationStreamEvent;

/**
 * Align with `ipcBridge.database` — conversation history
 * (`GET /api/conversations/:id/messages`).
 */
export interface DatabaseBridge {
  getConversationMessages: {
    invoke: (params: { conversation_id: string; limit?: number }) => Promise<AiHistoryPage>;
  };
}

/** Align with `ipcBridge.assistants` — assistant list and detail. */
export interface AssistantsBridge {
  list: { invoke: () => Promise<NotesAssistant[]> };
  get: { invoke: (params: { id: string; locale?: string }) => Promise<NotesAssistantDetail | null> };
}

/** Assistant — only the fields needed to pick a default assistant are declared. */
export type NotesAssistant = {
  id: string;
  name: string;
  enabled?: boolean;
  source?: string;
  agent?: { type?: string; source?: string };
};

/** Assistant detail — the default model lives here (the list endpoint returns neither `defaults` nor `preferences`). */
export type NotesAssistantDetail = {
  defaults?: { model?: { mode?: string; value?: string } };
  preferences?: { last_model_id?: string };
};

/** Align with `ipcBridge.mode` — the data source for the model dropdown (`GET /api/providers`). */
export interface ModeBridge {
  listProviders: { invoke: () => Promise<NotesProvider[]> };
}

/**
 * Align with `ipcBridge.notesMcp` — the built-in notes MCP server as a
 * ready-made session snapshot.
 *
 * A builtin MCP row never reaches an agent through the repo-backed resolver:
 * it can only be attached by inlining a session snapshot when the
 * conversation is created. The row carries the machine-specific script path,
 * so the shell resolves it and hands over the finished snapshot — the
 * micro-app neither knows the server's name nor how to recognise it.
 */
export interface NotesMcpBridge {
  getSessionSnapshot: { invoke: () => Promise<NotesMcpSnapshot | null> };
}

/** The inline session snapshot — aligned with the backend's `SessionMcpServer`. */
export type NotesMcpSnapshot = {
  id: string;
  name: string;
  transport: {
    type: 'stdio' | 'http' | 'sse' | 'streamable_http';
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    headers?: Record<string, string>;
  };
};

/** Provider — only the fields needed by the model dropdown are declared. */
export type NotesProvider = {
  id: string;
  name: string;
  platform?: string;
  models?: string[];
  model_enabled?: Record<string, boolean>;
};

// ---------------------------------------------------------------------------
// Bridge param types — flat shape that matches the IPC channel signatures
// ---------------------------------------------------------------------------

export interface ListNotesBridgeParams {
  notebook_id?: string;
  tag?: string;
  starred?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface CreateNoteBridgeParams {
  title: string;
  notebook_id?: string | null;
  content?: string;
  tags?: string[];
  summary?: string;
}

export interface UpdateNoteBridgeParams {
  id: string;
  title?: string;
  content?: string;
  notebook_id?: string | null;
  summary?: string | null;
  tags?: string[];
  star?: boolean;
}

// ---------------------------------------------------------------------------
// Resolver factories — bridge-shape guards match what meeting-recording uses
// (a method that *looks* like an invoke ensures we're not matching a stale
// partial object).
// ---------------------------------------------------------------------------

const looksLikeNotebooksBridge = (b: unknown): b is NotebooksBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as { list?: { invoke?: unknown } };
  return typeof candidate.list?.invoke === 'function';
};

const looksLikeNotesBridge = (b: unknown): b is NotesBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as { list?: { invoke?: unknown } };
  return typeof candidate.list?.invoke === 'function';
};

const resolveNotebooks = createIpcResolver<NotebooksBridge>(
  'notebooks',
  looksLikeNotebooksBridge,
  '[notes microapp] ipcBridge.notebooks is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveNotes = createIpcResolver<NotesBridge>(
  'notes',
  looksLikeNotesBridge,
  '[notes microapp] ipcBridge.notes is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const looksLikeConversationBridge = (b: unknown): b is ConversationBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as Partial<ConversationBridge>;
  return (
    typeof candidate.create?.invoke === 'function' &&
    typeof candidate.sendMessage?.invoke === 'function' &&
    typeof candidate.stop?.invoke === 'function' &&
    typeof candidate.responseStream?.on === 'function'
  );
};

const looksLikeDatabaseBridge = (b: unknown): b is DatabaseBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as Partial<DatabaseBridge>).getConversationMessages?.invoke === 'function';
};

const looksLikeAssistantsBridge = (b: unknown): b is AssistantsBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as Partial<AssistantsBridge>;
  return typeof candidate.list?.invoke === 'function' && typeof candidate.get?.invoke === 'function';
};

const looksLikeModeBridge = (b: unknown): b is ModeBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as Partial<ModeBridge>).listProviders?.invoke === 'function';
};

const resolveConversation = createIpcResolver<ConversationBridge>(
  'conversation',
  looksLikeConversationBridge,
  '[notes microapp] ipcBridge.conversation is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveDatabase = createIpcResolver<DatabaseBridge>(
  'database',
  looksLikeDatabaseBridge,
  '[notes microapp] ipcBridge.database is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveAssistants = createIpcResolver<AssistantsBridge>(
  'assistants',
  looksLikeAssistantsBridge,
  '[notes microapp] ipcBridge.assistants is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveMode = createIpcResolver<ModeBridge>(
  'mode',
  looksLikeModeBridge,
  '[notes microapp] ipcBridge.mode is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const looksLikeNotesMcpBridge = (b: unknown): b is NotesMcpBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as Partial<NotesMcpBridge>).getSessionSnapshot?.invoke === 'function';
};

const resolveNotesMcp = createIpcResolver<NotesMcpBridge>(
  'notesMcp',
  looksLikeNotesMcpBridge,
  '[notes microapp] ipcBridge.notesMcp is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

/**
 * Convenience accessor mirroring the static-import shape. Property access
 * (`ipcBridge.notebooks.list.invoke(...)`) is preserved through the getter
 * so callers don't need to know about the resolver function.
 */
export const ipcBridge = {
  get notebooks(): NotebooksBridge {
    return resolveNotebooks();
  },
  get notes(): NotesBridge {
    return resolveNotes();
  },
  get conversation(): ConversationBridge {
    return resolveConversation();
  },
  get database(): DatabaseBridge {
    return resolveDatabase();
  },
  get assistants(): AssistantsBridge {
    return resolveAssistants();
  },
  get mode(): ModeBridge {
    return resolveMode();
  },
  get notesMcp(): NotesMcpBridge {
    return resolveNotesMcp();
  },
};

// Re-export types so callers can `import type { Notebook } from '.../ipc'`
// instead of reaching into ../api/types directly. `AiHistoryPage` is the
// shared-layer history page shape — reuse it rather than declaring a copy.
export type { AiHistoryPage, Notebook, NoteItem };
