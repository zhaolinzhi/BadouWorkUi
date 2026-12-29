# AI 交互层（`@aionui/ui` 的 `ai` 模块）

三个 AI 模块 —— 主应用的新会话、知识库微应用的问知识库、笔记微应用的 AI 帮写 —— 背后的后端协议各不相同，但**界面上要做的事是同一套**：发问 → 流式正文 → 可选的思考过程 → 停止 / 重新生成 / 新会话。

这一层把那套共性收敛掉。分两块：

- **契约与状态机**（`AiReplyTransport` / `useAiReply`）：换后端只换传输层，界面层完全不动。
- **交互原语**（`useTypewriter` / `useAutoScroll` / `useAutoScrollToBottom` / `useThinkingPanel`）：纯展示层的行为，三个入口共用一份实现（`useTypewriter` 只有两个微应用用，desktop 的正文是整段下发的）。
- **共享组件**（`AiMarkdown` / `AiThinkingBlock` / `AiMessageBubble` / `AiMessageList` / `AiMessageText` / `AiSendBox`）：渲染结构也共用一份实现，视觉样式由各自的应用覆写。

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

交互约定（两个微应用共用这一套，界面表现才一致 —— desktop 有自己的一套消息流状态机）：

1. 发问 → 立刻追加一条 user 消息 + 一条空的 assistant 占位。
2. 正文增量 → 追加到 assistant 消息；思考增量 → 追加到 `thinking`。
3. 正文一开始，思考就告一段落（`thinkingActive` 转 false）—— 两段内容不会同时增长。
4. 工具执行增量（会话版传输层的 `tool_call` 帧翻译）→ 打到 assistant 消息的
   `toolActive` / `toolName` 上；正文一来就清掉。**正文与工具执行会交替** ——
   模型先说一句「我去查一下」，再调工具，工具跑完才继续说正文。这段时间
   既没有新正文也没有思考，界面必须靠这个标记显示「正在检索…」，否则看起来就是卡住了。
5. 正常结束 → `done`。
6. 用户点停止 → `aborted`。
7. 出错：
   - **一个字都没收到** → `error`，错误码原样带出。
   - **已经收到过正文** → 不报错，转 `done` 并给消息打 `interrupted` 标记 —— 用户已经看到半截答案了，再弹一个「失败」只会让人以为前面的也没了。
8. 重新生成 → 替换掉上一轮（不是追加）。
9. 新会话 → 清空消息，并让 transport 换一个新的会话标识。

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

## `useAutoScroll`

**统一的**自动滚动 hook —— 消息列表贴底跟随。desktop 的会话消息流、KB 的问答流与笔记帮写的消息流共用这一份。

```tsx
const { handleScrollerRef, handleContentRef, handleScroll, handleWheel, handlePointerDown } = useAutoScroll({
  messages, // 只用到长度与最后一条的 position
  itemCount, // 渲染出来的条目数
});
```

比 `useAutoScrollToBottom` 多三样：

- **sider 动画避让** —— 侧栏宽度过渡期间不测高度（那会逼出一次同步重排，正是过渡想避开的东西）；
- **跳转定位** —— `scrollElementIntoView(element)` 走 DOM 原生的 `scrollIntoView`；
- **滚动按钮** —— `showScrollButton` / `scrollToBottom()`。

`AiMessageList` 就是它的一层薄壳 —— 滚动 + 按类型分发。

## `useThinkingPanel` / `AiThinkingBlock`

思考折叠面板的**交互**（展开/折叠 + 计时 + 生成中跟随滚动）。

`AiThinkingBlock` 是共享组件，主应用会话消息流、知识库问答面板与笔记 AI 帮写面板
都用它 ——
外观靠各自的 CSS Module 覆写共享层给的语义 class（`ai-thinking-header` /
`ai-thinking-body` 等），共享层不带任何视觉样式。

```tsx
<AiThinkingBlock
  text={message.content.content}
  active={!isDone}
  startedAt={message.created_at} // 可选：跨挂载保持同一基准
  activeLabel={t('conversation.thinking.label')}
  doneLabel={t('conversation.thinking.complete')}
/>
```

底层是 `useThinkingPanel`，需要自己控制展开态时可以直接用：

```tsx
const { expanded, toggle, elapsedSeconds, bodyRef } = useThinkingPanel({
  active,
  startedAt: message.created_at, // 可选：跨挂载保持同一基准
  content: text, // 可选：内容变化时触发跟随滚动
});
```

计时起点两种语义：

- **给了 `startedAt`**（如消息的创建时间）：从那一刻起算，组件重挂载也接着算 —— 思考面板在消息流里会被反复挂载，拿「挂载时刻」当起点每次都会归零。
- **不给 `startedAt`**：从 `active` 变成 true 的那一刻起算。

`doneSummary` 传了就整段用它当标题，不再拼「标签 · Ns」—— 消息流里思考块结束后
显示的是**后端给的思考耗时**（毫秒精度），与组件自己数的墙钟秒数不是一回事。

## 会话接口（conversation）

「问知识库」、笔记「AI 帮写」与 AI 会话走**同一个后端**：都是一条 conversation，
都用 `conversation.sendMessage` 发问、都从 `conversation.responseStream` 收流。

区别只在**建会话时挂了哪个 MCP server** —— 知识库那条挂了 knowledge-server
的 SSE 快照（`extra.selected_session_mcp_servers`），笔记帮写那条默认**不挂任何
MCP**（纯 LLM 对话），灰度开关开启时才挂上笔记 MCP 的快照。

```ts
import { buildKnowledgeServerSnapshot, createConversationTransport } from '@aionui/ui';

const transport = createConversationTransport({
  api: conversationApi,
  getConversationId: async (question) => currentConversationId,
  buildInputSuffix: () => buildKbTailHint([kbId], threadId),
});
```

`getConversationId` 收到的参数是**这一轮的用户问题** —— 现建会话时它要当
会话名，与主应用 AI 会话一致（会话列表里显示用户问的那句话，而不是一个 id）。

### 会话名怎么来

会话名显示在左侧会话列表里 —— 显示一串 id 的话，用户完全看不出这条会话问的
是什么。规则只有一条：**会话名来自用户发送的第一条消息**。

```ts
import { buildConversationName } from '@aionui/ui';

name: buildConversationName(question);
```

- 能派生出合适的标题就用它 —— 取第一行、去掉行首的 markdown 标记、归一
  空白、限长 50 字（与主应用「自动标题」同一份规则）；
- 派不出就用消息本身 —— 那也已经比一串 id 好；
- 连消息都没有就不给名字，由后端用它的默认标题。

主应用的新会话页（`useGuidSend`）、主应用的「自动标题」
（`renderer/utils/chat/autoTitle`）、知识库微应用的「问知识库」、
笔记微应用的「AI 帮写」四处都用这一份实现 —— 四个入口派生出来的名字形态一致。

后端把「首条用户消息原文」当占位名（`name_source` 为空），之后 agent 生成的
标题可以替换它 —— 走的都是这条路。

### 为什么 MCP 只能在建会话时挂

后端只有两条挂 MCP 的通道：

| 通道                           | 查库？ | 说明                                               |
| ------------------------------ | ------ | -------------------------------------------------- |
| `selected_mcp_server_ids`      | 是     | 按 `mcp_servers` 表的真实行 id 精确匹配            |
| `selected_session_mcp_servers` | 否     | 内联快照 `{id, name, transport}`，直接注入 session |

而且后端的 `SendMessageRequest` **没有** `selected_mcp_server_ids` 字段 ——
在发消息时挂 MCP 是无效的。**只有建会话时的内联快照才可靠。**

`kb-<kbId>` 这个虚拟 id 后端也不解析（它按真实行 id 查库，`kb-` 前缀查不到行）。
知识库检索实际靠 knowledge-server 的 `chat` 工具 + `buildKbTailHint` 提示。

### 共享层的两个渲染扩展点

`AiMarkdown` 把两处 desktop 独有的能力留成 slot，不写死：

- `renderCode` —— 代码块渲染。desktop 传自己的 `CodeBlock`（语法高亮 + Mermaid），
  两个微应用不传 —— 降级成普通代码块。
- `urlTransform` —— URL 安全清洗。desktop 要**保留本地文件路径**
  （`C:/Users/...`），默认策略会把 `C:` 当成未知协议清空 href。

## 共享组件

| 组件              | 解决什么                                                        |
| ----------------- | --------------------------------------------------------------- |
| `AiMarkdown`      | Markdown 渲染主体。代码高亮 / 本地文件 / 图片预览通过 slot 注入 |
| `AiThinkingBlock` | 思考折叠面板（展开/折叠 + 计时 + 跟随滚动）                     |
| `AiMessageBubble` | 一条消息的渲染（用户气泡 / 思考块 + 正文）                      |
| `AiMessageList`   | 消息列表容器（滚动 + 按类型分发）                               |
| `AiMessageText`   | 一条正文消息（气泡 + 正文），外围功能走 slot                    |
| `AiSendBox`       | 输入框外壳（文本域 + 工具条 + 发送/停止键）                     |

**样式归各自的应用**：共享层只给语义 class，不带视觉样式。

### `AiMessageList`

列表容器**只做两件事**：滚动 + 按类型分发。

**它不认任何消息语义** —— 每种类型渲染成什么样由调用方通过 `renderers` 传进来：

```tsx
<AiMessageList
  messages={messages} // 只读 type 与 id
  renderers={{
    text: (m) => <AiMessageText message={m} />,
    thinking: (m) => <AiThinkingBlock text={m.content?.content ?? ''} active={false} />,
    // 没传的 type 自动跳过
  }}
  emptySlot={<EmptyState title='还没有对话' />}
  renderScrollButton={({ onClick, visible }) => (visible ? <ScrollButton onClick={onClick} /> : null)}
/>
```

滚动行为来自 `useAutoScroll`（贴底跟随 + sider 动画避让），与 desktop 的消息流同一份实现。

### `AiMessageText`

一条**正文**消息 —— 气泡 + 正文，外围功能全部走 slot：

- 用户消息（`position === 'right'`）→ 纯文本（保留换行），**不走 Markdown**；
- 其余 → 走 `AiMarkdown`；
- 正文为空 / 只有空白 → 不渲染（不产出空 DOM）。

`badge` / `avatar` / `files` / `footer` 是 slot —— cron 徽标、团队成员头像、文件区、
复制行 / fork / 时间戳都归调用方。

**共享层刻意没做的**（desktop 独有）：JSON 折叠（desktop 用 `CollapsibleContent`）、
文件标记解析（`[[AION_FILES]]`，desktop 解析后通过 `files` slot 传进来）。

### `AiSendBox`

输入框外壳。**只做外壳** —— 模型选择器之类的工具由调用方通过 `toolbar` slot 传入，
发送之后要不要清空、要不要排队全由调用方决定。

各端的行为差异用 prop 调：

- **回车 vs 换行**：`newlineKeys` 列出「按下这些修饰键 + 回车 = 换行」。
  默认 `['shift']`（KB 与笔记帮写的行为），desktop 传 `['alt', 'ctrl', 'meta', 'shift']`。
- **发送 vs 停止**：`streaming` 为真时显示停止键，否则显示发送键。

**零面向用户的文案**：placeholder、按钮的无障碍名称（`sendAriaLabel` / `stopAriaLabel`）
都由调用方用 i18n 算好再传进来 —— 共享层不在 shell 的 i18n 词条体系里。

## 三端共用对照（AI 会话 ↔ 问知识库 ↔ 笔记 AI 帮写）

主应用的「AI 会话」（`packages/desktop`）、知识库微应用的「问知识库」
（`packages/microapps/knowledge-base`）与笔记微应用的「AI 帮写」
（`packages/microapps/notes`）共用共享层的**渲染内核**。
桌面侧保留的是外壳与交互层；两个微应用侧直接把共享组件当自己的骨架用。

### 共享了什么

| 组件 / hook                    | 位置                                       | AI 会话                                       | 问知识库                             | 笔记 AI 帮写                                                 |
| ------------------------------ | ------------------------------------------ | --------------------------------------------- | ------------------------------------ | ------------------------------------------------------------ |
| `AiMarkdown`                   | `ai/markdown/index.tsx`                    | `components/Markdown/index.tsx`（薄壳转发）   | `AiMessageText` 内部                 | `AiMessageText` 内部 + `AiWritePanel/renderMarkdownHtml.tsx` |
| `markdownUtils`                | `ai/markdown/markdownUtils.ts`             | 同上                                          | 同上                                 | 同上                                                         |
| `AiThinkingBlock`              | `ai/components/AiThinkingBlock.tsx`        | `Messages/components/MessageThinking.tsx`     | `KnowledgeBaseAskPage/KbAskTurn.tsx` | `AiWritePanel/AiWriteTurn.tsx`                               |
| `useThinkingPanel`             | `ai/hooks/useThinkingPanel.ts`             | 组件内部                                      | 组件内部                             | 组件内部                                                     |
| `useAutoScroll`                | `ai/hooks/useAutoScroll.ts`                | `Messages/MessageList.tsx`                    | `AiMessageList` 内部                 | `AiMessageList` 内部                                         |
| `AiMessageText`                | `ai/components/AiMessageText.tsx`          | —（用 `Messages/components/MessageText.tsx`） | `KnowledgeBaseAskPage/KbAskTurn.tsx` | `AiWritePanel/AiWriteTurn.tsx`                               |
| `AiMessageList`                | `ai/components/AiMessageList.tsx`          | —（用 `Messages/MessageList.tsx`）            | `KnowledgeBaseAskPage/index.tsx`     | `AiWritePanel/index.tsx`                                     |
| `AiSendBox`                    | `ai/components/AiSendBox.tsx`              | —（用 `components/chat/SendBox/index.tsx`）   | `KnowledgeBaseAskPage/index.tsx`     | `AiWritePanel/index.tsx`                                     |
| `useTypewriter`                | `ai/hooks/useTypewriter.ts`                | —（正文由服务端整段下发，无打字需求）         | `KnowledgeBaseAskPage/KbAskTurn.tsx` | `AiWritePanel/AiWriteTurn.tsx`                               |
| `useAiReply`                   | `ai/hooks/useAiReply.ts`                   | —（desktop 自有一套消息流状态机）             | `hooks/useKbConversation.ts`         | `hooks/useNotesAiConversation.ts`                            |
| `createConversationTransport`  | `ai/conversation/conversationTransport.ts` | —（desktop 自己的传输层）                     | `hooks/useKbConversation.ts`         | `hooks/useNotesAiConversation.ts`                            |
| `readHistoryMessages`          | `ai/conversation/conversationTransport.ts` | —                                             | `hooks/useKbConversation.ts`         | `hooks/useNotesAiConversation.ts`                            |
| `buildAiModelGroups`           | `ai/modelOptions.ts`                       | `GuidModelSelector` / `AionrsModelSelector`   | `useKbModelOptions`                  | `hooks/useNotesAiModelOptions.ts`                            |
| `findAiModelOptionByModelName` | `ai/modelOptions.ts`                       | —                                             | `KnowledgeBaseAskPage/index.tsx`     | `AiWritePanel/index.tsx`（挑默认模型）                       |
| `buildConversationName`        | `ai/conversation/conversationName.ts`      | `useGuidSend` / `utils/chat/autoTitle`        | `useKbConversation`                  | `hooks/useNotesAiConversation.ts`                            |

### 渲染链汇合到同一处

```
问知识库   → KbAskTurn      → AiMessageText ─┐
笔记帮写   → AiWriteTurn    → AiMessageText ─┤
                                            ├→ ai/markdown/index.tsx 的同一个 AiMarkdown
AI 会话    → MessageText    → MarkdownView ──┘   （薄壳，只注入 desktop 独有的 slot）
```

`AiMarkdown` 的 barrel 转发链：`ai/index.ts` → `packages/ui/src/index.ts`。

### 笔记侧的多段隐藏提示

帮写每轮发问时，会把给模型看的提示附在用户消息正文末尾 —— 用户气泡里只有他自己
问的那句话。现在有**三段**（顺序固定）：

| 段           | 标签             | 内容                  | 何时有       |
| ------------ | ---------------- | --------------------- | ------------ |
| 选区         | `note_selection` | 用户选中的原文        | 用户划了选区 |
| 当前笔记信息 | `note_context`   | id / title / 笔记本名 | MCP 开关开启 |
| 工具用法引导 | `note_mcp`       | 可用工具名            | MCP 开关开启 |

格式定义与解析在**一处**（`packages/microapps/notes/src/hooks/notesMcp/notesMcpHint.ts`）
—— 提示格式一改，解析跟着变。每段的定界符**包含标签之外的说明文字**（只按标签剥
会剥不干净，标签前那句说明会留在用户气泡里）。恢复历史时按段剥净，**旧格式**
（只有 `note_selection` 一段）的线上会话也照样能剥。

### 刻意没共用的三处

| 没共用        | 原因                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MessageList` | 宿主壳 —— 承载高亮跳转、分页、锚点栏、artifact、复制行等 15+ 项 desktop 专属能力，共享容器不支持。**但它内部的正文、思考、滚动都已换成共享实现** |
| `SendBox`     | 深绑斜杠命令 / @文件 / 预览 / 草稿，共用只会得到一堆条件分支。共享层提供 `AiSendBox` 外壳 + `toolbar` slot，desktop 侧暂未接入                   |
| `MessageText` | 正文与「复制行 / fork / 团队头像 / 文件区 / cron 徽标」混在同一个组件里。desktop 侧保留自己的外壳，**正文渲染部分已走共享 `AiMarkdown`**         |

### 笔记 AI 帮写的差异

帮写这一端虽然共用同一套渲染内核，但与前两端有四处实打实的不同 —— 写代码前
先看清这四点，别照抄问知识库的实现。

| 差异                 | 说明                                                                                                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **挂 MCP 快照**      | 默认**不挂**（`extra: {}`，纯 LLM 对话）；灰度开关开启时，建会话会内联挂上笔记 MCP 的 SSE 快照（`extra.selected_session_mcp_servers`）—— 与问知识库同构。**MCP 只能在建会话时挂**，开关中途改对已有会话无效。        |
| **每条笔记一条会话** | 会话 id 按 noteId 存 sessionStorage（键 `notes-ai:<noteId>`）—— 换笔记就换会话，刷新页面后从后端拉历史恢复，不重新问一遍。                                                                                           |
| **回填编辑器**       | 共享层不管编辑器。四个结果操作（复制 / 重新生成 / 替换选中内容 / 插入下方）走 `AiMessageText` 的 `footer` 插槽由 notes 自己渲染，写回时用 notes 自己的 `VditorEditorHandle`（`replaceRange` / `insertAfterRange`）。 |
| **Markdown → HTML**  | 写回 Vditor 前要先把 Markdown 转成 HTML（Vditor 收的是 HTML，直接塞 Markdown 会显示字面量星号）。转换复用共享层 `AiMarkdown`，见 `components/AiWritePanel/renderMarkdownHtml.tsx`。                                  |

还有两点实现上的细节值得记一笔：

- **结果操作挂在 `AiMessageText` 的 `footer` 插槽上**（`AiWriteTurn.tsx`）——
  共享层不认「复制 / 重新生成 / 替换」这些语义，由调用方渲染。
- **选区是快照，不是实时 prop** —— 页面把编辑器的选区上报成 `NoteSelection` 快照
  （`{ text, range }`），面板把它当 `selection` prop 收着；引用随这一轮发出后，
  页面清掉自己的快照，面板用 `turnSelections` 按轮次记住当轮用的选区 ——
  回填时用的是**当轮发问时的那份选区**，不是用户此刻在编辑器里新划的。

### 模型列表：共用派生逻辑，外观各自

三个入口都有「选模型」的下拉 —— 主应用的新会话页 / 会话页、知识库微应用的「问知识库」页、笔记微应用的「AI 帮写」面板（`AiWriteModelSelect`）。
**看到同一批模型**是硬要求：用户在问知识库里选到的模型，AI 会话里也得有；
同一个助手在三个入口的默认模型也得一样。

共享层只放**纯函数**（`ai/modelOptions.ts`），不碰 React、不发请求：

```ts
const groups = buildAiModelGroups(providers, getAvailableModels);
```

- `providers` —— provider 列表（三端都读 `GET /api/providers`）。
- `getAvailableModels` —— 「这个 provider 下哪些模型能用」。**由调用方注入**，
  三端都传主应用那份 `@common/utils/modelCapabilities` 的实现 —— 共享层因此
  不必依赖主应用（见 `@aionui/ui` 的依赖方向约束）。
- 返回 `AiModelGroup[]` —— 按服务商分组（标题 = 服务商名），每项带全局唯一键
  `providerId::modelName`，三端可直接互相比对。

过滤规则（三端一致，写在 `buildAiModelGroups` 里）：

1. `enabled === false` 的服务商整个不出现；
2. 平台是 Google Auth 的服务商不出现（AionCore 跑不了那些模型）；
3. 没有任何可用模型的 provider 不出现（空分组没意义）。

**外观各自**：主应用用 Arco 两级菜单（分组标题 + 条目），问知识库用 Arco
`Menu.ItemGroup`，笔记帮写用 Arco `Dropdown` + `Menu`
（`AiWritePanel/AiWriteModelSelect.tsx`）—— 但数据源是同一份
`buildAiModelGroups` 的结果。

默认模型走同一份规则（`packages/desktop/src/common/types/agent/assistantTypes.ts`）：

- `pickDefaultAionrsAssistantSelectionKey` —— 挑默认助手（问知识库只能挂 aionrs 助手，
  所以不用主应用那个可能挑到 ACP 助手的 `pickDefaultAssistantSelectionKey`）。
  笔记帮写也用它（`hooks/useNotesAiAssistant.ts`）—— 用户不需要助手选择器，
  自动挑一个 aionrs 助手。
- `resolveAssistantDefaultModelId` —— 助手配置的默认模型：`fixed` 取
  `defaults.model.value`，`auto` 取 `preferences.last_model_id`。

默认模型**只记在助手详情里**（`GET /api/assistants/:id`），列表接口不给
`defaults` / `preferences` —— 三端都得取详情。问知识库页拿不到详情时不报错，
退回模型列表第一项；笔记帮写同理（`findAiModelOptionByModelName` 找不到就取
`modelOptions[0]`）。

### 数据模型的差异

各端的消息模型**不统一**（本次刻意不做）：

|                                      | AI 会话                              | 问知识库                             | 笔记 AI 帮写 |
| ------------------------------------ | ------------------------------------ | ------------------------------------ | ------------ |
| `TMessage` —— 13 种变体              | `AiReplyMessage` —— 2 种 role        | `AiReplyMessage` —— 2 种 role        |
| 正文与思考是**两条独立消息**         | 正文与思考是**同一条消息的两个字段** | 正文与思考是**同一条消息的两个字段** |
| 帧式**合并进既有条目**（按 call_id） | 纯**追加**到最后一条 assistant       | 纯**追加**到最后一条 assistant       |

问知识库侧靠一层适配（`KnowledgeBaseAskPage/kbAskMessages.ts`）把 `AiReplyMessage`
转成列表容器认得的形状：role → `position`（决定纯文本 / Markdown 分支），
正文与思考在同一个 `text` 渲染器里一起输出。

笔记帮写侧是同一套模型、另一份适配（`AiWritePanel/notesAiMessages.ts`）——
额外挂了几个状态位（`rawContent` / `thinking` / `thinkingActive` / `interrupted` /
`streaming` / `loading` / `selection` / `isLast`）给 `AiWriteTurn` 用。
其中 `selection` 与 `isLast` 每帧都在变，所以适配层对**最后一条**不做缓存。

## 相关

- [AppIcon](app-icon.md) —— 思考面板的图标。
- 组件文档总表见 [README](README.md)。
