/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * knowledge-base micro-app → 主进程 IPC bridge 访问层
 *
 * 背景
 * ====
 * qiankun 2.x 用 Proxy 包装子应用域的 `window`,host 安装的全局(`window.ipcBridge`)
 * 在沙箱里读不到。shell 在 `MicroAppHost` 调 `loadMicroApp` 之前把 `ipcBridge`
 * 挂到真实 window 上,见
 * `packages/desktop/src/renderer/micro-app/services/expose-ipc-bridge.ts`。
 *
 * 解法与 notes / meeting-recording 完全一致:间接 eval `(0, eval)('window')` 拿
 * 到真正的 global window。工厂 `createIpcResolver` 来自
 * `@aionui/microapp-shared`(见该文件顶部长注释),共享包内的 Map 缓存保证
 * 重复调用不会重复 eval。
 *
 * 类型对齐
 * ========
 * 这里只声明 knowledge-base 真正调用的方法,参数 / 返回 shape 与主进程
 * `packages/desktop/src/common/adapter/ipcBridge.ts` 中同名 provider 100% 对齐:
 *
 * - `dialog.showOpen`           → `bridge.buildProvider<string[]|undefined, ShowOpenOptions>('show-open')`
 * - `fs.getImageBase64`         → `httpPost<string|null, { path; workspace? }>('/api/fs/image-base64')`
 * - `shell.openExternal`        → `httpPost<void, string>('/api/shell/open-external')`
 * - `acpConversation.getManagedAgents` → `httpGet<ManagedAgent[], void>('/api/agents/management')`
 * - `conversation.create` / `sendMessage` / `stop` → 主应用新会话页用的同一套会话接口
 * - `conversation.responseStream` → 会话增量流（WS `message.stream`）
 * - `database.getConversationMessages` → `httpGet<MessageCursorPage, void>('/api/conversations/:id/messages')`
 * - `assistants.list`           → `httpGet<Assistant[], void>('/api/assistants')`
 * - `mode.listProviders`        → `httpGet<IProvider[], void>('/api/providers')`
 *
 * 注意:agent 目录的真实 window key 是 `acpConversation`(不是 `agents`),这里
 * 保留同名以便从 shell 复制过来的 `agentTypes` / `agentLogo` 调用形状不变。
 */

import { createIpcResolver } from '@aionui/microapp-shared';
import type { AiHistoryPage } from '@aionui/ui';

type InvokeFn<TParams, TResult> = (params: TParams) => Promise<TResult>;

/**
 * 一页历史消息 —— 直接用共享层的类型，不另起一份。
 *
 * 微应用可以 import `@aionui/ui`（那是共享层，反向依赖才被禁止），
 * 所以历史消息的形状**只有一份定义** —— 共享层的 `AiHistoryPage`
 * 与后端 `MessageCursorPage` 对齐。
 */
export type { AiHistoryPage };

/**
 * `dialog.showOpen` 的入参。这里不用 Electron 的 `OpenDialogOptions`(微应用不
 * 依赖 electron 类型),改为等价的结构化窄类型;shell 侧的 provider 是
 * `as typeof nativeShowOpen.invoke` 强转过的,运行时不做校验。
 */
export type ShowOpenOptions = {
  defaultPath?: string;
  properties?: string[];
  filters?: Array<{ name: string; extensions: string[] }>;
};

/** Align with `ipcBridge.dialog` in `packages/desktop/src/common/adapter/ipcBridge.ts`. */
export interface DialogBridge {
  showOpen: { invoke: (options?: ShowOpenOptions) => Promise<string[] | undefined> };
}

/** Align with `ipcBridge.fs` in `packages/desktop/src/common/adapter/ipcBridge.ts`. */
export interface FsBridge {
  getImageBase64: { invoke: InvokeFn<{ path: string; workspace?: string }, string | null> };
}

/** Align with `ipcBridge.shell` in `packages/desktop/src/common/adapter/ipcBridge.ts`. */
export interface ShellBridge {
  openExternal: { invoke: InvokeFn<string, void> };
}

/**
 * Align with `ipcBridge.acpConversation` in
 * `packages/desktop/src/common/adapter/ipcBridge.ts`.
 *
 * 返回类型刻意保持 `unknown[]`:shell 侧声明的是
 * `ManagedAgent[]`(定义在 `@/renderer/utils/model/agentTypes`,属于 shell 模块),
 * 微应用不能 import 它。`agentTypes.fetchManagedAgents` / `agentLogo.fetchAgentLogos`
 * 本来就自己做 `as ManagedAgent[]` 强转,这里保持一致的宽松形状。
 */
export interface AcpConversationBridge {
  /** 无参数 GET `/api/agents/management`。 */
  getManagedAgents: { invoke: (params?: void) => Promise<unknown[]> };
}

/**
 * Align with `ipcBridge.conversation` in
 * `packages/desktop/src/common/adapter/ipcBridge.ts`.
 *
 * 「问知识库」走**主应用新会话页同一套会话接口**：
 * 建会话 → 发消息 → 收增量流。检索靠建会话时内联的 knowledge-server
 * MCP 快照（`extra.selected_session_mcp_servers`）—— 后端唯一可靠的
 * MCP 挂载通道，它在 `sendMessage` 里挂是无效的（后端那个请求体没有
 * `selected_mcp_server_ids` 字段）。
 */
export interface ConversationBridge {
  create: {
    invoke: (params: KbCreateConversationParams) => Promise<{ id: string; name?: string }>;
  };
  sendMessage: {
    invoke: (params: { input: string; conversation_id: string }) => Promise<{ msg_id: string; turn_id?: string }>;
  };
  stop: { invoke: (params: { conversation_id: string; turn_id?: string }) => Promise<unknown> };
  /** 会话增量流（WS `message.stream`）。所有会话共用一条流，按 conversation_id 过滤。 */
  responseStream: { on: (handler: (event: KbConversationStreamEvent) => void) => () => void };
}

/** 建会话时内联的 MCP server 快照 —— 形状与后端 `SessionMcpServer` 对齐。 */
export type KbMcpServerSnapshot = {
  id: string;
  name: string;
  transport: {
    type: 'sse' | 'http' | 'streamable_http';
    url: string;
    headers?: Record<string, string>;
  };
};

/** 建会话的入参 —— 与 shell 侧 `ICreateConversationParams` 对齐。 */
export type KbCreateConversationParams = {
  name?: string;
  /** 选中的模型（provider + 模型名）。 */
  model?: { id: string; use_model: string };
  /** 助手 —— 决定这条会话跑在哪个运行时（aionrs）上。 */
  assistant?: {
    id: string;
    locale?: string;
    conversation_overrides?: {
      mcp_ids?: string[];
      model?: string;
    };
  };
  extra?: {
    /**
     * 内联的 MCP server 快照 —— 知识库检索靠它。
     *
     * 后端 `build_runtime_mcp_snapshot` 直接把这份快照转成 MCP 配置注入
     * session，不查库。
     */
    selected_session_mcp_servers?: KbMcpServerSnapshot[];
    [key: string]: unknown;
  };
};

/**
 * Align with `ipcBridge.database` in
 * `packages/desktop/src/common/adapter/ipcBridge.ts`.
 *
 * 历史消息在 shell 侧挂在 `database` 命名空间下
 * （`getConversationMessages` → `GET /api/conversations/:id/messages`），
 * 不在 `conversation` 下 —— 这里保持同样的归属。
 */
export interface DatabaseBridge {
  getConversationMessages: {
    invoke: (params: { conversation_id: string; limit?: number }) => Promise<AiHistoryPage>;
  };
}

/** 会话流的一帧 —— 与 shell 侧 `IResponseMessage` 对齐。 */
export type KbConversationStreamEvent = {
  type: string;
  data?: unknown;
  msg_id?: string;
  turn_id?: string;
  conversation_id?: string;
};

/**
 * Align with `ipcBridge.assistants` in
 * `packages/desktop/src/common/adapter/ipcBridge.ts`.
 *
 * 「问知识库」要建一条 aionrs 会话 —— 助手列表给出可用的助手，其中
 * `agent.type === 'aionrs'` 的那些才是能挂 MCP 的运行时。
 */
export interface AssistantsBridge {
  list: { invoke: () => Promise<KbAssistant[]> };
  get: { invoke: (params: { id: string; locale?: string }) => Promise<KbAssistantDetail | null> };
}

/** 助手 —— 只声明「问知识库」用得到的字段。 */
export type KbAssistant = {
  id: string;
  name: string;
  enabled?: boolean;
  /** 助手来源 —— `builtin` / `generated` / `user`。 */
  source?: string;
  agent?: { type?: string; source?: string };
};

/**
 * 助手详情 —— 只声明「问知识库」用得到的字段。
 *
 * 默认模型就记在这里：`defaults.model` 是配置（`fixed` 固定某个模型 /
 * `auto` 记住上次用的），`preferences.last_model_id` 是 `auto` 模式下
 * 「上次用的」那个模型。
 */
export type KbAssistantDetail = {
  defaults?: { model?: { mode?: string; value?: string } };
  preferences?: { last_model_id?: string };
};

/**
 * Align with `ipcBridge.mode` in
 * `packages/desktop/src/common/adapter/ipcBridge.ts`.
 *
 * 模型下拉的数据源：与新会话页上方模型选择器**同一份 provider 列表**，
 * 只是这里的可用模型过滤规则也走同一份实现（`getAvailableModels`）。
 */
export interface ModeBridge {
  listProviders: { invoke: () => Promise<KbProvider[]> };
}

/** provider —— 只声明模型下拉用得到的字段。 */
export type KbProvider = {
  id: string;
  name: string;
  platform?: string;
  models?: string[];
  model_enabled?: Record<string, boolean>;
};

// ---------------------------------------------------------------------------
// Bridge-shape guards —— 一个「看起来像 invoke 的方法」就足以确认没有命中
// 过期 / 半初始化的对象(间接 eval 分支在无 ipcBridge 时返回 undefined)。
// ---------------------------------------------------------------------------

const looksLikeDialogBridge = (b: unknown): b is DialogBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as { showOpen?: { invoke?: unknown } }).showOpen?.invoke === 'function';
};

const looksLikeFsBridge = (b: unknown): b is FsBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as { getImageBase64?: { invoke?: unknown } }).getImageBase64?.invoke === 'function';
};

const looksLikeShellBridge = (b: unknown): b is ShellBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as { openExternal?: { invoke?: unknown } }).openExternal?.invoke === 'function';
};

const looksLikeAcpConversationBridge = (b: unknown): b is AcpConversationBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as { getManagedAgents?: { invoke?: unknown } }).getManagedAgents?.invoke === 'function';
};

export const looksLikeConversationBridge = (b: unknown): b is ConversationBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as Partial<ConversationBridge>;
  return (
    typeof candidate.create?.invoke === 'function' &&
    typeof candidate.sendMessage?.invoke === 'function' &&
    typeof candidate.stop?.invoke === 'function' &&
    typeof candidate.responseStream?.on === 'function'
  );
};

export const looksLikeDatabaseBridge = (b: unknown): b is DatabaseBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as Partial<DatabaseBridge>;
  return typeof candidate.getConversationMessages?.invoke === 'function';
};

const looksLikeAssistantsBridge = (b: unknown): b is AssistantsBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as Partial<AssistantsBridge>).list?.invoke === 'function';
};

const looksLikeModeBridge = (b: unknown): b is ModeBridge => {
  if (typeof b !== 'object' || b === null) return false;
  return typeof (b as Partial<ModeBridge>).listProviders?.invoke === 'function';
};

const resolveDialog = createIpcResolver<DialogBridge>(
  'dialog',
  looksLikeDialogBridge,
  '[knowledge-base microapp] ipcBridge.dialog is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveFs = createIpcResolver<FsBridge>(
  'fs',
  looksLikeFsBridge,
  '[knowledge-base microapp] ipcBridge.fs is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveShell = createIpcResolver<ShellBridge>(
  'shell',
  looksLikeShellBridge,
  '[knowledge-base microapp] ipcBridge.shell is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveAcpConversation = createIpcResolver<AcpConversationBridge>(
  'acpConversation',
  looksLikeAcpConversationBridge,
  '[knowledge-base microapp] ipcBridge.acpConversation is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveConversation = createIpcResolver<ConversationBridge>(
  'conversation',
  looksLikeConversationBridge,
  '[knowledge-base microapp] ipcBridge.conversation is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveDatabase = createIpcResolver<DatabaseBridge>(
  'database',
  looksLikeDatabaseBridge,
  '[knowledge-base microapp] ipcBridge.database is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveAssistants = createIpcResolver<AssistantsBridge>(
  'assistants',
  looksLikeAssistantsBridge,
  '[knowledge-base microapp] ipcBridge.assistants is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const resolveMode = createIpcResolver<ModeBridge>(
  'mode',
  looksLikeModeBridge,
  '[knowledge-base microapp] ipcBridge.mode is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

/**
 * 便捷访问器,保持 shell 的静态 import 形状。属性访问
 * (`ipcBridge.dialog.showOpen.invoke(...)`)通过 getter 保留,调用方无需知道
 * resolver 工厂的存在。
 */
export const ipcBridge = {
  get dialog(): DialogBridge {
    return resolveDialog();
  },
  get fs(): FsBridge {
    return resolveFs();
  },
  get shell(): ShellBridge {
    return resolveShell();
  },
  get acpConversation(): AcpConversationBridge {
    return resolveAcpConversation();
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
};
// ---------------------------------------------------------------------------
// 后端 base url —— `platform.resolveBackendAssetUrl` 需要把后端相对路径
// (`/api/...` / `/assets/...`)展开成绝对地址。逻辑与 shell 侧
// `packages/desktop/src/common/adapter/httpBridge.ts` 的 `getBaseUrl()` 保持一致:
// Electron 走 `http://127.0.0.1:<__backendPort>`,WebUI 浏览器模式走同源空串。
// ---------------------------------------------------------------------------

/** Fallback port — 与 httpBridge 的 `getBackendPort()` 保持一致。 */
const FALLBACK_BACKEND_PORT = 13400;

/**
 * 取到「真正的」global window(绕过 qiankun Proxy)。
 * 间接 eval 是唯一在 global scope 执行的 eval 形式,qiankun 拦不住。
 */
function getRealWindow(): (Window & typeof globalThis) | undefined {
  try {
    // eslint-disable-next-line no-eval
    return (0, eval)('window') as Window & typeof globalThis;
  } catch {
    return undefined;
  }
}

/**
 * 优先返回真实 global window;间接 eval 被 CSP `unsafe-eval` 锁死时退回沙箱
 * window(此时 shell 本来就没注入 ipcBridge,后续调用会照常报错)。
 */
export function getShellWindow(): (Window & typeof globalThis) | undefined {
  return getRealWindow() ?? (typeof window !== 'undefined' ? window : undefined);
}

function getBackendPortFromWindow(): number | undefined {
  return (getShellWindow() as { __backendPort?: number } | undefined)?.__backendPort;
}

function getBackendPort(): number {
  const port = getBackendPortFromWindow();
  if (port) return port;
  return (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort ?? FALLBACK_BACKEND_PORT;
}

/**
 * WebUI(浏览器)模式判定:没有 Electron preload,`window.__backendPort` 不存在,
 * 请求必须走同源(静态服务器负责把 `/api/*` 反代到后端)。
 */
function isWebUiBrowserMode(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && !getBackendPortFromWindow();
}

/** 后端 HTTP 根地址。与 shell `httpBridge.getBaseUrl()` 语义一致。 */
export function getBaseUrl(): string {
  if (isWebUiBrowserMode()) {
    return '';
  }
  return `http://127.0.0.1:${getBackendPort()}`;
}
