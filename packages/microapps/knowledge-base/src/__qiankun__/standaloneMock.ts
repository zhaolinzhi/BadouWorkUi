/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * standalone(直接 `vite dev` 打开 7993)时的内存假 bridge
 *
 * 背景
 * ====
 * knowledge-base 的数据通道是宿主注入的 `window.ipcBridge`。独立运行时没有宿主
 * (也没有 Electron 主进程),bridge 根本不存在 —— `utils/ipc.ts` 的 resolver 会
 * 直接抛错(`ipcBridge.xxx is unavailable`)。而 `agentTypes` / `agentLogo` 在
 * **渲染期**就会去取 `acpConversation.getManagedAgents`,于是整页被 React error
 * boundary 接管,报 "Unexpected Application Error!"。
 *
 * 做法
 * ====
 * 独立运行时由 `main.ts` 把这份假 bridge 装到 `window.ipcBridge` 上 ——
 * 相当于「自己当自己的宿主」。装完之后 resolver 的间接 eval 分支照样命中,
 * 页面正常渲染,调 UI 不需要起 Electron + 后端。
 *
 * 问知识库页走 `ipcBridge.conversation.sendMessage` + `responseStream`,不再直连
 * 后端 —— 所以假回答由 conversation 桥直接产出,不再拦 fetch。
 *
 * 边界
 * ====
 * - 只在 dev 装(见 `main.ts` 里的 `import.meta.env.DEV` 判断):生产产物由宿主
 *   提供真 bridge,万一脱离宿主直接打开,宁可报错也不要拿假数据糊弄人。
 * - 宿主已经注入过 bridge 时不覆盖(见 `installStandaloneMockBridge`)。
 * - 只覆盖 knowledge-base 真正用到的八个 namespace,其余 bridge 方法不提供 ——
 *   用到就会照常报错,不会悄悄给出假结果。
 * - conversation 的假数据**必须打标**:sendMessage 后立刻回一条 `standalone_mock`
 *   错误 + 一条结束事件,页面直接落到失败态并显示「这是模拟数据」,用户能一眼分清
 *   mock 和真实故障,而不是永远停在「正在生成回答…」。
 */
import type {
  AcpConversationBridge,
  AssistantsBridge,
  ConversationBridge,
  DatabaseBridge,
  DialogBridge,
  FsBridge,
  KbConversationStreamEvent,
  ModeBridge,
  ShellBridge,
} from '../utils/ipc';

/**
 * mock 派发流事件前的延时(毫秒)。
 *
 * 留一点延时是为了对齐主进程的时序:主进程是「invoke 立刻 resolve ok,
 * 错误/内容通过事件流回来」。mock 同样先 resolve,再把「这是假数据」的
 * 错误事件推回来。
 */
export const MOCK_EVENT_DELAY = 50;

/** mock 错误文案:让独立运行时一眼看出这是假数据、没有真实后端。 */
const MOCK_ERROR_MESSAGE = '独立运行模式（standalone mock）没有真实问答后端，这条结果是模拟数据，不会产生真实回答。';

type Handler<TPayload> = (payload: TPayload) => void;

/**
 * 造一个内存 emitter。
 *
 * 与主进程的 `bridge.buildEmitter` 对齐:`on(handler)` 保存 handler 并返回
 * **真正可用**的退订函数(把 handler 从列表里摘掉)。
 */
function createMockEmitter<TPayload>(): {
  on: (handler: Handler<TPayload>) => () => void;
  emit: (payload: TPayload) => void;
} {
  const handlers = new Set<Handler<TPayload>>();
  return {
    on: (handler: Handler<TPayload>) => {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    emit: (payload: TPayload) => {
      // 直接遍历 Set:handler 内部退订自己时,Set 的迭代语义已经能安全处理
      // (删除的元素不会再被访问)。
      for (const handler of handlers) handler(payload);
    },
  };
}

/**
 * 造一份内存 bridge。方法签名与 `utils/ipc.ts` 声明的
 * `DialogBridge` / `FsBridge` / `ShellBridge` / `AcpConversationBridge` /
 * `ConversationBridge` / `DatabaseBridge` / `AssistantsBridge` / `ModeBridge`
 * 严格对齐。
 *
 * 语义:
 *   - `dialog.showOpen`       —— 独立运行没有文件选择器,一律当作"用户取消"
 *   - `fs.getImageBase64`     —— 读不到本地文件,返回 null
 *   - `shell.openExternal`    —— 独立运行不跳外部浏览器,只打一条日志
 *   - `acpConversation.getManagedAgents` —— 没有 agent 目录,返回空数组
 *   - `conversation.sendMessage` —— 没有主进程就没有问答流:发送后立刻回一条带
 *                                `standalone_mock` 标记的错误并结束(见下方注释)
 *   - `database.getConversationMessages` —— 没有真实历史,返回空页
 *   - `assistants.list` / `mode.listProviders` —— 返回打标的最小候选,页面能展开列表
 */
export function createStandaloneMockBridge(): {
  dialog: DialogBridge;
  fs: FsBridge;
  shell: ShellBridge;
  acpConversation: AcpConversationBridge;
  conversation: ConversationBridge;
  database: DatabaseBridge;
  assistants: AssistantsBridge;
  mode: ModeBridge;
} {
  // 这条流的 handler 列表必须每次调用都新建 —— 不同 bridge 实例之间不能共享
  // 订阅状态。所有会话共用一条流(与主进程对齐),上层按 conversation_id 过滤。
  const stream = createMockEmitter<KbConversationStreamEvent>();

  return {
    dialog: {
      showOpen: {
        invoke: async () => undefined,
      },
    },
    fs: {
      getImageBase64: {
        invoke: async () => null,
      },
    },
    shell: {
      openExternal: {
        invoke: async (url: string) => {
          // 独立运行时不该把用户带离当前页面,只留一条日志便于调试。
          // eslint-disable-next-line no-console
          console.info('[knowledge-base standalone dev] openExternal ignored:', url);
        },
      },
    },
    acpConversation: {
      getManagedAgents: {
        invoke: async () => [],
      },
    },
    conversation: {
      create: {
        invoke: async () => ({ id: 'standalone-conv' }),
      },
      sendMessage: {
        // 独立运行时没有主进程,问答没有真实答案。
        //
        // 时序对齐主进程:invoke 立刻 resolve,随后(短延时)推一条带
        // `standalone_mock` 标记的错误 + 一条结束事件 —— 页面会立刻落到
        // 「失败」态并显示「这是模拟数据」的提示,而不是永远停在「正在生成回答…」。
        // 假数据必须打标（见文件头注释）。
        invoke: async () => {
          setTimeout(() => {
            stream.emit({
              type: 'error',
              conversation_id: 'standalone-conv',
              data: { message: MOCK_ERROR_MESSAGE },
            });
            stream.emit({ type: 'finish', conversation_id: 'standalone-conv' });
          }, MOCK_EVENT_DELAY);
          return { msg_id: 'standalone-msg', turn_id: 'standalone-turn' };
        },
      },
      stop: { invoke: async () => ({}) },
      responseStream: { on: stream.on },
    },
    database: {
      // 独立运行时没有真实历史 —— 返回空页。
      getConversationMessages: { invoke: async () => ({ items: [] }) },
    },
    assistants: {
      list: {
        invoke: async () => [{ id: 'standalone-assistant', name: 'BadouWork 管家', agent: { type: 'aionrs' } }],
      },
      // 默认模型走「记住上次用的」模式 —— 与真实后端的 auto 模式同形。
      get: {
        invoke: async () => ({
          defaults: { model: { mode: 'auto' } },
          preferences: { last_model_id: 'demo-model' },
        }),
      },
    },
    mode: {
      listProviders: {
        invoke: async () => [{ id: 'standalone-provider', name: '演示厂商', models: ['demo-model'] }],
      },
    },
  };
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
  if (existing && existing.dialog) return false;

  const bridge = createStandaloneMockBridge();
  // `...existing`:existing 是 undefined 时展开也不会报错(等价于展开空对象)
  carrier.ipcBridge = { ...existing, ...bridge };
  // eslint-disable-next-line no-console
  console.info('[knowledge-base] standalone dev: using in-memory mock bridge');
  return true;
}
