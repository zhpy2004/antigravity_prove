# 进度记录：Antigravity Desktop

> 最后更新：2026-11-26（Claude Code）。状态：M1 计划已就绪，待选执行方式后开工；尚无代码、尚未 git init。
> 每完成一个任务或会话结束前，更新本文件的 “Done so far / Current state / Next steps” 三节。

## Goal
做一个 Electron + React + TypeScript 桌面应用 **Antigravity Desktop**，复刻 Claude Code Desktop 的交互体验（边做边看、计划框、recap、审批卡片、队列、会话侧栏、Session Rail 等）。它通过 stdin/stdout JSON-RPC 合规地驱动本机官方 `agy acp`（Antigravity CLI 1.5.9），**不读 OAuth 凭据、不反代、不改官方二进制**。用户原话：反重力客户端"用着太头疼"，要"完全复刻 claude code desktop 的机制与排布"，并且必须走订阅账号。

## Done so far
1. **设计阶段（在 Antigravity 会话 `6c4a81a4-f0c4-45f9-aba8-8b2cc149483f` 里完成）**：设计书迭代到 v3，经过两轮外部审核（审核用的资料由用户借助 Claude 整理），结论是"没有方向性错误，可以进入 Phase 1"。
2. **Phase 1 协议实测（同一个 Antigravity 会话）**：对 `agy acp` 1.5.9 做了 16 项真实测试，全部完成，没有改动 `~/.gemini` 的真实配置。结论见 `docs/spec/phase1-report.md`，其中最关键的几条：
   - 追加系统提示词的位置：`session/new` 的 `params._meta.antigravity.systemPrompt.append`。
   - 宿主可以注入 stdio MCP，并用 Token 回连本机 HTTP；阻塞 125 秒的工具调用不会被超时掐断。
   - 注入的工具在 `default` / `auto` 两种模式下都会触发 `session/request_permission`，所以宿主需要做 A/B 两类权限路由。
   - 权限选项只有 `allow_once` / `reject_once`。
   - agy 不会推送原生 `plan`，计划框只能以 `update_plan` 为准。
   - agy 不使用 `fs/*`、`terminal/*` 这两类客户端回调。
   - 运行中再发一条 prompt，agy 会在后台静默串行排队，不能中途纠偏。
   - `session/cancel` 后会话能恢复；`session/load` 会回放历史；`--process-per-session` 下多会话并发稳定。
   - agy 没有 Rewind 接口，也没有本地文件快照。
3. **本次 Claude Code 会话（2026-11-26）**：
   - 找回上述 Antigravity 会话的上下文。
   - 用户拍板两项：**Rewind 一期不做**；**Phase 2 开始，先出计划**。
   - 把设计书和 Phase 1 报告复制进 `docs/spec/`。
   - 按 superpowers:writing-plans 写好 **M1 实施计划**（12 个任务，TDD，每个任务含接口、测试断言和提交步骤），并做完自审修正。
4. **关键取舍**（已写进计划）：
   - M1 只做"会话核心闭环"，界面用固定三栏，自由面板网格放到 M3。
   - 队列持久化用原子写 JSON 文件，不用 SQLite，避免在 Windows 上给 Electron 重编译原生模块。
   - 注入的 MCP 服务器名为 `agyhost`。agy 侧看到的工具名是 `mcp_agyhost_update_plan`、`mcp_agyhost_wrap_up`、`mcp_agyhost_ask_choices`，这三个由宿主自动放行。
   - "本会话放行"由宿主维护白名单；对命令类工具，按"工具名 + 命令首词"区分。

## Current state
- **还没写任何代码**，`E:\demo-workspace` 也**还不是 git 仓库**（Task 1 第一步才 `git init`）。
- 目录里现在只有：
  - `docs/spec/design-spec-v3.md`
  - `docs/spec/phase1-report.md`
  - `docs/superpowers/plans/2026-11-26-antigravity-desktop-m1.md`
  - `CLAUDE.md`（项目级指令，指向本文件）
- `docs/PROGRESS.md`（本文件）
- **待用户决定**：M1 用哪种执行方式。上一轮推荐 **Subagent-driven**（12 个任务靠接口互相依赖，每个任务独立审查），备选是 **Native**（当前会话自己实现，最后统一审查一次）。

## Next steps
1. 先问用户选 Subagent-driven 还是 Native。选前者就调用 `superpowers:subagent-driven-development`，选后者调用 `superpowers:executing-plans`。
2. 从 M1 计划的 **Task 1** 开始：`git init`，在原地生成 electron-vite `react-ts` 模板（模板拒绝非空目录时先生成到子目录再移出来），装 Vitest 和 RTL，用 TDD 写 `src/shared/paths.ts`。
3. 按 Task 2 到 Task 11 的顺序实现。每个任务都按"失败测试 → 实现 → 通过 → 提交"走。
4. Task 3 第 1 步会从 Phase 1 抓包里提取 fixture，源文件路径见下面"Key files"。
5. **Task 12 是真机验收，会消耗 agy 额度，执行前必须先征得用户同意。**
6. M1 完成后，按计划末尾的 Roadmap 分别为 M2 到 M5 各写一份计划。

## Key files & references
- `docs/superpowers/plans/2026-11-26-antigravity-desktop-m1.md`：**M1 实施计划，开工从这里读起**。内含 Global Constraints、Review Focus 和全部任务接口。
- `docs/spec/design-spec-v3.md`：架构与界面设计书。
- `docs/spec/phase1-report.md`：16 项实测结论。和设计书冲突时**以它为准**，例如计划框不做 ACP `plan` 合并。
- `E:\example-research\cc-desktop-reference\README.md`：Claude Code Desktop 事实资料包，每条带来源标记。同目录下的 `release-notes-code-tab.md` 是 319 条 release notes 原文，`acp-probe.mjs` 是握手探测脚本。
- `C:\Users\demo\.gemini\antigravity\brain\6c4a81a4-f0c4-45f9-aba8-8b2cc149483f\scratch\phase1-probe\`：Phase 1 原始抓包和脚本：
  - `phase1-core-report.json`、`phase1-timeout-report.json`：Task 3 提取 fixture 的数据源。
  - `run-phase1-core.mjs`：可以参考它的 ACP 客户端写法。
  - `probe-mcp.mjs`：可以参考它的最小 stdio MCP 写法。
- `C:\Users\demo\.gemini\antigravity\brain\6c4a81a4-f0c4-45f9-aba8-8b2cc149483f\.system_generated\logs\transcript.jsonl`：原 Antigravity 会话的完整记录，包含用户的两轮审核意见原文。
- `C:\Users\demo\.gemini\bin\agy.exe`：必须用这个 1.5.9 版本。PATH 默认解析到 `%LOCALAPPDATA%\agy\bin\agy.exe`，那是 1.4.2，没有 `acp` 子命令。

## Open questions / gotchas
- **执行方式还没定**，见 Next steps 第 1 步。
- **合规红线**：
  - 不读 `~/.gemini/oauth_creds.json`、`~/.gemini/google_accounts.json`。
  - 不写 `~/.gemini/config/mcp_config.json`（agy 1.5.9 读的就是这个文件）和 `~/.gemini/antigravity/mcp_config.json`。
- **agy 输出的路径格式混用**：同一会话里会同时出现 `C:\..`、`C:/..`、`/C:/..` 三种写法，必须先标准化。
- **agy 会给每次工具调用额外塞一个 `toolSummary` 参数**，注入的 MCP 必须忽略它。
- **超时**：Node `http.Server.requestTimeout` 默认 300 秒，undici `fetch` 的 `headersTimeout` 默认也是 300 秒，都会掐断等待超过 5 分钟的 `ask_choices`。所以 MCP 脚本里要用 `node:http`，服务端要设 `requestTimeout = 0`。
- **中文乱码**：agy 的 stdout 可能把一个汉字切在两块输出之间，必须用 `StringDecoder` 解码，不能逐块 `toString()`。
- **按 Esc 时还有挂起的审批或选择题**：必须给 agy 回 `cancelled`，否则回合永远不结束。
- **打包时**：`resources/agyhost-mcp.mjs` 要放到 asar 外面（`asarUnpack`），因为 agy 是外部进程，读不到 asar 里的文件。Electron 环境下要靠 `ELECTRON_RUN_AS_NODE=1` 把 electron.exe 当 Node 来运行这个脚本。
- **`session/load` 是否接受 `_meta.antigravity.systemPrompt.append` 还没实测**。计划里 load 时也会传，Task 12 验收时需要确认。
- 设计书 §2.1 写的"plan 双来源合并"已被 Phase 1 报告推翻，不要照着做。

## How to verify / run
现在还没有可运行的代码。Task 1 完成后可以用这些命令验证：
```bash
npm install
npm test
npm run typecheck
npm run dev
```
确认 agy 版本：
```bash
"$USERPROFILE/.gemini/bin/agy.exe" --version
```
期望输出 `1.5.9` 或更高。
