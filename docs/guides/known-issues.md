# 已知问题与根因归档（troubleshooting）

> **用途**：把已经排查过、定位过、修复过的问题集中记录下来，避免同一个坑查第二遍。
> **读者**：本仓库的开发者（不是最终用户）。
> **维护约定**：新问题定位到根因后追加一节；已修复的保留条目并标注修复状态；
> 结论以**代码现状**为准，改动相关代码时同步更新本文。
>
> **时间范围**：2026-11 ~ 2026-12。
> **核对基线**：`develop` 分支 `1db1ce4ee`。

---

## 目录

| 分区                                               | 条目                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [A. 账号切换与多用户](#a-账号切换与多用户)         | A1 切号白屏 / A2 端口不更新 / A3 会话列表串号 / A4 文件树只剩根节点 / A5 dev 重启白屏 / A6 遗留项             |
| [B. 后端端口与 WebSocket](#b-后端端口与-websocket) | B1 微应用拿着过期端口 / B2 WS 首帧被丢 / B3 reconnect 广播时机                                                |
| [C. 外部登录与 deep link](#c-外部登录与-deep-link) | C1 `from=aionui` 在 CAS 跳转中丢失 / C2 改 scheme 要同步 4 处 / C3 macOS 开发模式回调丢失 / C4 登录页重复订阅 |
| [D. 鉴权与会话](#d-鉴权与会话)                     | D1 AIPaaS 闲置被踢 / D2 CSRF 只在非 local 生效 / D3 CSRF 豁免与 bearer 解析耦合                               |
| [E. 文件展示与消息管线](#e-文件展示与消息管线)     | E1 aionrs `Write` vs 前端 `WriteFile` / E2 裸文件路径不可点                                                   |
| [F. qiankun 微应用](#f-qiankun-微应用)             | F1 二次打开 router 崩溃 / F2 打包后样式与动态脚本失败 / F3 子应用 baseApi 相对路径                            |
| [G. 笔记与知识库](#g-笔记与知识库)                 | G1 笔记图片 base64 / G2 列表字段映射 / G3 上传后不刷新 / G4 业务失败 HTTP 200                                 |
| [H. 工程环境与 CI](#h-工程环境与-ci)               | H1 macos-14 runner 退役 / H2 残留 react@19.2.8 / H3 仓库混入 vite 备份文件                                    |
| [I. 排查手法](#i-排查手法可复用)                   | 通用取证方法清单                                                                                              |

---

## A. 账号切换与多用户

### A1. 切号后整个窗口白屏 ✅ 已修复

**现象**：切换账号后窗口白屏，不是错误页 —— 没有任何 React 错误边界，渲染期抛错直接把整个 root 卸载。

**根因（两个互相独立的 bug）**：

1. **主进程（触发点）**
   `packages/desktop/src/process/account/accountBridge.ts` 的 `setActiveAccount` 先调
   `adoptLegacyDataIfNeeded()`（会删掉 `<userData>/aionui`）再调 `startBackendForAccount()`，
   而 `setActiveScope(scope)` 排在**启动之后**。`getSystemDir()` → `getDataPath()` 读的是
   `getActiveScope()`，于是后端是用**旧账号**的 `workDir` 起来的，而那个软链的目标刚被删掉。
   `packages/web-host/src/backend-launcher.ts` 的 `ensureBackendStartupDirectory` 用
   `statSync` 判存在、`mkdirSync` 创建 —— 对**悬空软链**，`statSync` 返回 undefined，
   `mkdirSync` 抛 ENOENT → `BackendStartupError`。异常发生在 `setActiveScope` / `writeActiveAccount`
   之前，scope 没生效、active-account.json 没写、旧后端已停 → **后端彻底没了**。

2. **渲染进程（就算 Bug1 修好也照样白屏）**
   `AuthContext.tsx` 里 `window.__backendPort = result.backendPort`。这个属性由 preload 通过
   `contextBridge.exposeInMainWorld` 暴露，是**冻结的**（实测 descriptor `{writable:false, configurable:false}`）。
   打包产物是 `<script type="module">`（严格模式），赋值直接抛
   `TypeError: Cannot assign to read only property '__backendPort'`，
   下一行的 `resetWsForBackendRestart()` 被跳过，端口永远跟不随后端重启。

**修复**：

- `accountBridge.ts`：`setActiveScope(scope)` 提到 `startBackendForAccount()` **之前**。
- `backend-launcher.ts`：改用 `lstatSync` 判软链，悬空则 `unlinkSync` 后重建目标目录。
- `packages/desktop/src/process/account/backendPortChange.ts`（新）：主进程侧统一发布端口变化，
  事件名 `account:port-changed` 定义在 `packages/desktop/src/common/adapter/constant.ts`。
- `packages/desktop/src/common/adapter/httpBridge.ts`：放弃写 `window.__backendPort`，
  改为模块内可变端口 + `setBackendPort` / `getBackendPort` / `subscribeToBackendPortChanges`。
  **注意**：contextBridge 只会代理**函数**，getter 和对象都过不去 —— 只有函数能被调用。
- `AuthContext.tsx`：`resetWsForBackendRestart()` 提到 `setBackendPort()` **之前**，
  端口写失败也不能跳过 socket 重置。
- `packages/desktop/src/renderer/main.tsx`：`useEffect(() => subscribeToBackendPortChanges(), [])`，
  跟随端口直到应用结束。

**测试**：`tests/unit/process/account/accountSwitchDirectories.test.ts`、
`tests/unit/process/account/cliSafeSymlink.test.ts`、
`tests/unit/process/account/backendPortChange.test.ts`、
`tests/unit/renderer/backendPort.dom.test.ts`、
`tests/unit/renderer/backendPortSubscription.dom.test.ts`、
`tests/unit/renderer/backendPortEndToEnd.dom.test.ts`、
`tests/unit/renderer/accountSwitch.dom.test.tsx`。

---

### A2. 切号后渲染进程还在用旧端口 ✅ 已修复

`ipcBridge.account.portChanged`（事件名 `account:port-changed`）早期定义了但**从未被触发或订阅**，
本该用来更新端口的通道一直是断的。

**现在的链路**（两端都要在）：

- 主进程 `packages/desktop/src/process/account/backendPortChange.ts` 的 `publishBackendPort(port)`
  同时做两件事：写 `globalThis.__backendPort`（主进程自己读），
  再 `ipcBridge.account.portChanged.emit({ backendPort })` 告诉渲染进程。
- 渲染进程 `packages/desktop/src/common/adapter/httpBridge.ts` 的
  `subscribeToBackendPortChanges()` 订阅该事件并 `setBackendPort(port)`。

**新增端口时的一个顺序约束**：`packages/desktop/src/index.ts` 的 `markBackendReady` 里，
`exposeBackendPort(backendPort)` 必须放在 `if (backendStartedOk) return;` **之前** ——
否则重启到新端口时 early return 会把旧端口留着。

---

### A3. 切号后仍显示上一个账号的会话列表 ✅ 已修复

**现象**：切号后侧边栏还是上一个账号的会话。后端数据其实已经按账号隔离（三个账号三个 DB，
各自 `--data-dir`，会话数 1/0/1）。

**根因**：会话列表住在**模块级单例**里（`useConversationListSync.ts` 的 `conversationsState`），
只由 `chat.history.refresh` / `conversation.listChanged` / `conversation.responseStream` 刷新 ——
切号时这三个都不触发。全量盘下来有 **~15 个模块级单例 + ~30 个 SWR key + configService 自己的缓存**，
好几个根本没有 reset 导出，也没有中心注册表。逐个定点失效要改 ~20 个文件，
而且以后**任何新的模块级缓存都会静默地把 bug 带回来**。

**修复**：引入中心化的 `packages/desktop/src/renderer/services/account/resetAccountState.ts`，
所有持有账号数据的缓存都把自己注册进去：

- SWR：`mutate(() => true, undefined, { revalidate: false })` 一把清空所有 key。
- 模块级 store：每个导出自己的 reset，统一登记在 `STORE_RESETS` 数组里。
- localStorage：账号维度的 key 集中在 `accountStorageKeys.ts`。

**刻意不做的事**：没有用 `configService.reset()` —— 它会清空 `subscribers`，
主题/i18n 的订阅会被静默杀掉。

**注意**：切号后**不再** `window.location.reload()`。reload 会把整个 renderer 拆掉，
窗口空白一段时间，而且 `reload: true` 这个参数名字有误导性 ——
它指的是 `resetConversationListSyncStore({ reload: true })`（重载会话列表），**不是页面 reload**。
2026-11 的老记忆说切号会 reload，那是旧版本行为。

---

### A4. 切号后右侧文件树只剩根节点 ✅ 已修复

**现象**：切号后 Explorer 只剩一个根节点，agent 创建的文件都看不到。

**根因**：一对"半重置"。

1. `packages/desktop/src/renderer/pages/conversation/explorer/monitorTransport.ts` 的 WS 客户端是
   **模块级单例**：`initExplorerRuntime()` 命中 `if (client) return client` 就直接返回，
   **跳过了 `configureExplorerStore`** —— 而 store 的 port 正是在那里绑定的。
2. 切号时 `resetExplorerState()` 把 store 的 `port` 置 null，**但没清这个单例**。
3. 于是下次 `initExplorerRuntime()` 走短路 → port 永远 null → 订阅永远发不出去 →
   树只剩根节点（**根节点来自 HTTP `GET /api/projects/{id}`，子节点只来自 WS `fs/subscribe`**）。

**修复（两处，缺一不可）**：`monitorTransport.ts` 导出 `resetExplorerRuntime()` 清单例，
并把它加进 `resetAccountState.ts` 的 `STORE_RESETS`。

**诊断启示**：这类"半重置"要查**每个模块级单例是否都跟着对应的 store 一起 reset**。
`explorerStore.runReconcile` 里的 `if (!port) return` 曾经是**静默**的，
加了一行 `console.warn('[explorer] reconcile skipped: monitor port not wired')` 才让它现形。

**无需用户配合切号的复现手法**（用 Vite dev 的模块路径在 renderer 里动态导入）：

```js
await import('/@fs/<repo>/packages/desktop/src/renderer/services/account/resetAccountState.ts').then((m) =>
  m.resetAccountState({ keepAuth: true })
);
```

这能精确复现切号的 store-reset 部分（不换后端、不 reload），从而在 CDP 里观察到
"reconcile skipped: monitor port not wired"。

---

### A5. dev 模式重启后窗口空白、且没有任何 renderer 错误 ⚠️ 非应用 bug

**现象**：开发模式重启 Electron 后窗口全白，**renderer 零报错、零 HTTP 请求**，但 `did-finish-load` 照样触发。

**根因**：dev 下 renderer 走 Vite dev server（HTTP），Chromium 的 HTTP 缓存留住了**旧的模块图**。
Vite 每次重启都会用新的 content hash 重新打包 optimized deps，
缓存里的旧 chunk import 404（`The file does not exist at .../node_modules/.vite/deps/chunk-XXXX.js`），
模块图永远加载不完。

**判据**：主进程日志能看到 HTTP 调用（在窗口创建之前，是主进程发的），
但 renderer 一个请求都不发 —— 这就是特征。仅 dev 出现，生产从磁盘加载构建产物不受影响。

**修复**：`packages/desktop/src/process/startup/devRendererCache.ts` 在创建窗口前清掉
`session.defaultSession` 的 HTTP cache 和 code cache（仅 dev）。缓存小的时候约 0.8s；
第一次遇到 885MB 缓存时耗时 46s。

---

### A6. 账号切换路径上仍未关闭的问题 ⚠️ 待办

| 问题                             | 位置                                                               | 说明                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `legacy-adopted.json` 无内容也写 | `packages/desktop/src/process/account/migrateLegacyAccountData.ts` | `reason: 'no-legacy-dir'` 分支也会 `markLegacyAdopted(scope.userId)`，**永久关闭了采纳窗口** —— 用户之后才装的数据永远不会被采纳                      |
| 存储拦截器切号后仍绑旧账号       | `packages/desktop/src/process/utils/initStorage.ts`                | `ConfigStorage.interceptor()` / `EnvStorage.interceptor()` 在切号后仍指向**上一个账号**的文件；`resetStorageHandles()` 是**死代码**（全仓库无调用方） |
| 渲染进程无全局 React 错误边界    | `packages/desktop/src/renderer/main.tsx`                           | 只有 `micro-app/views/MicroAppPlaceholder.tsx` 里有局部边界。渲染期抛错 → 整个 root 卸载 → 白屏而不是错误页                                           |
| `ensureCliSafeSymlink` 的父目录  | `packages/desktop/src/process/utils/utils.ts`                      | 已修（创建 `.aionui-accounts/` 父目录后再 `symlinkSync`），但**仅 macOS 路径**，Node platform 服务报告 `needsCliSafeSymlinks() === false`，实际未测过 |

---

## B. 后端端口与 WebSocket

### B1. 微应用拿着过期的后端端口 ✅ 已在 feature-run2 修复，**develop 未包含**

**现象**：桌面端后端监听**临时端口**。应用启动时先起一个（共享 dev data-dir），
等账号域解析完再拿账号自己的 data-dir **重启**一次 —— 端口就变了（59791 → 60204）。
子应用的 `baseApi` 是**挂载那一刻的快照**，端口换了不重挂 →
子应用自己发的直连请求（笔记编辑器粘贴图片走的就是 Vditor 的 XHR）**全部连接被拒**，
而主进程 IPC 通道的数据（笔记列表、正文）却正常 —— 所以症状很奇怪：**一半功能好、一半功能挂**。

**修复（`feature-run2` 分支 `46edf681a`，尚未合入 `develop`）**：

- 新增 `packages/desktop/src/renderer/hooks/system/useBackendBaseApi.ts`：盯着
  `account:port-changed`，端口变了就把新 `baseApi` 交出去。
- `MicroAppHost` 把它放进 effect 依赖，地址一变就重挂子应用。
- `httpBridge.getBaseUrl(backendPort?)` 支持传端口，不再无条件用旧快照。

> ⚠️ **当前 `develop` 分支上这个修复不在**（`git merge-base --is-ancestor 46edf681a develop` 为否）。
> `develop` 的 `MicroAppHost` 仍然用 `baseApi ?? resolveBaseApi()` 的**一次性快照**，
> 且 `MicroAppHost` 的 props 里没有 `baseApi` —— 由 `MicroAppPlaceholder` 渲染时也没传。
> **如果需要"切号后子应用仍能直连后端"，必须先把这个修复 cherry-pick 过来。**

**判断方法**：这类"接口报错"极易被误判成后端没实现新接口。
**先 curl 一下真实端口**（`lsof -nP -iTCP -sTCP:LISTEN | grep aioncore` 找当前端口，
**别用报错 URL 里的旧端口**），能通就说明是端口漂移，不是接口问题。

---

### B2. WS 首帧被丢 —— 文件树「文件夹在、内容空」 ✅ 已修复

**现象**：桌面端右侧项目文件树只显示文件夹，看不到里面的文件。

**根因（不在后端）**：aioncore 的 `fs/subscribe`、`fs/delta` 都正常，已用本地实例验证过。
问题在渲染进程的 WS 单例 `packages/desktop/src/common/adapter/httpBridge.ts`：
Explorer 的**第一帧 `fs/subscribe` 必然发在 socket 还处于 CONNECTING 时**，
而 `wsSend` 原来在 `readyState !== OPEN` 时**直接丢帧**。
请求被拒 → `explorerStore` 回滚 `current` 且按设计不立即重试 → 目录清单永远没到。

**修复**：

- `wsSend` 在 CONNECTING 时**入队**（上限 `WS_OUTBOUND_QUEUE_LIMIT = 200`），`open` 时按序 flush。
- socket 在 open 前关闭时清空队列并广播 `realtime.reconnected`（让挂起的请求被拒、消费方重新声明）。
- `resetWsForBackendRestart` 也广播该事件；首次握手失败后再连上时同样广播。

**教训**：**Explorer 的根节点行来自 HTTP（`GET /api/projects/{id}`），子节点只来自 WS。**
所以「文件夹在、内容空」= WS 侧完全没收到数据，**不是目录内容真的为空**。

---

### B3. `realtime.reconnected` 的广播时机 ⚠️ 刻意设计，别改

`httpBridge` 的广播规则：

- **只在重连成功的 `open` 事件里广播**
  （判断条件 `isReconnect = wsHasOpened || wsFailedAttempts > 0`）。
- `close` 事件里**仅当出站队列非空**才广播（清掉 CONNECTING 期间入队的帧）。

看起来像洞（"挂起的请求 close 时没人拒"），其实是闭环的：挂起的 `fs/subscribe`
会在**下一次 open + isReconnect** 时被 `MonitorClient.handleReconnect` 的 `rejectAllPending` 拒掉，
`explorerStore.onReconnect` 再全量重声明。

**如果改成 close 时广播**：消费者会对着死 socket 做 reconcile（重发订阅 → 立即失败 → 回滚），
纯无用功；而且现有测试 `emits realtime.reconnected only after a prior websocket open` 会挂。
2026-12-08 曾改错后撤销，只补了说明注释。

> **通用原则**：判断"这是不是 bug"前先看**现有测试锁定的语义** —— 测试名就是规格说明。

---

## C. 外部登录与 deep link

### C1. `from=aionui` 在 CAS 跳转中丢失 ✅ 结论明确，修复需换入口 URL

外部登录靠 URL 上的 `?from=<scheme>` 让 AIPaaS 前端在登录成功后回调
`<scheme>://auth/callback?token=...&userId=...&username=...`。

**AIPaaS 前端的三处机制**（后端/前端源码在本地 `~/Documents/workspaces/2026/aionui/cas/aipass/`）：

1. **from 白名单**：`{aionui, badouwork, badouworkenterprise}`。
   查表得回调 base，查不到返回 `from-param-missing`，deep link 不触发。
   - `aipaas-public`（public flavor，当前 `FLAVOR`）**已含** `badouworkenterprise` ✓
   - `aipaas-front`（enterprise flavor）**只有** `{aionui, badouwork}` ✗
2. **from 读取顺序**：`location.search` → hash query → localStorage 键 `aipaas_auth_from`。
   （public 版实测该 localStorage 键会被写入，是可靠兜底。）
3. **回调触发点**：登录成功后用**隐藏 iframe**（`createElement('iframe')` + `src = 回调URL`）
   触发，而不是 `location.href`。

**关键事实**：enterprise flavor 走 CAS —— axios 的 401 拦截器 `location.href = headers.casloginurl`，
而 `service` 参数是后端**硬编码**的 `.../aipaas-service/system/security/logon/findSystemInfo`，
**不携带当前页面的 query**。CAS 往返后 SPA 在没有 `from` 的 URL 上重载 →
`from-param-missing` → deep link 不触发。

**结论**：修复只能做在桌面端，或换一个不带 CAS 的入口 URL，改前端无效。
enterprise flavor 还额外受白名单限制 —— 只修桌面端不够。

**排查"外部登录回调不到桌面端"时分三层定位**（三者症状相同：回到登录页；根因完全不同）：
(a) 桌面端 scheme 链路是否一致；(b) AIPaaS 前端白名单是否含该 scheme；(c) CAS 是否吞掉了 `from`。

---

### C2. 改 deep link scheme 必须同步 4 处 ⚠️ 漏改会静默失效

改桌面端 scheme（如 `badouwork` → `badouworkenterprise`）时**必须同步 4 处**，
漏改任何一处都会让外部登录回调**静默失效**（没有报错，只是回到登录页）：

| #   | 位置                                                                          | 作用                                                       |
| --- | ----------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | `packages/desktop/src/process/services/protocolClient.ts` → `PROTOCOL_SCHEME` | 解析用（`deepLink.ts` 现在是 re-export，不要再定义第二份） |
| 2   | `packages/desktop/electron-builder.yml` → `protocols.schemes`                 | mac/win 注册                                               |
| 3   | `packages/desktop/electron-builder.yml` → `linux.desktop.entry.MimeType`      | `x-scheme-handler/<scheme>;` —— **最容易漏**               |
| 4   | `packages/desktop/src/renderer/api/config.ts` → `EXTERNAL_LOGIN_FLAG`         | `from=<scheme>`，AIPaaS 用它拼回调 URL                     |

**防线**：`tests/unit/api/flavorConfigUrls.test.ts` 的不变量测试 ——
它从 `electron-builder.yml` 读 scheme 再断言 `EXTERNAL_LOGIN_FLAG`，
改一处即可发现漂移。**不要在测试里硬编码 scheme 字面量。**

---

### C3. macOS 开发模式下 `badouwork://` 回调丢失 ✅ 已修复（`68671ad20`）

**现象**：打包版外部登录正常，**开发模式回调落空**。

**根因（两点）**：

1. 开发模式实际运行的 bundle 是 `node_modules/electron/dist/Electron.app`，
   机器上**每个 clone 的 bundle id 都一样**（`com.github.Electron`）。
   LaunchServices 按 bundle id 解析 scheme，可能把回调交给**另一个 clone** 的 Electron.app，
   而那个进程是**不带 app 路径**启动的 —— Electron 只跑自己的默认 app，回调被静默丢弃。
2. 打包时注册的默认 handler 可能被另一个 checkout 抢走，之后这个进程拿不到。

**修复**：

- 新增 `packages/shared-scripts/src/prepare-dev-protocol-handler.js`（作为 `predev`/`prestart`/
  `prestart:multi`/`precli` 的前置步骤）：给 Electron.app 写入 clone 唯一的
  `CFBundleIdentifier`（`com.badouwork.dev.<bundle 路径 hash>`）并声明 `CFBundleURLTypes` 的
  `badouwork` 条目，再用 `lsregister -f` 重新注册。幂等，仅 macOS 执行。
- 新增 `packages/desktop/src/process/services/protocolClient.ts`：`PROTOCOL_SCHEME` 与注册逻辑
  **收敛到一处**（`deepLink.ts` 改为 re-export，避免两份定义漂移）。
- 打开浏览器前重新调用 `registerProtocolClient()`，把这个进程重新登记为该 scheme 的默认 handler。
- 排查步骤与验证方式（`open badouwork://auth/callback`）写进
  `docs/contributing/development.md`。

---

### C4. 登录页重复订阅 deep link 回调 → 页面空白 ✅ 已修复（`0d41ad1e3`）

**根因**：一次坏合并把 `ipcBridge.auth.externalLoginCompleted` 的订阅又加回了登录页，
同时**丢掉了 `useAuth()` 里 `completeExternalLogin` 的解构** ——
于是登录页每次渲染都抛 `ReferenceError: completeExternalLogin is not defined`，
因为渲染进程**没有全局 React 错误边界**（见 A6），整个 root 被卸载 → 白屏。

**修复**：登录页**不再**自己订阅 `externalLoginCompleted`。
`AuthProvider` 挂载于整个应用生命周期，已经在处理这个回调（带去重，防止同一个 token 被应用两次 →
切两次账号）。导航由 `status === 'authenticated'` 的 effect 驱动。

**测试**：`tests/unit/login-page-deeplink.dom.test.tsx`（新增）。

---

## D. 鉴权与会话

### D1. AIPaaS「老是要重新登录」 ✅ 已修复（`2b2a26fc8`）

**根因**：**7 天是 JWT 的 `exp`，不是会话寿命。**

- JWT：`jwt.expiration: 604800`（7 天），实测本机 token 的 `exp − 签发时间 = 604800` 秒。
- 服务端鉴权：`LoginInterceptor.getCertificateFromToken()` 查的是**内存里的 `TokenCacheContainer`**，
  **不是 JWT 的 exp**；TTL 是 `badou.oauth2.token.timeout`，框架默认 **1 小时**，
  且**只在每个通过鉴权的请求结束时**由 `afterCompletion` 里的 `renewToken()` 续一次。
- 结论：**闲置超过 1 小时 → 服务端回收 token → 下一次碰 AIPaaS 功能就被拒 → 踢回登录页**，
  哪怕 JWT 还剩 6 天。桌面端原来从不检查 `exp`、也不发定时请求，
  所以不是"到点提示"，而是"用着用着突然被踢"。

**修复**：`packages/desktop/src/renderer/services/account/sessionKeepAlive.ts`
每 15 分钟打一次能走到 `LoginInterceptor` 的轻量业务接口续窗口；
新增 `tokenExpiry` 解出 JWT 的 `exp`，用来区分「token 真的过期」和「服务端提前回收会话」。

**响应形状（实测生产，挑保活接口时必须知道）**：

- public（`aipublic-platform`）：无效 token → HTTP 401 + JSON。
- enterprise（`aipaas-service`）：无效 token → **HTTP 200 + 空 body**。
  原因：`LoginInterceptor.preHandle` 末尾 `if(!isLogin && !CAS_ENABLED) sendError(401)` ——
  CAS 开启时不写 401，这是设计如此。
- 因此保活接口必须选**能走到 `LoginInterceptor` 的业务接口**：
  走不到（Spring Security 过滤层拦掉的 `/system/security/logon/userInfo`）就不会触发 `renewToken`；
  免鉴权的 `/system/security/logon/findSystemInfo` 会续期，但**分辨不出 token 是否还有效**。

---

### D2. CSRF 只在非 local 模式生效 ⚠️ 桌面端切 aionpro 后才第一次生效

`BadouWorkCore/crates/aionui-app/src/router/routes.rs` 只在
`services.identity_mode.is_local()` 为 false 时挂载 CSRF 双提交中间件。
`--local` 后端（桌面端目前启动的就是它）**任何路由都不跑 CSRF 校验**。

**为什么重要**：桌面端切到 `AionPro` 模式后，CSRF 校验会**第一次**出现在桌面端自己的请求路径上。
CSRF 的 bearer 豁免不是"方便"，而是**桌面端能工作的前提** ——
renderer 读不到也发不出 `HttpOnly` 的 session cookie，也拿不到 CSRF cookie。

**硬性要求**：桌面端切 `--identity-mode aionpro` 后必须发 `Authorization: Bearer <jwt>`，
并且**不能**发 `aionui-session` cookie（豁免只适用于带 bearer 且不带 session cookie 的请求）。

**遗留**：桌面端 WebUI 浏览器模式走 `web-host` 代理，cookie 原样透传 → 那是 cookie 认证的，
**必须**发 `x-csrf-token`。桌面端目前没发。**建议单独开一个 issue 跟进。**

---

### D3. CSRF 豁免与 bearer 解析器是耦合的 ⚠️ 改一处要同时看另一处

`BadouWorkCore/crates/aionui-auth/src/csrf.rs` 的 AionPro CSRF 豁免，
调用的是**认证中间件用的同一个** `extract_bearer_token`
（`crates/aionui-auth/src/extract.rs`）。

**为什么**：CSRF 判定和 bearer 解析原本是两套独立实现，会漂移。
`60cd79c3` 的安全评审发现 `starts_with("Bearer ")` 接受空 token ——
非浏览器客户端发 `Authorization: Bearer ` 就能既被 CSRF 豁免、又能走 cookie 认证
（空 token 让 `extract_bearer_token` 返回 `None`，中间件回落到 session cookie）。
复用解析器彻底消除了这一类 bug。

**规则**：如果哪天放宽 `extract_bearer_token`（改成大小写不敏感、或允许多个空格），
**CSRF 豁免会同时被放宽**，必须重新做安全评审。不要在没看 CSRF 层的情况下放宽它。

**补充**：非 local 的 CORS 策略用 `allow_origin(AllowOrigin::mirror_request())` +
`allow_credentials(true)` + `allow_headers([AUTHORIZATION, ...])`，
**preflight 对所有 origin 都放行**。所以豁免的安全性靠的是
"bearer token 绝不会是 ambient 的、也绝不回落到 cookie"，**不是**靠 CORS 挡住 preflight。

---

## E. 文件展示与消息管线

### E1. aionrs 的 `Write` 工具与前端 `WriteFile` 管线对不上 ✅ 已修复

**根因**：aionrs 引擎的写文件工具叫 **`Write`**（不是 `WriteFile`），消息是 `type='tool_call'`
单条消息，结构 `{name:'Write', args:{file_path, content}, status:'completed'}` ——
**没有 `result_display`、没有 diff**。

而前端文件卡片管线（`MessageList.processedList` 的 `pushFileDiffChanges` → `file_summary` →
`MessageFileChanges`）只认 `tool_group` 里 `name==='WriteFile'` 且 `result_display` 含 `file_diff`
的消息（gemini/acp 平台）。两边对不上 → aionrs 写的文件被折叠进 View Steps（`tool_summary`），
用户看不到可点击的卡片。

**修复**：

- `packages/desktop/src/renderer/utils/file/aionrsWriteFile.ts`（新）：
  把 `Write` + `args.file_path` 转成**无 diff** 的 `FileChangeInfo`
  （`insertions = 行数, deletions = 0, diff = ''`），走 `file_summary` 卡片。
- `MessageFileChanges`：对无 diff 条目用 `originalPath`（绝对路径）打开，
  **不走 `relativePath`**（会被 workspace 拼接错）。

**通用规则**：aionrs / aioncore 分属另外的仓库（`~/Documents/workspaces/2026/aionui/aionrs`、
aioncore 只有编译产物），改不动时**前端兼容层是正解**。
aionrs 以后新增工具（如 Edit）也要在前端加同类桥接。
**判断"消息长什么样"先查数据库**：`~/.aionui-accounts/<账号>-dev/aionui-backend.db` 的
`messages` 表最快。

---

### E2. agent 回复里的裸文件路径点不动 ✅ 已修复

**现象**：agent 报告"文件写好了"时把路径写成**裸文本**（常在 ```代码块里，
或`open "…/a.docx"` 命令中）。Markdown 只让*链接*可点，所以那些路径是死的。

**修复**：新增 `packages/desktop/src/renderer/components/Markdown/filePathDetection.ts`（路径识别）+
`remarkFilePaths.ts`（remark 插件），`CodeBlock` 在代码块下方渲染可点击文件链接列表。

**四个必须记住的坑**：

1. **remark 插件必须以 attacher 形式传**：`REMARK_PLUGINS = [..., remarkFilePaths]`（**不带括号**）。
   带括号返回的是 transformer，unified 会把它当 attacher 调用 → 第一个参数是 processor 不是 tree →
   `tree.children` 报 "Cannot read properties of undefined"。
   unified 在 `freeze()` 里做 `attacher.call(self, ...options)`，**返回函数**才被当 transformer。
   （也别用 `[plugin, options]` 元组，用工厂 `createRemarkFilePaths(options)` 返回 attacher。）
2. **只有绝对路径能安全转 `file://`**：`file://src/a.ts` 会被 URL 解析成 host='src'、
   pathname='/a.ts' → 路径错位。相对路径需要 workspace 根，remark 阶段拿不到，所以不做。
3. **识别规则要保守**：只认绝对路径、`~` 开头、带扩展名的相对路径。
   `URL_SCHEME_PATTERN` 必须要求 **≥2 个字符**（`/^[a-z][a-z0-9+.-]+:/i`）——
   单字母 + 冒号是 Windows 盘符 `C:\...`，用 `*` 会把它当 scheme 排除掉。
   尾随标点要**连中文一起剥**（`，。；：！？、）》」`），否则 `文件是 /a/b.docx。` 会把句号吞进路径。
4. **行内代码（`inlineCode`）也要处理**：agent 常用 `` `路径` `` 引用文件。
   插件要 handle `text` 和 `inlineCode` 两种节点，把 inlineCode 替换成含 link 的节点序列。

**路径解析顺序**：绝对路径 → `.../` 与 `~/...` 省略形式 → 裸文件名。

- `.../X` 和 `~/.../X` 两种省略前缀都要认（正则 `^(?:~\/)?\.\.\.\/(.+)$`）。
  注意 agent 实际写的是 `.../claude-temp-xxx/accounts.txt`，**`...` 开头、没有 `~`**。
- `~/...` 用"工作区后缀匹配"：workspace 末段 == tail 首段 → workspace + 剩余部分。
- **裸文件名**（`aioncore-notes.md`）走"会话已知生成文件表"：
  `MessageList` 从工具消息收集 `Write`/`Edit` 的 `args.file_path` 和 `WriteFile` 的
  `result_display.file_name`，组成 `Map<小写 basename, 绝对路径>`，
  经 `packages/desktop/src/renderer/pages/conversation/Messages/generatedFilesContext.ts`
  传给 MarkdownView 的 remark 插件。
- knownFiles 覆盖不到 **ExecCommand 跑脚本生成的文件**（工具消息里没有路径）→
  `resolveBareNameInWorkspace` 把无目录的裸文件名解析为 `<workspace>/<文件名>`。
  含目录的相对路径仍然**不猜**（保持纯文本）。猜错的兜底是预览面板的 missingFile 状态。

**已复用的现成能力**（不用重写）：`markdownUtils.resolveLocalFileLinkReference`、
`LocalFileLink` 组件（自带复制按钮）、`MarkdownView` 的 `urlTransform`（已放行 `file://`，
react-markdown 默认会 sanitize 掉）、`useLocalFilePreview` → `openPreview`、
`MessageText` 的 `onLocalFileLink`（**无需改 MessageText**）。

**验证手法**：ShadowView 用 shadow DOM，light DOM 里 `querySelectorAll` 查不到 ——
CDP 里要**递归穿透 `el.shadowRoot`** 才能统计 `[data-local-file-path]`。

---

## F. qiankun 微应用

### F1. 第二次打开笔记时 router 崩溃 ✅ 已修复（`8ba6388de`）

**报错**：`Uncaught TypeError: r.has is not a function` at `__privateAdd` (react-router) →
`new DataRoutes` → `createRouter` → `createMemoryRouter`。

**根因**：`App.tsx` 用 `useMemo(() => createRouter(routerBase), [routerBase])` 拿 router。
**`useMemo` 的工厂在 React render 阶段执行**，`createMemoryRouter()` 会在渲染过程中跑；
第二次打开时 react-router 内部那套私有字段（WeakMap）就炸了。

**修复**：改用 microapp-shared 的 `useRouter` —— router 按 `routerBase` 缓存，
同一 base 只创建一次，第二次打开时 `createRouter` 根本不会被调用。
`meeting-recording` 是同样的写法，一并改掉。

---

### F2. 打包后子应用没有样式 / 动态脚本全部失败 ✅ 已修复

**只出现在打包产物里，dev 一切正常。** 详见
`packages/microapps/shared/src/qiankun/mount.ts` 文件头的「坑一~坑五」注释。

**坑五（编辑器一片空白）**的完整链路：

- dev：入口被 `vite-plugin-qiankun` 改写成 inline `import()`，子应用代码以**原生 ESM** 运行，
  `window` 是真 window。Vditor 追加 `<script src=".../vditor/dist/js/i18n/zh_CN.js">` 时，
  qiankun 的 dynamicAppend patcher 判定「不是微应用自己追加的」（沙箱 proxy 没被访问过，
  `currentRunningApp` 为空），脚本走**浏览器原生加载** → 正常。
- prod：子应用整包被 qiankun 用 `eval` 塞进沙箱（`with(window){...}`，`window` 是 proxy）。
  Vditor 一读 `window.xxx`，proxy 的 get trap 就把 `currentRunningApp` 设成当前应用 →
  之后 `document.createElement('script')` 创建的元素被标记成「微应用追加」→ **qiankun 劫持这次 appendChild**。

  被劫持的代码在 `sandbox/patchers/dynamicAppend/common.js`：

  ```js
  var _referenceNode = _mountDOM.contains(refChild) ? refChild : null; // ← 这里炸
  ```

  `getAppWrapperHeadElement` 就是 `appWrapper.querySelector('qiankun-head')`，
  而坑四的修法（样式搬家）**并没有保住 `<qiankun-head>` 本身** ——
  React 的 `createRoot(wrapper).render()` 首次提交时 `root.textContent = ''`，
  把 wrapper 里的 `<qiankun-head>` 一起抹了。于是 `querySelector('qiankun-head') → null`
  → `null.contains(refChild)` → `TypeError`。
  异常从 `appendChild` 里抛出来，**脚本根本没被加载**，Vditor 的语言包 promise 随之 reject，
  `init()` 永远不执行 → 编辑器 DOM 一片空白。
  控制台上**只有 Vditor 自己写死的一句假提示**（`.../zh_CN.js net::ERR_ABORTED 404`），
  真实原因（TypeError）被它吞掉了。

**修法**：**别让 React 拥有那个装着 `<qiankun-head>` 的容器**。
React 改挂到容器里一个专属的子节点上，`<qiankun-head>` 作为兄弟节点原封不动地活着，
qiankun 的 `getAppWrapperHeadElement()` 就永远拿得到它。

**坑一~四摘要**：`props.container` 是 HTMLElement 不是选择器字符串；
`__POWERED_BY_QIANKUN__` 在 dev 模式下读不到；
standalone 的挂载点不能叫 `#root`（shell 的 `index.html` 里就有）；
打包后子应用彻底没有样式。

---

### F3. 子应用 `baseApi` 是相对路径 → 请求打到 renderer 自己 ✅ 已修复（`0e483cb40`）

**现象**：笔记编辑器粘贴图片插不进去。

**根因**：Electron 下微应用由 `MicroAppHost` 挂载，而 `baseApi` 的兜底值是相对路径 `/api` ——
Vditor 的 `POST /api/fs/upload` 因此打到 **renderer 自己的源**（dev 下是 Vite dev server → 404，
打包后是 `file://` 相对路径 → 直接失败）。notes 的数据通道早已迁到 `window.ipcBridge`，
只有 Vditor 的图片上传还留在旧的 baseApi 写法上。

**修复**：`MicroAppHost` 的 baseApi 兜底改用 `resolveBaseApi()` ——
Electron 下给 `http://127.0.0.1:<__backendPort>/api`，WebUI 下仍是同源 `/api`。
同时：上传成功后收起 Vditor 自己弹的「上传中...」提示（原来会一直挂在屏幕上）；
插入前恢复 `upload.range` 里存的粘贴时光标位置（上传是异步的，原来光标跑掉后图片会插错地方）。

**注意**：这个修复解决的是"相对路径"，**端口漂移**是另一个问题，见 B1。

---

## G. 笔记与知识库

### G1. 笔记图片用 base64 存进正文 ✅ 已完成

2026-11-30 起，图片从「base64 存进笔记正文」改成「图片落后端固定目录 +
正文存相对路径 `assets/<noteId>/<file>`」。

- 后端 `BadouWorkCore`（另一个仓库）：新增 `POST /api/notes/{note_id}/assets` 与
  `GET /api/notes/assets/{note_id}/{file}`。**先后端、再前端。**
- 后端笔记正文按账号隔离落在 `<data_dir>/notebooks/users/<user>/notes/`，
  图片目录必须跟着隔离；桌面端后端永远 `--local` 启动（中间件不校验 token），
  `<img src>` 才能直接指向后端取图。
- 前端：`packages/microapps/notes`。

### G2. 知识库列表「N 份文档」恒为 0 ✅ 已修复（`1342bc910`）

接口的 `fileCount` 给的是**字符串**（`"2"`），而映射按 `typeof === 'number'` 判断 ——
数字字符串全被判成「没这个字段」。

- 文档数统一走 `parseCount`（字符串/数字都吃；缺失时留空而不是当成 0）。
- 说明文字改用 `storageBaseDesc`（存储类型，如「向量库」）优先，`flgPublicDesc`（创建人）兜底 ——
  后端没有真正的描述字段。
- owner 改用 `flgPublicDesc`（人名），`shareObject` 是 id 码，对人不可读。
- 行类型补上 `flgShare` / `storageBase` / `status` 等实际返回的字段。

### G3. 知识库上传后列表不动 ✅ 已修复（`aacb77e83`）

上传接口是异步处理的：接口返回时文档还没进列表，只刷新一次的话用户看到的还是「上传了但列表没动」。

`useKnowledgeBaseDocuments` 新增 `pollUntilTotalGrows`：立即刷一次，之后每 2 秒再刷，最多 15 次；
文档总数一变大就立刻停；组件卸载时清掉定时器。详情页上传成功后也改走轮询。

### G4. 新增知识库失败却当成功 ✅ 已修复（`bc2f10edd`）

平台的保存接口**业务失败时 HTTP 仍是 200**，靠信封里的 `hasOk: false` 表示。
之前响应体被整个忽略，任何 200 都当成功 —— 失败时弹窗照关、列表照刷，
用户以为建好了，其实库里没有这个库。

现在解析响应信封 `{ hasOk, tip, message, bean, save }`：
`hasOk === false`（也认接口文档里的 `success === false`）→ 业务失败，
submit 返回 false、不回调 `onSuccess`（弹窗不关、列表不刷）；
错误文案优先用平台的 `message`，`message` 为空时给通用提示「新增失败」；
`tip` 是给开发看的失败码（如 `"FAIL"`），只打到 console，不展示给用户；
空响应体 / 非 JSON 响应维持原行为（按成功处理），只多一条 warn 日志。
新增 i18n key `knowledgeBaseCreateFailed`（13 个语言全部补齐）。

---

## H. 工程环境与 CI

### H1. GitHub 退役 `macos-14` runner ✅ 已修复

GitHub 在 **2026-11-02** 退役了 `macos-14`（Sonoma）托管 runner 镜像
（**Intel 和 arm64 两个都退役**）。Azure DevOps 的 Intel 镜像延长到 2026-11-23，
但**该延长不适用于 GitHub Actions**。

**症状**：job 显示 **"This job was cancelled"**、运行约 1 秒、**一个 step 都没跑** ——
**不是构建失败**。真实错误只在 job 的 Annotations tab 里：

> The configuration 'macos-14-arm64-us-default' is not supported

也可以用 `curl https://api.github.com/repos/<owner>/<repo>/actions/jobs/<job_id>/annotations` 查
（公开仓库不需要认证；job logs 的 `/logs` 需要 admin）。

**当前状态**：本仓库已改用 `macos-15`（macOS 15 **Arm64**），
`macos-arm64` 和 `macos-x64` 两个构建目标**都在 arm64 主机上跑**，
x64 产物通过 `npm_config_arch` 交叉编译。

**当前可用 label（2026-11）**：`macos-latest`/`macos-26`（arm64）、`macos-26-intel`（x64）、
`macos-15`（arm64）、`macos-15-intel`（x64）。
⚠️ **`-large` = x64，`-xlarge` = arm64** —— 命名反直觉。
GitHub 同时最多只维护 2 个 GA macOS 镜像，macos-15 迟早也会 deprecate；
下次升级前查 `https://raw.githubusercontent.com/actions/runner-images/main/README.md`。

### H2. 残留的 `react@19.2.8` 让所有 dom 测试全挂 ⚠️ 本机仍存在

**症状**：跑 dom 测试，`tests/unit/auth-context.dom.test.tsx` 等**大量文件全挂**，
报 `TypeError: Cannot read properties of null (reading 'useContext')`，
栈里是 `node_modules/.bun/react@19.2.8/...` 而 `react-dom` 用的是顶层 19.3.1 ——
**两份 React**，`react-i18next` 拿到旧的那份，hook dispatcher 是 null。

**原因**：bun 的 `.bun` store 里残留了旧的 `react@19.2.8`（`bun.lock` 里其实只有 19.3.1），
`react-i18next` 的 peer 解析到了残留目录。`bun install --frozen-lockfile` 报 "no changes" 修不掉。

**修法**：`bun install --force`（约 2 分钟，会重编 better-sqlite3 等原生依赖）。

> ⚠️ **本机当前状态仍是坏的**：`node_modules/.bun/react-i18next@14.1.3+.../node_modules/react`
> 仍软链到 `react@19.2.8`，而顶层 `react` / `react-dom` 是 19.3.1。
> 跑 dom 测试前先确认 `ls node_modules/.bun/ | grep '^react@'` 只有一个版本。

**排查前先看**：大面积报 `useContext` / `Invalid Chai property: toHaveFocus` 时，
先怀疑环境而不是自己的改动。另外**全量套件本身有 30 个预先存在的失败**
（i18n 文案、打包配置、spec saver 等）——
判断自己的改动是否引入回归，要**对比改动前后的失败清单是否逐字节相同**，别看总数。

### H3. 仓库根目录混入了 vite 配置备份文件 ⚠️ 待清理

仓库根目录有 4 个 `electron.vite.config.<timestamp>.mjs` 文件被**提交进了 git**
（`electron.vite.config.1786676535007.mjs` 等）。它们是 electron-vite 生成的备份文件，
本意是临时产物。结果是 `format:check` 要为这些备份文件做格式化
（commit `6b4a683c5` 就是"格式化 electron.vite.config 备份以通过 format:check"），
而且 `prek` 的全文件尾行/空白检查也会扫到它们。

**建议**：加 `.gitignore` 规则并从版本库移除。

---

## I. 排查手法（可复用）

这些是上面那些问题里总结出来的通用取证方法，**下次直接照做**。

### I1. 分层取证：把"后端没发"和"前端没接"分开验证

排查 Explorer / 任何推送类问题时，**不要**只看 UI：

1. **后端侧**：直接查 HTTP 接口 + 手工发 WS 帧。
   - `curl http://127.0.0.1:<port>/api/projects/{id}` 看 HTTP 侧的数据。
   - 手工 WS 探查 `fs/subscribe`：envelope 是 `{name:'fs', data:{jsonrpc}}`，
     **targets 用 `{pe_id, relative_path}`，传 `path` 会 invalid_params**。
   - **本地起 aioncore 探协议**（不必起 Electron）：
     ```bash
     ~/Desktop/aioncore-bundle/aioncore --local --port 25999 \
       --data-dir /tmp/probe/data --work-dir /tmp/probe/work \
       --managed-resources-mode bundled --log-level debug
     ```
     `--local` 免鉴权、用 `system_default_user`；`--managed-resources-mode bundled` 避免联网下载。
     建项目：`POST /api/conversations` body `{"type":"aionrs","name":"x","extra":{"workspace":"/abs/dir"}}`
     （目录必须先存在，否则 `WORKSPACE_PATH_UNAVAILABLE`）。
     项目根在 sqlite 的 `project_explorer` + `folders` 两张表里。
     快照在响应 `result.snapshots` 里，增量是 `fs/delta` 通知。
   - **后端只对已订阅的目录发增量**：新建子目录时只在上报父目录发一条 `added`，
     子目录里的文件必须等订阅该子目录才会推。

2. **中间层**：aioncore 日志里 `fs dispatch` 的条数是「渲染进程有没有发过订阅」的**铁证**。

3. **前端侧**：用 CDP 看 renderer 内部状态。
   `REMOTE_DEBUGGING_PORT=9222 bun run dev`，
   `Network.webSocketFrameSent` / `Runtime.consoleAPICalled` 能看到 debug 级 `[monitor]` 日志
   （**electron-log 看不到 renderer 的 console**）。

### I2. 端口漂移 vs 接口没实现

看到"接口报错"先 **curl 真实端口**：
`lsof -nP -iTCP -sTCP:LISTEN | grep aioncore` 找当前端口，**别用报错 URL 里的旧端口**。
能通 → 端口漂移；不通 → 才是接口问题。

### I3. 区分主进程与渲染进程的日志

主进程日志里 `[httpBridge]` 行**两个进程都会打**。区分方法：
**对比行号与 "Main window created" 的先后** —— 在它之前的调用来自主进程。

**preload 的 `console.log` 不会进主进程日志**（electron-log 只抓主进程的 console）。
要观察 renderer，用 `ipcBridge.application.writeRendererLog`。

### I4. CDP 穿透 Shadow DOM

ShadowView 用 shadow DOM，light DOM 里 `querySelectorAll` 查不到 ——
CDP 里要**递归穿透 `el.shadowRoot`** 才能统计元素。

### I5. 查数据库而不是猜消息结构

判断"后端发过来的消息长什么样"，直接查
`~/.aionui-accounts/<账号>-dev/aionui-backend.db` 的 `messages` 表最快。

### I6. reload 后要等

`location.reload()` 之后模块体约 **3.5s** 后才跑 —— 检查太早会看到"没有 HTTP 调用"，
看起来像失败，其实不是。

---

## 相关记忆

本文档由项目记忆库（`.claude/.../memory/`）汇总而成，每条根因在记忆库里都有对应的独立条目，
含完整代码引用与「How to apply」。以下主题有对应记忆：

`multiuser-blank-page-root-cause`、`account-switch-explorer-port-dead`、
`desktop-explorer-empty-folder-root-cause`、`explorer-reconnect-design-is-intentional`、
`microapp-stale-backend-port`、`aipass-login-from-flag-cas-redirect`、
`deeplink-scheme-rename-contract`、`aipaas-token-session-ttl`、
`aioncore-csrf-only-non-local`、`aionpro-csrf-bearer-coupling`、
`aionrs-write-tool-vs-writefile-pipeline`、`markdown-bare-file-path-links`、
`aioncore-local-fs-protocol-probe`、`note-image-relative-path-plan`、
`macos-14-runner-retired`、`stale-react-copy-breaks-dom-tests`
