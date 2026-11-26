# 进度记录：Antigravity Desktop

> 最后更新：2026-11-26（Claude Code，第二个会话）。状态：M1 Task 1–11 已实现、最终审查已完成并修复，全部在分支 `m1`；Task 12 真机验收未做（需用户同意）。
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
4. **第二个 Claude Code 会话（2026-11-26）**：
   - 用户选定执行方式：**Native（当前会话实现）+ 最后统一用子代理审查**。
   - `git init`：`main` 只有一个文档提交 `3cd78e6`；所有实现都在分支 **`m1`**。
   - 按计划 TDD 完成 **Task 1–11**，每个任务一个提交（`git log --oneline main..m1`），另有一个 lint 清理提交和一个冒烟测试发现的修复提交。
   - 验证：`npx vitest run` → 122 passed；`npm run typecheck` 通过；`npm run lint` 0 问题。
   - 冒烟：`npm run dev` 能启动，主进程拉起 `C:\Users\demo\.gemini\bin\agy.exe acp --process-per-session`（只做了 `--version` / `initialize` / `session/list`，没发 prompt、没耗额度）。冒烟发现并修复了"渲染进程在 agy 启动完成前调 IPC，报 Agent is not running"的竞态。**界面还没人工目视检查过。**
   - 所有偏离计划的决定都记在 `.superpowers/sdd/2026-11-26-antigravity-desktop-m1/progress.md`（git 忽略的工作区）的 `Ruling:` 行里。
   - **最终审查**（opus 子代理，整分支）：1 个 Critical、5 个 Important、11 个 Minor。已修：C1（重复加载正在运行的会话会丢掉挂起的审批/提问，回合永远结束不了）、I1–I5（agy 退出后发消息会丢、Restart 后会话不可用、重复 Restart 会起两个 agy、Esc 只在输入框里有效、发送失败时输入被清空），另把 M4（上一回合的计划框残留）、M10（聊天不跟随流式文本滚动）、M11（Ctrl+Shift+I 打开 DevTools）上调为 Important 一起修了。每条修复都先写了失败测试。修复后：135 个测试通过，typecheck、lint 都干净，冒烟启动正常。
   - 推迟的 Minor（M1 M2 M3 M5 M6 M7 M8 M9）写在下面 "Open questions / gotchas" 里。
5. **关键取舍**（已写进计划）：
   - M1 只做"会话核心闭环"，界面用固定三栏，自由面板网格放到 M3。
   - 队列持久化用原子写 JSON 文件，不用 SQLite，避免在 Windows 上给 Electron 重编译原生模块。
   - 注入的 MCP 服务器名为 `agyhost`。agy 侧看到的工具名是 `mcp_agyhost_update_plan`、`mcp_agyhost_wrap_up`、`mcp_agyhost_ask_choices`，这三个由宿主自动放行。
   - "本会话放行"由宿主维护白名单；对命令类工具，按"工具名 + 命令首词"区分。

## Current state
- 代码在分支 `m1`。结构按计划的 File Structure：`src/shared`（types、paths、transcript reducer、ipc-contract）、`src/main`（agy 定位、JSON-RPC、ACP 客户端、宿主桥、权限、队列、SessionManager、入口）、`src/preload`、`src/renderer/src`（store + 组件 + styles.css）、`resources/agyhost-mcp.mjs`、`test/`（fixtures + `fake-agy.mjs` 替身）。
- 依赖版本跟模板走：Electron 44、React 19、Vite 8、Vitest 5（计划写的是 React 18，已记 Ruling）。
- fixture `test/fixtures/turn1-updates.json`：工具调用和 usage 是 Phase 1 抓包原文；agent 文本是把抓包里的 `fullText` 重新切成 14 块放在工具调用之后（抓包没保留逐块顺序）。细节见 `test/fixtures/extract-fixtures.py` 顶部说明。
- 计划外补充：HostEvent 新增 `turn_error`；SessionManager 新增 `queueList`、`handleBridgeCall`；`HostBridgeServer` 新增 `url` getter；QueuedPrompt / QueueOp / ManagerEvent 类型移到 `src/shared/types.ts`；主进程加了 IPC 发送方校验和 `will-navigate` 拦截；IPC 调用会等 agy 启动/重启完成。
- `src/main/index.ts`（Electron 胶水层）没有单元测试，只靠冒烟启动验证。
- 审查修复后新增的行为：已打开的会话在侧栏点击只切换、不重新加载；会话正在运行时主进程拒绝重新加载它；agy 退出后发的消息进队列；Restart 会把已打开的会话清空重载；去掉了默认菜单。
- **Task 12 真机验收没做**：会消耗 agy 额度，必须先征得用户同意。

## Next steps
1. 用户决定要不要修推迟的 Minor（清单见 "Open questions / gotchas"）。
2. 征得用户同意后做 **Task 12 真机验收**（计划里 8 项，结果记到 `docs/m1-acceptance.md`），顺带确认：`session/load` 是否接受 `_meta.antigravity.systemPrompt.append`；ask_choices 挂 6 分钟后能否交回答案；界面目视效果。
3. 验收通过后决定 `m1` 怎么并回 `main`（superpowers:finishing-a-development-branch）。
4. 再按 Roadmap 写 M2（Git 层）计划。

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
- **最终审查推迟的 Minor**（未修，等用户决定）：
  - M1：按 Esc 时如果回合恰好以 end_turn 结束，队列里的下一条还是会自动发出。
  - M2：`queue.json` 读到短暂的 EBUSY/EPERM 时会按空队列启动，下次保存把文件覆盖；`renameSync` 遇到 EPERM 没有重试。
  - M3：队首消息刚取出、agy 正好崩溃时，这条消息会丢。
  - M5：Markdown 的 `urlTransform` 设成了原样返回，关掉了 react-markdown 自带的 `javascript:` 过滤（点击已被拦截，所以目前无法利用）。
  - M6：`BrowserWindow` 用的是 `sandbox: false`，preload 实际只需要 contextBridge / ipcRenderer。
  - M7：Windows 上 `child.kill()` 可能杀不掉 agy 的 worker 子进程（冒烟里关掉 electron 后没有残留 agy.exe，但 Restart 路径没验证过）。
  - M8：工具行在 `title` 为空字符串时会显示空白（应把 `??` 改成 `||`）。
  - M9：AskCard 里两道题文字相同时，key 和答案会冲突。
- **审查子代理没能判断、要靠 Task 12 真机确认的**：agy 自己对 MCP 工具调用有没有超过 5 分钟的超时；对已加载的会话再发 `session/load` 时 agy 怎么处理；agy 回显用户消息时会不会改空白或 CRLF（会影响去重）；`set_config_option` 之后 agy 会不会推送 `config_option_update`（不推的话下拉框会跳回旧值）；agy 启动 MCP 子进程时会不会继承它自己的环境变量（决定 `ELECTRON_RUN_AS_NODE` 能否生效）。
- **本机 Bash 工具的 heredoc 会吞反斜杠、并可能把中文弄乱**：写源文件或文档请用 Write / Edit 工具，不要用 `cat <<EOF`。
- **`npm run dev` 冒烟后要手动结束 electron 进程**：`timeout` 只杀掉 npm，electron 会留着。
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
在分支 `m1` 上（`npm run dev` 会真的拉起 agy，但只要不发消息就不耗额度）：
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
