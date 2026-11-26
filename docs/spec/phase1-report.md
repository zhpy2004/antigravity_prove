# Phase 1：`agy acp`（1.5.9）全量实测报告与架构拍板依据

> **测试声明**：全部 16 项实测均在独立临时目录完成，**未修改** `~/.gemini/config/mcp_config.json`、`~/.gemini/antigravity/mcp_config.json` 或任何真实工作区文件；测试创建的临时会话均已调用 `session/close` 关闭。原始抓包记录见 `scratch/phase1-probe/`。

---

## 1. 16 项协议实测结果总表

| # | 测试项 | 实测结论（Observed） | 对架构设计的直接决定 |
|---|---|---|---|
| **1** | `tool_call` / `tool_call_update` 字段 | `kind` 实测为 `read`/`edit`/`execute`/`other`；`locations` 存在但 Windows/POSIX 路径格式混用；`write_file` 在 `completed` 带 `content:[{type:"diff", path, newText}]`；`run_command` 带 `rawOutput:{output, exit_code}` | 宿主必须统一标准化路径；`Normal`/`Verbose` 两级渲染完全可由结构化字段驱动 |
| **2** | `usage_update` 频率与 `PromptResponse.usage` | `usage_update` 在回合初(`0`)、工具执行后(`10005`)、结束(`10676`)**多次实时推送**；且 `PromptResponse` 额外返回 `usage`（含 `inputTokens`/`outputTokens`/`cachedReadTokens`/`thoughtTokens`/`totalTokens`） | Context 卡片总量与百分比可做到工具级实时刷新 |
| **3** | `session/request_permission` 结构 | `default` 模式下 `write_file` **确实自带 `diff` 预览**；但 `options` **仅返回 `allow_once` 与 `reject_once`**，无 `allow_always` | “本会话同类放行”必须由宿主层维护白名单策略 |
| **4** | 原生 `plan` / `plan_update` 推送 | 4 步任务全程 **`planUpdates: []`**（未主动推送） | 计划框**不依赖 ACP 原生 `plan`**，统一以宿主注入 `host_turn__update_plan` 为**唯一真相来源** |
| **5** | `fs/*` 与 `terminal/*` 客户端回调 | 即使客户端声明支持，**`fsAndTerminalCallbacks: []`**，`agy` 全走内部 `read_file`/`write_file`/`run_command` | 宿主无法靠 `fs/*`/`terminal/*` 拦截写文件或读取 `agy` 自建命令的 PTY；后台终端监控靠 `tool_call_update` + 宿主 `host_terminal__*` |
| **6** | `session/cancel` 与恢复 | 发出 `session/cancel` 后立即返回 `stopReason: "cancelled"`；紧接着下一条 prompt 正常响应 `RECOVERED` | `Esc` 立即中断 + 中断后继续对话完全可靠 |
| **7** | 运行中发第二条 `session/prompt` | `agy` **既不报错也不中断**，而是在后端**静默串行排队**（等第一条 1..30 完整结束后才回复 `SECOND_ACK`） | 证实 `agy` 无“动作间 Steer”；宿主必须自建可编辑/重排/持久化的待发队列，并在 UI 明确区分“队列等待”与“立即 `cancel` 打断” |
| **8** | `session/list` 数据源范围 | 共返回 38 条：命中 `antigravity-cli/conversations/*.db` **30/32 条**、命中 `antigravity/conversations/*.db` **8/15 条** | 侧栏可统一列出 CLI 与部分桌面会话 |
| **9** | `--process-per-session` 并发 | 双会话 `sA`、`sB` 并发发 prompt 均独立正常 `end_turn`（`CONC_A`/`CONC_B`），无串话 | 正式架构采用 `agy acp --process-per-session` |
| **10** | 全局 `mcp_config.json` 路径 | 隔离 `USERPROFILE` 下执行 `agy 1.5.9 mcp add`，唯一创建并读取 **`~/.gemini/config/mcp_config.json`** | Connectors 面板只读扫描主路径锁定 `~/.gemini/config/mcp_config.json` |
| **11** | 注入 stdio MCP 链路 + 鉴权回连 | `agy` 成功拉起 `probe-mcp.mjs`（暴露为 `mcp_probe_mcp_ping`），子进程持随机 Token 回连本地 `127.0.0.1` HTTP 端口返回 `http_200:host_ack` | 确立 **stdio MCP 子进程 + 随机 Session Token 本地回连 IPC/HTTP** 架构 |
| **12** | 注入工具在 `default`/`auto` 下是否弹窗 | **会触发 `session/request_permission`**（`default` 与 `auto` 模式下均触发） | **必须按工具风险分级路由权限**（见 §2.2） |
| **13** | 阻塞式工具 > 2 分钟超时 | `slow_block(waitMs=125000)` 实测等待 **125 秒**后正常返回，全程 `140,729 ms` 正常 `end_turn`，未被超时掐断 | 阻塞式选择题工具 `host_turn__ask_choices` 可安全等待用户思考作答 |
| **14** | `_meta.antigravity.systemPrompt.append` 格式 | 实测模型精准打印 **`PROBE_MARKER_NESTED`** | 锁定传参结构：`session/new` 的 `params._meta.antigravity.systemPrompt.append = "..."` |
| **15** | `session/load` 历史回放 | 新启动的 `agy acp` 调用 `session/load` 后，通过 `session/update` 完整回放历史 `user_message_chunk`、`tool_call`（含 `diff` 与 `rawOutput`）和 `agent_message_chunk` | 历史会话加载、Side Chat 取主线程转录均无需直读内部 `.db` |
| **16** | `agy` 本地文件快照核查 | `antigravity-cli` 无 `code_tracker`/快照目录；`antigravity/code_tracker/history` 为 0 项；ACP 无 `rewind` 方法 | 实证：**当前 `agy` 侧无可用的 Rewind 文件回退接口** |

---

## 2. 针对审核意见第 二 节架构细节的落地定案

1. **注入 MCP 通道与回连鉴权（修正架构图）**：
   * 因 `agy` 未声明 `mcpCapabilities`，所有宿主工具统一封装为 **stdio MCP 子进程**随 `session/new.mcpServers` 启动。
   * 宿主启动本地 loopback HTTP/Named Pipe 服务，生成**每次启动随机的 256-bit Bearer Token** 并通过环境变量（`AGY_HOST_BRIDGE_URL`、`AGY_HOST_BRIDGE_TOKEN`、`AGY_HOST_SESSION_ID`）注入给对应的 MCP 子进程，拒绝一切无 Token 或跨会话未授权请求。
2. **注入工具的双向权限闭环（解决刷屏与绕过风险）**：
   * **A 类（纯 UI / 只读信息收集工具）**：`host_turn__update_plan`、`host_turn__wrap_up`、`host_turn__ask_choices`、`host_view__show_pane`、`host_view__get_layout`、`host_terminal__read_terminal`。当 `agy` 对这些工具发出 `session/request_permission` 时，由宿主**自动回复 `allow_once`**（不弹窗刷屏）。
   * **B 类（有副作用的宿主执行工具）**：`host_terminal__run_in_terminal`、`host_browser__preview_start`（执行 `launch.json` 命令）、`host_pr__create_pr`、`host_session__start_session`。**保留 `session/request_permission` 弹窗**由用户按当前权限模式审批；同时宿主执行器**二次校验当前会话的 `mode`**：若为 `plan` 模式，服务端直接拒绝执行副作用动作并提示切出 Plan 模式。
3. **其余 6 项触发机制与一致性定案**：
   * **Auto-fix 触发机制**：宿主定期轮询（如 60 秒）或手动点刷新检查 `gh pr checks`；检测到 CI 失败时，若当前会话空闲则直接派发修复指令，若会话正忙则自动写入**本地持久化队列**等待回合结束后执行。
   * **嵌套会话（`host_session__start_session`）**：子会话挂在父会话下独立运行（支持指定只读共享或新建分支 Worktree）；**严禁两个会话共写同一 Worktree**；子会话结束时，结果在父会话侧栏标记更新，并作为新一条消息（或队列项）回传父会话汇报。
   * **Plan 框单一真相来源**：废弃“双来源合并”，**唯一来源锁定为 `host_turn__update_plan`**。
   * **Side Chat（`Ctrl+;`）只读与侧栏隔离**：因 `mode: plan` 不绝对禁止工具调用，Side Chat 会话创建时在 `_meta.antigravity.systemPrompt.append` 注入强只读约束 + 宿主在 `session/request_permission` 层**硬拦截一切 `edit` / `execute` / 写工具（自动 `reject_once`）**；侧栏默认过滤隐藏 Side Chat 会话 ID（标记为 `isSideChat: true`），避免污染主会话列表；同时在按钮旁提示“Side Chat 会消耗一次独立会话调用”。
   * **Diff `HEAD` 基准的 UI 交代**：在 Changes 卡片顶部明确显示基准标签（`Working tree vs HEAD` / 可一键切换 `vs origin/<default>`），并在标注提示中写明“仅统计未提交改动；提交后计数器归零，历史提交见分支记录”。
   * **Context 卡片估算标注**：除总量与百分比为 ACP 实时上报外，宿主已知项与“Agent 内部占用（`used - 宿主可见项`）”均统一标注 **`（估算）`**。
   * **未提交的 `.agents/` 文件**：在 Worktree 设置项中说明“`.worktreeinclude` 仅复制被 `.gitignore` 忽略的文件；未提交且未忽略的 `.agents/` 变更需先提交或另行勾选复制”。
