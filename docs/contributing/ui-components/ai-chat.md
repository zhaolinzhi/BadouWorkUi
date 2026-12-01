# AI 交互层（`@aionui/ui` 的 `ai` 模块）

三个 AI 模块 —— 主应用的新会话、知识库微应用的问知识库、笔记微应用的 AI 帮写 —— 背后的后端协议各不相同，但**界面上要做的事是同一套**：发问 → 流式正文 → 可选的思考过程 → 停止 / 重新生成 / 新会话。

这一层把那套共性收敛掉。分两块：

- **契约与状态机**（`AiReplyTransport` / `useAiReply`）：换后端只换传输层，界面层完全不动。
- **交互原语**（`useTypewriter` / `useAutoScrollToBottom` / `useThinkingPanel`）：纯展示层的行为，三处共用一份实现。

- 源码：[`packages/ui/src/ai/`](../../../../packages/ui/src/ai/)
- 测试：[`packages/ui/src/ai/__tests__/`](../../../../packages/ui/src/ai/__tests__/)

## 「获取回复」的契约

```ts
type AiReplyDelta = { kind: 'content'; text: string } | { kind: 'thinking'; text: string };

type AiReplyTransport = {
  /** 发问前的准入检查（可选）—— 返回错误就不进入会话。 */
  canStart?: (question: string) => AiReplyError | undefined;
  run: (params: { question: string; signal: AbortSignal; onDelta: (delta: AiReplyDelta) => void }) => Promise<void>;
  /** 「新会话」时换新的会话标识（如 threadId）。可选。 */
  reset?: () => void;
};
```

传输层只做**协议翻译** —— 把某个后端的字节流翻译成增量。实现约定：

1. 增量通过 `onDelta` 抛出，可以是任意多次。
2. 流正常结束 → resolve。
3. 流出错 → reject 一个 `{ code, message }`。
4. 用户中止 → `signal` 变 aborted，实现方应尽快结束。

`canStart` 表达「发问之前就能确定发不出去」的情况（没登录、超配额、库被删了）。不实现它的话，状态机会先追加消息再去跑 transport，于是这类错误也会留下一条问句 + 一条空的回答。

## `useAiReply`

状态机：消息列表 + 状态流转 + 停止 + 重新生成 + 新会话。

```tsx
const transport = useKbChatTransport({ kbId, token, modelCode, searchType });
const { status, messages, error, send, abort, regenerate, reset } = useAiReply({ transport });
```

交互约定（三处共用这一套，界面表现才一致）：

1. 发问 → 立刻追加一条 user 消息 + 一条空的 assistant 占位。
2. 正文增量 → 追加到 assistant 消息；思考增量 → 追加到 `thinking`。
3. 正文一开始，思考就告一段落（`thinkingActive` 转 false）—— 两段内容不会同时增长。
4. 正常结束 → `done`。
5. 用户点停止 → `aborted`。
6. 出错：
   - **一个字都没收到** → `error`，错误码原样带出。
   - **已经收到过正文** → 不报错，转 `done` 并给消息打 `interrupted` 标记 —— 用户已经看到半截答案了，再弹一个「失败」只会让人以为前面的也没了。
7. 重新生成 → 替换掉上一轮（不是追加）。
8. 新会话 → 清空消息，并让 transport 换一个新的会话标识。

## `useTypewriter`

打字机效果 —— 让回答像一个个字蹦出来。纯 hook，零依赖。

```tsx
const visible = useTypewriter(content, streaming);
```

## `useAutoScrollToBottom`

贴底自动滚动。**只有滚动条本来就贴着底部时才跟着往下滚** —— 用户往上翻看历史时不该被强行拽回底部。

```tsx
const scrollRef = useRef<HTMLDivElement>(null);
const handleScroll = useAutoScrollToBottom(scrollRef, [messages]);
```

触发时机靠 `MutationObserver` 直接盯 DOM：打字机每个动画帧都在改文本，只等消息列表变化会看到「字先冒几行、滚动再跳一下」。

同时导出 `isAtBottom(element)` —— 单独抽出来是为了能直接测（jsdom 没有布局）。

## `useThinkingPanel`

思考折叠面板的**交互**（展开/折叠 + 计时 + 生成中跟随滚动）。

```tsx
const { expanded, toggle, elapsedSeconds, bodyRef } = useThinkingPanel({
  active,
  startedAt: message.created_at, // 可选：跨挂载保持同一基准
  content: text, // 可选：内容变化时触发跟随滚动
});
```

抽的是 hook 而不是组件 —— 主应用的会话消息流与知识库的问答面板**长得不一样**（前者是消息流里的一小块，后者是一张带边框的卡片），样式归各自的应用管，共享层只统一行为。

计时起点两种语义：

- **给了 `startedAt`**（如消息的创建时间）：从那一刻起算，组件重挂载也接着算 —— 思考面板在消息流里会被反复挂载，拿「挂载时刻」当起点每次都会归零。
- **不给 `startedAt`**：从 `active` 变成 true 的那一刻起算。

## 相关

- [AppIcon](app-icon.md) —— 思考面板的图标。
- 组件文档总表见 [README](README.md)。
