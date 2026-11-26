# Antigravity Desktop（Claude Code Desktop 复刻版）架构与交互设计方案 v3

> **v3 修订基线**：基于新版 `cc-desktop-reference`（Claude Desktop 5.11492.5 内置 319 条 release notes、官方文档、ACP stable v1 规范、CCD 实测及 `agy 1.5.9` 实测）与审核意见重写。核心升级是补齐 **“宿主注入 MCP 工具 + `systemPrompt.append`”** 架构层，消除空壳设计，并逐项明确所有界面模块的数据来源与诚实边界。

---

## 0. 合规基准、二进制解析与核心架构（双通道模型）

### 0.1 合规与进程隔离
* **合规原则**：通过标准 `stdin/stdout` JSON-RPC 2.0 驱动本机官方 `agy.exe acp`。不读取 `~/.gemini/oauth_creds.json` / `google_accounts.json`，不做反代，不修改官方二进制。
* **二进制路径锁定**：优先使用 `C:\Users\demo\.gemini\bin\agy.exe`（`1.5.9`），启动前校验 `--version >= 1.5.9` 及 `acp` 子命令可用（避免 `PATH` 命中缺少 `acp` 的旧版 `1.4.2`）。
* **多会话隔离**：使用 `agy 1.5.9` 原生支持的 `agy acp --process-per-session` 参数运行服务（不依赖需 `nc` 的 `--ide-mcp-port`）。

### 0.2 双通道架构（关键补全）
Claude Code Desktop 的交互体验并非仅靠底层对话协议，而是 **“Agent 协议通道 + 宿主注入 MCP 工具与系统提示词约定”** 的双通道协同：

```mermaid
flowchart TB
    UI["Electron + React + TS 自由面板网格\n(Panel Grid / Session Rail / Composer / Pop-out Windows)"]
    Host["Node.js 桌面宿主核心\n(ACP Client / Git & Worktree / SQLite Queue / PTY / gh CLI)"]
    MCP["宿主内置 MCP Server (按会话注入)\nupdate_plan / wrap_up / ask_choices / start_session / preview_* / show_pane / pr_*"]
    ACP["官方 agy.exe (1.5.9) acp --process-per-session\n通过 session/new.mcpServers + _meta.antigravity.systemPrompt.append 挂载"]

    UI <-->|"Electron IPC"| Host
    Host <-->|"JSON-RPC 2.0 (stdin/stdout)"| ACP
    Host <-->|"Local MCP Transport"| MCP
    ACP <-->|"Tool Calls"| MCP
```

* **通道 1（ACP 标准协议）**：负责会话生命周期（`initialize`、`session/new`、`session/list`、`session/load`、`session/resume`、`session/close`）、流式输出（`session/update`）、取消（`session/cancel`）、模式与配置切换（`session/set_mode`、`session/set_config_option` 设置 `model`/`thought_level`/`mode`）、权限与客户端能力回调（`session/request_permission`、`fs/*`、`terminal/*`）。
* **通道 2（宿主注入 MCP + `_meta.antigravity.systemPrompt.append`）**：通过 `session/new.mcpServers` 将宿主内置 MCP Server 注入给 `agy`，并利用 `initialize` 已实测声明的 `_meta.antigravity.systemPrompt.append` 注入桌面协同提示词，驱动那些 ACP 协议本身没有的桌面交互组件（见 §2.1）。

---

## 1. 界面排布与功能对齐（标注：[对齐 CCD] / [新增] / [降级适配]）

### 1.1 窗口结构：自由面板网格 + 多窗口 [对齐 CCD]
* **面板类型**：`chat`、`diff`、`browser`、`terminal`、`file`、`plan`、`tasks`、`side_chat`。
* **自由排布**：
  * 面板标签/顶部把手支持拖拽重排与边缘调整大小，`Ctrl+\` 关闭当前聚焦面板 [对齐 CCD]。
  * 辅助面板支持 **Pop out** 弹出独立窗口及停靠回主网格 [对齐 CCD]。
  * `terminal`、`browser`、`side_chat` 支持最小化为角落小型实时浮窗（可拖动缩放）或在右侧栏开启时收进 Session Rail [对齐 CCD]。
  * `Alt+点击` 侧栏会话进入分屏（Split View），`Ctrl+点击` 在新窗口打开 [对齐 CCD]。
  * **持久化范围**：重启恢复已打开的会话窗口 [对齐 CCD]；**面板网格几何布局与 Split 状态持久化** [新增]。

### 1.2 左侧栏（Sessions & Projects）[对齐 CCD]
* `+ New`（`Ctrl+N`）、`Ctrl+Tab`/`Ctrl+Shift+Tab` 切换、点击标题栏重命名。
* 支持按 **Folder** 或 **Environment** 分组、自定义 **Sections**、**Pin** 置顶、项目拖拽排序与 A→Z 排序、`View all → Archived`（含 `Load more`）。
* **嵌套会话**：由宿主注入工具 `host_session__start_session` 创建的关联子会话，在父会话下缩进挂载展示并向父会话汇报结果。

### 1.3 右侧栏（Session Rail，7 张标准卡片）[对齐 CCD]
标题栏提供 `Show / Hide session rail` 开关，右键卡片标题可独立切换显隐：

| 卡片 | 数据来源与控制机制 | 边界说明 |
| :--- | :--- | :--- |
| **1. Environment** | 展示当前项目目录、Saved Environment 预设、Git 分支/Worktree 状态、文件夹与分支设置入口 | Remote Control（非必须）暂不纳入一期 |
| **2. Context** | 标题百分比与已用总量直接来自 ACP `usage_update`（`used` / `size=1048576`）；底部提供 `/compact` 按钮 | **不再伪造 6 项细分数字**（见 §3.2） |
| **3. Connectors** | 展示**宿主管理并注入给 `session/new.mcpServers` 的 MCP 服务器**连接状态与重连；只读展示本地配置文件扫描到的服务列表 | ACP 无重载 `agy` 内部 MCP 的 RPC（见 §3.3） |
| **4. Outputs** | 监听 `tool_call` 中的新建/修改产物文件及宿主工具生成的截图，提供缩略图、Pin 固定与打开 | — |
| **5. Changes** | 展示 `+N -M` 行数统计、变更文件列表、以及通过 `gh` CLI 拉取的当前分支 **PR 列表与 CI 状态**（`⋮` 菜单：`Auto-fix`、`Merge when ready`（squash）、`Auto-archive`） | Diff 基准见 §2.4 明确选型 |
| **6. Servers** | 展示通过 `.agy/launch.json`（兼容 `.claude/launch.json`）启动的 Dev Server 状态、端口、停止与打开 Browser 预览入口 | 由宿主进程管理并暴露给 `host_browser__preview_*` |
| **7. Background tasks** | 展示：① 由 `host_session__start_session` 启动的子代理会话；② `Servers` 中的运行中 Dev Server；③ **若 Phase 1 验证 `agy` 走客户端 `terminal/*` 回调**，则实时 tail 宿主托管的后台命令输出 | 若 `agy` 自管终端不走 `terminal/*`，则③仅覆盖由宿主终端工具发起的后台命令 |

---

## 2. 宿主注入工具与每项功能的数据来源闭环

### 2.1 宿主注入 MCP 工具清单（驱动“另一半桌面体验”）
通过 `session/new.mcpServers` 下发给 `agy`，并由 `systemPrompt.append` 约定触发时机：

| UI 模块 / 机制 | 宿主注入工具（对标 CCD） | 数据流闭环 |
| :--- | :--- | :--- |
| **对话末尾计划框** [对齐 CCD] | `host_turn__update_plan` | 模型在任务开始/推进时调用，写入当前会话 Plan 状态；若 `agy` 同时推送原生 ACP `plan`/`plan_update`，宿主合并显示（优先展示结构更完整的一方） |
| **回合结束 Recap & 下一步按钮** [对齐 CCD] | `host_turn__wrap_up` | 提示词约定模型在结束复杂回合前调用，传入简短 `recap` 与 1~3 个建议操作按钮（点击可直接回填或触发下一轮指令） |
| **内联选择题卡片** [对齐 CCD] | `host_turn__ask_choices` | **不依赖未声明的 `elicitation/create`**。模型调用该阻塞式 MCP 工具传入问题数组 → 前端渲染多选卡片 → 用户逐题选完点击提交后，工具返回用户选择给模型 |
| **嵌套会话 & 建议任务卡片** [对齐 CCD] | `host_session__start_session`、`hand_off_to_session`、`dismiss_task` | 模型发起异步子任务 → 宿主以 `--process-per-session` 新开隔离 `agy` 会话挂在侧栏父会话下，完成后回传摘要并刷新父会话卡片 |
| **内置浏览器预览 & `autoVerify`** [对齐 CCD] | `host_browser__preview_start`、`navigate`、`read_page`、`console_errors`、`screenshot` | 模型可按 `.agy/launch.json` 拉起 Dev Server、在 Browser 面板打开并抓取控制台报错与截图进行自检（`autoVerify` 默认可配） |
| **面板控制** [对齐 CCD] | `host_view__show_pane`、`get_layout` | 模型完成审查或启动预览后主动唤起 `diff` / `browser` / `file` / `terminal` 面板 |
| **终端桥接** [对齐 CCD] | `host_terminal__read_terminal`、`run_in_terminal` | 读取/写入用户在 `xterm.js` 集成终端标签中的输出与当前环境 |
| **PR / CI 辅助** [对齐 CCD] | `host_pr__status`、`create_pr`、`get_checks` | 封装 `gh` CLI，供模型在 `Auto-fix` 时读取失败日志与 review 评论 |

### 2.2 对话区、Composer 与消息队列
* **三种对话视图（`Ctrl+O` 循环切换）**：`Normal`（工具折叠为摘要行，正文完整）、`Thinking`（展开 `agent_thought_chunk`）、`Verbose`（全展开工具参数、路径与输出）[对齐 CCD]。
* **代码块三击全选、数学公式、路径右键菜单**（`Attach as context`、`Open in VS Code/Cursor`、`Show in Explorer`、`Copy path`）[对齐 CCD]。
* **敏感 Token 默认脱敏（点击眼睛显明文）**[新增]。
* **权限审批卡片**：在对话流内渲染 `session/request_permission`（`allow_once` / `allow_always` / `reject_once` / `reject_always`；`default` 模式下若包内附带 `diff` 或路径则直接渲染 Diff 预览；Browser 外部站点访问弹窗提供 `Allow once / Always allow / Deny`）[对齐 CCD]。
* **Composer 底部控件行**：从左到右依次为 **环境/文件夹（底部含 Branch & Worktree 开关，默认关闭）→ 权限模式（`Ctrl+Shift+M`：`default` / `accept-edits` / `auto` / `plan`，及待确认的 host 自动放行策略）→ 模型与 `thought_level`（`Ctrl+Shift+I` / `Ctrl+Shift+E`）→ 套餐标签（显示 tier 名称）**。
* **本地持久化消息队列**：支持 **Edit in composer / Send now / Remove** 与**拖拽重排**，落盘 SQLite 支持崩溃恢复 [对齐 CCD]。运行中发送新消息默认进本地队列（若 Phase 1 实测确认 `agy` 支持某种运行中读取，再接入对应行为；否则明确区分为“队列等待”与 `Esc`/`session/cancel` 立即中断重发）。
* **代码审查（`/code-review` 替代闭环）** [降级适配]：由于 `agy` 命令列表不含 `/code-review`，由宿主内建本地斜杠命令 `/code-review` + 宿主注入工具 `host_review__publish_findings`，将审查指令发给 `agy` 并解析其结构化审查结果，渲染出带 `Walk through in changes` / `Apply fixes` / `Fix this one` 的审查卡片。

### 2.3 Git Worktree 规范与分支命名数据来源
* **默认关闭**：新建会话默认在项目目录本身工作；仅在文件夹菜单开启 Worktree 时创建 [对齐 CCD]。
* **Git 排除处理（修复遗漏）** [新增细节]：Worktree 放在 `<repo>/.agy/worktrees/<slug>`，创建前自动将 `.agy/` 写入主仓库的 `.git/info/exclude`（仅本机生效，不污染 `.gitignore` 也不产生未跟踪噪声）。
* **拉出基准与文件复制**：从仓库**默认分支**拉出，跳过 `post-checkout` 钩子，读取 `.worktreeinclude` 复制被忽略文件（如 `.env`）[对齐 CCD]。
* **分支名生成来源（明确说明）**：分支前缀 `agy/`，描述性名称默认由**宿主本地规则**从首条用户消息生成（提取英文词/拼音 slug + 短时间戳兜底，零额外模型消耗）；设置中提供可选项“用 `gemini-3.8-flash-low` 异步生成语义分支名”。
* **配置读取边界（修正错误表述）**：**删去“Worktree 从主项目目录读规则/Hooks”**——宿主无法干预 `agy` 内部加载 `GEMINI.md` 的路径。宿主能保证一致的是：**`session/new.mcpServers` 由宿主从打开的主项目目录读取并统一下发**；若 `.agents/` 规则文件在主工作区未提交，可在设置中支持通过 `.worktreeinclude` 复制进 Worktree。
* **清理规则**：归档前保留；有未提交改动时弹窗确认（`Archive anyway` / 取消）；归档或最后打开后 30 天 GC；永不删非本应用创建的 Worktree；Windows 下清理必须先解挂或安全跳过 NTFS junction（如 `node_modules`）[对齐 CCD]。

### 2.4 Diff 基准、Files 面板与集成终端
* **Diff 基准（明确选定）**：Diff 面板默认展示 **当前工作区相对 `HEAD` 的全部改动（含暂存与未暂存 + 未跟踪文件）**，顶部提供一键切换基准为 **`origin/<default-branch>`（PR 视角）**，避免基准歧义。
* **Diff 交互**：逐文件查看、行号旁 `+` 写行级评论并 `Ctrl+Enter` 随下条消息批量发出、`Create PR` 按钮（调用 `gh pr create`）[对齐 CCD]。
* **Files 面板**：左侧文件树 + 右侧多标签编辑器（Auto-save 可关、行评论随下条消息发、Markdown/CSV/图片自动刷新、敏感配置文件设只读）[对齐 CCD]。
* **集成终端（`` Ctrl+` ``）**：`node-pty` + `xterm.js` 多标签共享会话目录，支持右键 `Copy / Paste / Attach selection as context`、运行中关闭确认 [对齐 CCD]；崩溃/强杀保留输出并提供 `Restart` [新增]。
* **Browser Preview（`Ctrl+Shift+B` / `Ctrl+Shift+S`）**：地址栏、前进后退刷新、`.agy/launch.json`（兼容 `.claude/launch.json`）、元素选取与页面截图批注 [对齐 CCD]。
* **三类系统通知 + Keep-awake**：需要权限 / Agent 提问 / 任务完成分别设置 `banner` / `badge` / `off`（任务完成无 badge）、声音、任务栏闪烁及工作防休眠 [对齐 CCD]。

---

## 3. 诚实边界与数据缺失项设计（绝不虚构数据）

1. **Side Chat（`Ctrl+;` / `/btw`）上下文来源** [降级适配]：
   * 因 `agy` 不支持 `fork`，宿主在内存/SQLite 中保存当前主会话截止本回合的对话全文与关键文件引用摘要。用户按 `Ctrl+;` 时，宿主开启一个只读轻量 `agy` 会话（`mode: plan`），把主线程转录作为初始上下文注入，回答只显示在 Side Chat 面板/角窗中，**不写回主线程**。
2. **Context 卡片与自动压缩阈值** [降级适配]：
   * ACP `usage_update` 仅提供总量 `{used, size: 1048576}`，不提供 `System tools` / `System prompt` 等 6 类精确桶。
   * **UI 诚实展示**：顶部进度条与百分比 **100% 使用 ACP 实测值**；展开后仅拆出**宿主确切可见项**（如对话消息文本估算、本回合附加文件、宿主注入的 MCP 工具定义大小），其余归为单独一行 **“Agent 内部上下文（系统提示词 / 内置工具 / 记忆等不可拆分部分）”**（用 `used - 宿主可见项` 呈现），**不虚构 6 项精确数，也不虚构未暴露的自动压缩阈值百分比**，仅保留手动 `/compact` 触发入口。
3. **套餐用量环** [降级适配]：
   * `agy` 仅在 `_meta.antigravity.tier` 返回档位名（如 `Antigravity Starter Quota`），不返回剩余额度百分比。底部状态栏直接显示真实 **Tier 徽章**，**不画假的套餐用量百分比圆环**。
4. **Connectors 重连范围** [降级适配]：
   * 宿主仅可对**宿主自身注入到 `session/new.mcpServers` 的 MCP 连接器**提供连接状态、开关与重连；`agy` 内部加载的全局 MCP（Phase 1 需核实 `1.5.9` 到底读 `~/.gemini/config/mcp_config.json` 还是 `~/.gemini/antigravity/mcp_config.json`）在面板中标为“由 `agy` 托管（只读配置视图）”。
5. **Fork Session（`branch`）** [降级适配]：
   * `agy` 无 `fork` 能力。一期提供显式命名的 **“基于摘要开新会话（Branch with Summary）”**：**若父会话运行在 Worktree 中，新会话必须从父会话当前分支再拉出一个新 Worktree（严禁两个会话共写同一 Worktree）**，并将主线程摘要注入新建会话。
6. **Rewind（消息 + 文件同步回退）** [待定 / 独立边界]：
   * **已纠偏事实**：Claude Code Desktop 的文件回退快照由 agent 进程自身保存在 `~/.claude/file-history/<session-id>/<hash>@vN`（不是桌面层的 `git-shadow`）。`agy acp` 目前**不提供** Rewind 能力。
   * **可选宿主替代方案**：若确需在桌面端复刻，必须由宿主在每次 `session/prompt` 发出前对工作区做轻量本地文件快照，并在回退时恢复文件 + 重建截取历史的延续会话（无法真正原地截断 `agy` 内部服务端 transcript）。是否做进一期见 §5。
7. **Bypass Permissions**：`agy` 仅支持 `default` / `accept-edits` / `auto` / `plan`。是否额外提供“宿主拦截 `session/request_permission` 自动回复 `allow_once`”或 `--dangerously-skip-permissions` 开关，作为高危显式确认项处理。

---

## 4. Phase 1 扩展实测清单（动工前必跑的 11 项协议验证）

在写任何正式桌面代码前，用独立脚本在隔离临时目录运行**多回合测试矩阵**（预计 3~4 次轻量 prompt 调用），一次性测清全部真实协议行为：

| # | 测试场景 | 要验证的真实问题 |
|---|---|---|
| 1 | 回合 A（读/改小文件 + 跑命令） | `tool_call` / `tool_call_update` 的实际 `kind`、`locations`、`content.diff` 与输出结构 |
| 2 | 回合 A 全程监听 | `usage_update` 是在工具调用中间实时递增，还是仅在回合结束推一次 |
| 3 | 回合 A（`default` 模式写文件/跑命令） | `session/request_permission` 返回的实际 `options` 及是否携带 `diff` |
| 4 | 回合 A（多步任务） | `agy` 是否原生推送 `plan` / `plan_update` 通知 |
| 5 | 回合 A（声明 `fs` 与 `terminal` 能力） | `agy` 是否真的通过客户端回调执行读写文件与终端命令（决定宿主能否直接监控后台 shell 与写拦截） |
| 6 | 回合 B（注入 `mcpServers` + `systemPrompt.append`） | 宿主注入的 MCP 工具与追加系统提示词是否真正被 `agy` 加载并成功调用 |
| 7 | 回合 C（中途发 `session/cancel`） | `PromptResponse.stopReason` 返回值及取消后同一会话能否继续正常接收下一条 prompt |
| 8 | 回合 D（运行中再发第二条 `session/prompt`） | 实测 `agy acp` 是内部排队、报错拒绝还是直接并发/打断 |
| 9 | 会话列表实测（`session/list`） | `agy acp` 的 `session/list` 能否列出用户在 `agy` 原生 CLI TUI 中创建的会话 |
| 10 | 多会话并发实测（`--process-per-session`） | 同时挂起 2 个活跃 worker 进程并发运行时的稳定性与资源占用 |
| 11 | MCP 配置文件实测 | 向 `~/.gemini/config/mcp_config.json` 与 `~/.gemini/antigravity/mcp_config.json` 分别探测（或用 `1.5.9` `mcp list`），确认 `agy 1.5.9` 真实读取哪一个 |

---

## 5. 需要你确认后即可启动 Phase 1 实测的 3 个拍板项

1. **Rewind 定位**：是否先不在一期强行用宿主模拟 Rewind（因 `agy` 无原生 `file-history` 且无法真截断远程 transcript），把精力集中到双通道 MCP 注入 + 自由面板网格 + 7 卡片 + Worktree + 行评论 Diff + 终端 + 队列？
2. **工程位置与技术栈**：确认在 [e:\demo-workspace](file:///e:/demo-workspace) 建立 **Electron + React + TypeScript** 工程吗？
3. **Phase 1 多回合实测授权**：是否允许我现在运行 §4 的 **11 项多回合协议实测脚本**（会消耗约 3~4 次极简测试对话额度，仅操作独立临时目录，测试完用 `session/close` 清理），拿到全部实测结果后再定最终接口契约并开始写主工程代码？
