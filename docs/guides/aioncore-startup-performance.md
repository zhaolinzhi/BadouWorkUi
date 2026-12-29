# AionCore 启动性能优化清单

本文记录 BadouWork 启动时 AionCore 后端的耗时构成与优化建议，供 AionCore 仓库（`../AionCore`）实施。

所有数字来自本机实测日志（`~/Library/Logs/BadouWork-Dev-2/<date>/*.aioncore.log`），时间戳取自 aioncore 自身的 `startup:` 系列日志。

---

## 一、实测耗时构成

一次典型冷启动，从进程 spawn 到 `AIONCORE_READY`（后端可服务）共 **7.2 秒**：

| 阶段                                                         | 耗时      | 是否阻塞就绪 | 性质         |
| ------------------------------------------------------------ | --------- | ------------ | ------------ |
| socket bind + builtin skills + 数据库初始化                  | **0.17s** | 是           | 纯本地，很快 |
| 43 个 CLI 的 `path-lookup` 探测                              | 0.06s     | 是           | 纯本地，很快 |
| **AgentRegistry hydrate（43 个 agent 的 `--version` 探测）** | **3.27s** | **是**       | ⚠️ 主要瓶颈  |
| module state: system                                         | 0.64s     | 是           | 见第二节     |
| module state: connection_test                                | 0.58s     | 是           | 见第二节     |
| module state: mcp                                            | 0.56s     | 是           | 见第二节     |
| module state: office                                         | 0.55s     | 是           | 见第二节     |
| module state: shell                                          | 0.60s     | 是           | 见第二节     |
| 其余 module state 阶段                                       | ~0.05s    | 是           | 纯本地构造   |

**本地文件部分合计只有 0.23 秒。** 慢的都不是「加载本地资源」，而是「探测外部依赖是否可用」。

> 参考：同一台机器上，BadouWork 侧从窗口创建到界面可交互约 13 秒。其中后端这 7.2 秒是硬串行在关键路径上的。

---

## 二、瓶颈 1：AgentRegistry hydrate —— 3.27 秒

### 现象

```
03:50:52.973  43× "node runtime probe decided" (path-lookup)   ← 60ms，快
03:50:56.244  "AgentRegistry hydrated" total=43 available=2 unavailable=41
```

`43 个 agent，只探测出 2 个可用，41 个不可用`，而这 41 个探测花掉了 3.27 秒。

### 根因

代码位置：`crates/aionui-ai-agent/src/registry.rs`

- `AgentRegistry::hydrate()`（第 269 行）→ `validate_cli_candidates()`（第 995 行）
- 探测已用 `buffer_unordered(CLI_PROBE_CONCURRENCY)` 并发，**并发度 8**（第 41 行），43 个 agent 分 6 批
- 单个探测预算 `CLI_VERSION_TIMEOUT = 5s`（`crates/aionui-ai-agent/src/cli_probe.rs:10`）

真正的问题在**探测对象的选择**：

`crates/aionui-runtime/resources/acp-registry-npx-lock.json` 里 13 个 npx 后端中，**12 个的 `skip_version_probe` 是 false**：

```
autohand     @autohandai/autohand-acp@0.2.1
codebuddy    @tencent-ai/codebuddy-code@2.164.0
deepagents   deepagents-acp@0.1.7
dimcode      dimcode@0.5.16
dirac        dirac-cli@0.5.19
glm-acp-agent glm-acp-agent@1.14.0
grok         @xai-official/grok@1.0.52
kilo         @kilocode/cli@7.8.8
mimo-code    @mimo-ai/cli@0.1.9
minimax-code @minimax-ai/code@0.2.7
nova         @compass-ai/nova@1.1.52
pi           pi-acp@0.0.34
```

这些 agent 的探测路径会落到 `cli_probe::validate_with_budget()`（`cli_probe.rs:84`）：先 `resolve_command_path()` 找二进制，找不到就失败；**但如果找到的是 npx 桥接**（`bridge_binary == "npx"`），就要走 `npx -y <pkg>@<version> --version`。

`npx -y` 会**从 npm 联网下载整个包**（`@kilocode/cli`、`@tencent-ai/codebuddy-code` 等体积都在几十 MB 级）。下载超时受 5 秒预算约束——12 个 agent × 6 批，理论上可累积到 30 秒；本机实测 3.27 秒是因为 npx 缓存命中或快速失败，但**在无缓存的首次启动/新机器上，这一段会显著变长**。

补充证据：`node runtime selected`（含 npx 路径）在 `03:51:03.707` 才出现，比 `AgentRegistry hydrated`（`03:50:56.244`）**晚 7.5 秒**——即探测阶段 npx 运行时还没准备好，探测必然失败，等于白等。

### 建议

**A. 启动路径不跑 npx 探测（推荐，改动最小）**

`validate_with_budget()` 已经为 npx 后端预留了跳过分支（`cli_probe.rs:90-104`，检查 `should_skip_registry_npx_version_probe`），但该开关来自锁表里逐项的 `skip_version_probe` 标记，目前只有 1 项为 true。

把**全部 12 个 npx 后端**的 `skip_version_probe` 置为 true，让它们与已有的跳过项走同一路径：启动时不联网探测，直接按「未安装」处理（`available=false`），等 `spawn_slow_probe_recheck()`（`registry.rs:366`）在后台补探测。

这样启动期的联网探测降为 0，3.27 秒可降到 0.3 秒量级。

**B. 探测整体移出就绪关键路径**

`crates/aionui-app/src/services.rs:263-266` 里 `agent_registry.hydrate().await` 是**直接 await** 的，它阻塞服务构建，进而阻塞 router 组装和 `AIONCORE_READY`。

参照已有的 `spawn_slow_probe_recheck()` 模式：把 hydrate 改成「加载元数据 + 落快照」同步完成，把 `--version` 探测整体挪到后台任务，就绪不等待。

**C. 提高并发度**

`CLI_PROBE_CONCURRENCY = 8`（`registry.rs:41`）。若保留部分探测，可提到 16-32——43 个 agent 在并发 32 下只需 2 批。收益有限（探测本身不是网络密集），**建议与 A/B 一起做，不要单独做**。

---

## 三、瓶颈 2：四个 module state 阶段 —— 2.3 秒

### 现象

```
03:50:56.468  module state phase started   phase=system
03:50:57.109  module state phase completed phase=system          (0.64s)
03:50:57.109  module state phase started   phase=connection_test
03:50:57.691  module state phase completed phase=connection_test  (0.58s)
03:50:57.693  module state phase started   phase=mcp
03:50:58.254  module state phase completed phase=mcp              (0.56s)
03:50:58.257  module state phase started   phase=office
03:50:58.803  module state phase completed phase=office           (0.55s)
03:50:58.803  module state phase started   phase=shell
03:50:59.405  module state phase completed phase=shell            (0.60s)
```

`system` / `connection_test` / `mcp` / `office` / `shell` 五个阶段各耗约 0.55-0.64 秒，**耗时高度一致**，而相邻的其他阶段（`conversation` / `remote_agent` / `agent` / `file` / `project` / `team` / `notebook`）都是 0.00-0.01 秒。

### 根因

这几个阶段的构建函数本身**不含任何网络调用**——已逐个核对：

- `build_connection_test_state()`（`state.rs:537`）只构造 `reqwest::Client::new()`
- `build_office_state()`（`state.rs:1069`）只构造几个 service
- `build_shell_state()`（`state.rs:1090`）同样只是构造
- `build_mcp_state()`（`state.rs:664`）构造 client + service

`build_module_state_phase()`（`state.rs:174`）是纯计时包装：`let value = build();`。

**耗时一致且都是 0.5 秒级，说明不是这些闭包自己在干活，而是它们在等 tokio 运行时把线程让回来。**

结合上一节：`AgentRegistry::hydrate()` 里 43 个探测的 `npx --version` 子进程虽然已经返回，但**它们派生的 npx 子进程 / npm 下载任务仍在后台跑**（npx 下载不会因为父进程退出而立即停止）。这些子进程 + npm 网络 IO 在启动窗口内抢占 CPU 与网络，使同步闭包被饿死。

### 建议

**D. 先做第二节的 A/B，再复测这一段**

这一段很可能是 npx 探测的**次生影响**而非独立瓶颈。npx 不再在启动路径跑之后，这 2.3 秒大概率自行消失。

**E. 若仍存在：给 module state 构建挪出 tokio worker**

这几个闭包是同步的，但在 async 上下文里执行，同步阻塞会占住 worker 线程。可用 `tokio::task::spawn_blocking` 包裹，或确认没有其他长任务在同一 runtime 上竞争。

**F. 阶段可并行**

`state.rs:300-340` 里 20+ 个阶段是逐个 `build_module_state_phase(&boot, ...)` 顺序调用。它们彼此独立（各自构造自己的 service），**改成 `join_all` 并行构建**可让总耗时接近最慢的一个而非累加。

需要注意 `build_module_state_phase` 里的 `boot.elapsed()` 计时语义会变（各阶段起点不再是严格递增），日志可读性会下降——若采纳，建议保留一个总的 build 计时，阶段计时改为记录各自自身耗时。

---

## 四、优先级与预期收益

| 优先级 | 改动                                          | 位置                                                  | 预期收益                 | 风险                                               |
| ------ | --------------------------------------------- | ----------------------------------------------------- | ------------------------ | -------------------------------------------------- |
| **P0** | 12 个 npx 后端全部 `skip_version_probe: true` | `aionui-runtime/resources/acp-registry-npx-lock.json` | **-3.0s**                | 低（仅影响启动期探测时机，用户实际使用时仍会探测） |
| **P0** | hydrate 不阻塞就绪路径                        | `aionui-app/src/services.rs:263`                      | 与上一条互补             | 中（需保证 agent 列表在探测完成前可用）            |
| P1     | module state 阶段并行化                       | `aionui-app/src/router/state.rs:300`                  | -0.5~1.5s（视 D 项结果） | 低-中                                              |
| P2     | 探测并发度 8 → 32                             | `aionui-ai-agent/src/registry.rs:41`                  | -0.2s（若保留探测）      | 低                                                 |

**做完 P0 两项，预期后端就绪时间从 7.2s 降到 3.5s 左右**（剩余为本地 IO + 少量构造），BadouWork 整体启动从 ~13s 降到 ~9s。

---

## 五、验证方式

改完后跑一次冷启动，从 aioncore 日志核对：

```bash
grep -E "startup: (PATH ready|database initialized|router ready|server ready)" \
  ~/Library/Logs/BadouWork-Dev*/<date>/*.aioncore.log
```

关注两个数：

- `AgentRegistry hydrated` 与 `node runtime probe decided` 之间的间隔（应从 3.27s 降到 0.3s 以内）
- `router ready for bound socket` 的 `elapsed_ms`（应从 3128 降到 1200 以内）

同时确认**首次启动、无 npx 缓存**的场景——那才是当前实现最坏的情况，也应一并复测。
