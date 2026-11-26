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
 * 边界
 * ====
 * - 只在 dev 装(见 `main.ts` 里的 `import.meta.env.DEV` 判断):生产产物由宿主
 *   提供真 bridge,万一脱离宿主直接打开,宁可报错也不要拿假数据糊弄人。
 * - 宿主已经注入过 bridge 时不覆盖(见 `installStandaloneMockBridge`)。
 * - 只覆盖 knowledge-base 真正用到的五个 namespace,其余 bridge 方法不提供 ——
 *   用到就会照常报错,不会悄悄给出假结果。
 * - kbChat 的假数据**必须打标**:发送后立刻回一条 `standalone_mock` 错误 +
 *   一条结束事件,页面直接落到失败态并显示「这是模拟数据」,用户能一眼分清
 *   mock 和真实故障,而不是永远停在「正在生成回答…」。
 */
import type { AcpConversationBridge, DialogBridge, FsBridge, KbChatBridge, ShellBridge } from '../utils/ipc';

/**
 * 问答流接口路径 —— 独立运行时靠它认出「这个请求要造假数据」。
 *
 * 问答流现在由微应用**直连**后端(fetch),不再经过主进程 bridge,所以
 * standalone 的假数据要拦在 fetch 这一层。
 */
const CHAT_STREAM_PATH = '/project/aiknowledge/aiknowledgebasechat/chatStream';

/** 假回答前缀 —— 假数据必须打标,用户一眼分得清 mock 和真回答。 */
const MOCK_ANSWER_PREFIX = '【模拟数据】';

/** 首帧延迟 / 帧间隔(毫秒) —— 留点间隔才能看出「在流式生成」。 */
const MOCK_FIRST_FRAME_DELAY = 120;
const MOCK_FRAME_DELAY = 180;

/** UTF-8 安全的 base64 —— 后端就是用这个把 JSON 包起来的。 */
const toBase64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** 造一帧 SSE —— 与后端格式一致:base64(JSON)。 */
const mockFrame = (payload: { done?: boolean; message?: { content?: string } }, eventName?: string): string =>
  `${eventName ? `event: ${eventName}\n` : ''}data: ${toBase64(JSON.stringify(payload))}\n\n`;

/** 假流的帧序列 —— 思考 → 正文 → 结束标记。 */
const MOCK_CHAT_FRAMES: string[] = [
  mockFrame({ done: false, message: { content: '模拟的思考过程：先在文档里找相关段落。' } }, 'thinking'),
  mockFrame({ done: false, message: { content: `${MOCK_ANSWER_PREFIX}这是独立运行模式下的示例回答。` } }),
  mockFrame({ done: false, message: { content: '回答里带一个链接 https://example.com\n换行也在。' } }),
  // 结束标记 —— 后端原样推的字符串,不编码。
  'data: Data pushed successfully.\n\n',
];

/** 造一份假 SSE 响应:按节奏吐帧,认 abort 信号。 */
const createMockChatResponse = (signal?: AbortSignal | null): Response => {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let index = 0;
      const pushNext = (): void => {
        if (signal?.aborted) {
          controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          return;
        }
        if (index >= MOCK_CHAT_FRAMES.length) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(MOCK_CHAT_FRAMES[index]));
        index += 1;
        timer = setTimeout(pushNext, MOCK_FRAME_DELAY);
      };
      timer = setTimeout(pushNext, MOCK_FIRST_FRAME_DELAY);
      signal?.addEventListener('abort', () => {
        if (timer) clearTimeout(timer);
        try {
          controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        } catch {
          // 流已经关了 —— 忽略。
        }
      });
    },
    cancel() {
      if (timer) clearTimeout(timer);
    },
  });

  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
};

/**
 * 拦掉独立运行时的问答流请求,换成一段带标记的假 SSE。
 *
 * 为什么要在 fetch 这一层:问答流是微应用直连后端的,独立运行时既没有真
 * token 也没有宿主,真发出去只会拿到 401 —— 那样连「流式气泡长什么样」都
 * 没法验收。其余请求(文档列表、模型列表)照常发。
 *
 * 只在 dev 装(见 `main.ts`)。
 */
export function installStandaloneChatStreamMock(): boolean {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return false;
  const carrier = window as unknown as { __kbStandaloneChatMock?: boolean };
  if (carrier.__kbStandaloneChatMock) return false;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes(CHAT_STREAM_PATH)) return originalFetch(input as RequestInfo, init);
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
    return Promise.resolve(createMockChatResponse(signal));
  };

  carrier.__kbStandaloneChatMock = true;
  // eslint-disable-next-line no-console
  console.info('[knowledge-base standalone dev] chatStream is mocked');
  return true;
}

/**
 * mock 派发流事件前的延时(毫秒)。
 *
 * 留一点延时是为了对齐主进程的时序:主进程是「invoke 立刻 resolve ok,
 * 错误/内容通过事件流回来」。mock 同样先 resolve,再把「这是假数据」的
 * 错误事件推回来。
 */
const MOCK_EVENT_DELAY = 50;

/** mock 专用的事件 code —— 标记这条错误来自 standalone mock,而非真实后端。 */
const MOCK_ERROR_CODE = 'standalone_mock';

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
 * `KbChatBridge` 严格对齐。
 *
 * 语义:
 *   - `dialog.showOpen`      —— 独立运行没有文件选择器,一律当作"用户取消"
 *   - `fs.getImageBase64`    —— 读不到本地文件,返回 null
 *   - `shell.openExternal`   —— 独立运行不跳外部浏览器,只打一条日志
 *   - `acpConversation.getManagedAgents` —— 没有 agent 目录,返回空数组
 *   - `kbChat.*`             —— 没有主进程就没有问答流:发送后立刻回一条带
 *                              `standalone_mock` 标记的错误并结束,见下面各处注释
 */
export function createStandaloneMockBridge(): {
  dialog: DialogBridge;
  fs: FsBridge;
  shell: ShellBridge;
  acpConversation: AcpConversationBridge;
  kbChat: KbChatBridge;
} {
  // 三个 emitter 的 handler 列表必须每次调用都新建 —— 不同 bridge 实例之间
  // 不能共享订阅状态。
  const streamChunk = createMockEmitter<{ requestId: string; content: string }>();
  const streamEnd = createMockEmitter<{ requestId: string; reason: 'done' | 'aborted' | 'error' }>();
  const streamError = createMockEmitter<{ requestId: string; code: string; message: string }>();

  // 已被 abort 的 requestId:它们的「模拟错误」不再推送。
  // 否则用户点「停止」之后,延时到达的 mock 错误会把 UI 从「已停止」翻成
  // 「失败」,和真实后端的行为对不上。
  const abortedRequestIds = new Set<string>();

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
    kbChat: {
      send: {
        // 独立运行时没有主进程,问答没有真实答案。
        //
        // 时序对齐主进程:invoke 立刻 resolve ok,失败通过事件流回来。
        // 随后(短延时)推一条带 `standalone_mock` 标记的错误 + 一条结束事件 ——
        // 页面会立刻落到「失败」态并显示「这是模拟数据」的提示,而不是永远停在
        // 「正在生成回答…」。假数据必须打标（见文件头注释）。
        invoke: async (params) => {
          const requestId = params.requestId;
          setTimeout(() => {
            // 期间被 abort 了就不再推错误,避免把「已停止」翻成「失败」。
            if (abortedRequestIds.has(requestId)) return;
            streamError.emit({ requestId, code: MOCK_ERROR_CODE, message: MOCK_ERROR_MESSAGE });
            streamEnd.emit({ requestId, reason: 'error' });
          }, MOCK_EVENT_DELAY);
          return { requestId, ok: true as const };
        },
      },
      abort: {
        // 中止一条进行中的问答:推一条 `aborted` 结束事件,页面停止转圈。
        invoke: async (params) => {
          abortedRequestIds.add(params.requestId);
          streamEnd.emit({ requestId: params.requestId, reason: 'aborted' });
          return { ok: true as const };
        },
      },
      // mock 没有真实回答,`streamChunk` 永不派发内容,但仍要提供可用的退订函数。
      streamChunk: { on: streamChunk.on },
      streamEnd: { on: streamEnd.on },
      streamError: { on: streamError.on },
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
