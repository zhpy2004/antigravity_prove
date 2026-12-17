# 进度记录：Antigravity Desktop

> 最后更新：2026-12-17（四个主题和切换动画，分支 `feat/four-themes`，见第 44 条。）
>
> 上次记录：2026-12-11（桌面应用接入已确认的蓝紫星空稿，见第 43 条。）
>
> 上次记录：2026-12-06（Windows x64 1.4.0 正式包已构建并升级本机，安装版通过验收，1.3.0 回退包已核对，见第 38 条。）
>
> 上次记录：2026-12-06（Windows 1.3.0 已打包、升级本机并完成安装版验收。见 Done so far 第 34 条和[验收记录](extensions-1.3.0-acceptance.md)。）
>
> 上次记录：2026-12-05（界面小问题一批已由用户同意快进合并进 `integration` 和 `main`（`f1db16d`，私有插件仓库 `integration` 到 `6f76703`），未推送；合并后主目录完整测试、类型检查、lint 通过。此前：界面小问题一批在分支 `ui-polish`（worktree `E:\demo-workspace-wt\ui-polish`，从 `integration` 拉出），9 项全部实现，见 Done so far 第 11 条和 Next steps 第 7 条；未推送、未合并。此前：agy 1.5.24 兼容两处修复在分支 `agy-1525-compat`（worktree `E:\demo-workspace-wt\agy-1525-compat`），敏感路径不进会话白名单、插件工具名 64 字符校验，见 Done so far 第 10 条和 Next steps 第 6 条；用户同意后已快进合并进 `main`（`de61e18`），未推送。此前：视觉改版第 1–3 段真机验收 13 项全部通过，见 `docs/redesign-acceptance.md`；`redesign` 已快进合并进 `main`，随后插件宿主 `plugin-host` 也快进合并进 `main`。此前：修了整分支审查的两条：插件工具放行收窄、插件 activate 加 10 秒超时，见 Done so far 第 9 条最后一点；此前核对无新改动；插件宿主 Task 1–12 的实现部分做完，在分支 `plugin-host`（从 `redesign` 拉出），未合并、未推送；剩下：预览页截图等用户确认、不耗额度的重新加载探针等用户同意、整分支审查。详见 Done so far 第 9 条和 Next steps 第 5 条。）以下为 12-02 的记录：2026-12-02 夜（视觉改版第 1–3 段全部做完、第 1、2 段用户已通过，在分支 `redesign`，26 个提交未合并进 `main`；另加了完全权限、K/M 数字、单实例锁、系统托盘、欢迎页宠物，最新提交 `0204cb3`，当前版本已打包安装；剩余工作见 Next steps 第 4 条末尾的"新会话从这里接着做"。此前：Claude Code 做了生态调研和视觉改版设计；第 2 块 19 个任务在分支 `block2` 上全部完成，2 个 Important 已修，真机验收 16 项全部通过，结果见 `docs/block2-acceptance.md`；12-01 已快进合并进 `main`（`block2` 分支已删除），下一步是第 3 块（面板）。验收时发现 3 个不阻塞合并的小问题：欢迎页"最近文件夹"混进 worktree 目录、Diff 面板打开时输入框模型按钮被裁、agy 1.5.18 拒绝加载反重力桌面端旧会话时没有友好提示。账号现在只有 Gemini 组，没有 Claude 组）。状态：M1 Task 1–11 完成，界面已按 CCD 改版、打磨并汉化；Task 12 真机验收 8 项全部通过（第 2 项的带 diff 审批卡片未在真机出现过，见验收记录）；第 1 块（设置 / 账户 / 用量 / 输入框，加应用内 Google 登录）已实现、真机验收、最终审查的 Critical/Important 已修完，用户在场的确认（系统通知、退出登录、应用内登录）也都通过。M1 和第 1 块已于 11-27 快进合并进 `main`（`m1`、`block1` 分支已删除），下一步是第 2 块（Git）。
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
   - 应用户要求，审查推迟的 8 个 Minor 也都修了（每条先写失败测试）：Esc 与回合结束的竞态不再自动续发队列（M1）；`queue.json` 遇到 EBUSY/EPERM 会重试，读不出来的文件绝不覆盖，修改要么全成功要么不动（M2）；agy 还没回应就崩溃时，那条队列消息放回队列（M3）；Markdown 恢复默认 URL 过滤，只额外放行 `file:`（M5）；窗口改成 `sandbox: true`（M6）；Windows 上用 `taskkill /T /F` 结束 agy 整个进程树（M7）；工具标题为空时显示工具名（M8）；重复的提问文字自动加 "(2)" 后缀（M9）。之后：146 个测试通过，typecheck、lint 都干净。
   - 修完后用 `npm run dev` 启动了应用给用户看：日志 `[dev] window.agy = object:14`，agy 主进程和 worker 都在运行，没有发 prompt。
   - **用户看了界面，反馈和 CCD 差距很大**，并指出截图里的问题。决定：先修 bug，再单独做一轮界面改版（先 brainstorming 定范围和视觉方向）。
   - 已修两个 bug（153 个测试通过）：
     - 重复加载：点会话会立刻切过去并显示 "Loading session…"，加载中再点只会切换；主进程对同一会话只发一次 `session/load`（agy 会拒绝第二次，报 "already being loaded"）；加载失败的错误显示在该会话里，不再挤在侧栏顶部。
     - 侧栏分组乱：`session/list` 给的 cwd 有 `E:\x`、`/E:/x`、`/E%3A/x` 几种写法，现在统一成原生路径后再分组；分组标题显示文件夹名，完整路径放在悬停提示里；去掉了全大写和横向滚动条。加载时传给 agy 的 cwd 也改成了标准化后的路径（Task 12 要确认 agy 接受）。
   - **历史会话内容为空：已查明，无法从 agy 侧修**。用户同意后做了真机加载（只加载、没发 prompt、不耗额度）：
     - 反重力桌面端会话（存在 `~/.gemini/antigravity/conversations`）：`session/load` 8.3 秒，agy **只推送了标题**（1 条 `session_info_update`），没有消息和 usage。
     - agy 命令行会话（存在 `~/.gemini/antigravity-cli/conversations`）：6.1 秒，完整回放了用户/agent 消息、4 次工具调用和 usage。
     - 现在打开桌面端会话时，对话区顶部会说明"这是桌面端建的会话，agy 只回放标题，历史看不到"。
   - **侧栏混进了别的工具的会话（用户指出）**：`session/list` 返回 38 条，其中 9 条是反重力桌面端的，29 条是 agy 命令行的（Phase 1 探测、sample-workflow / company-daemon 等工具、smoke 测试）。用户选定：**侧栏只显示桌面端会话 + 本应用新建的会话**。
     - 桌面端会话靠列出 `~/.gemini/antigravity/conversations` 里的文件名（会话 id）识别，不读文件内容；本应用新建的会话 id 记在 userData 的 `own-sessions.json`。
     - 桌面端里不属于任何项目的会话，agy 会把它自己的工作目录当成 cwd 报出来（所以之前被归到了 demo-workspace 下）。现在 agy 在 userData 的 `agy-home` 目录里启动，这类会话归到侧栏最下面的 "Conversations"。
     - 风险：依赖 agy 的内部存储目录结构；如果它改了位置，桌面端会话会从侧栏消失（本应用的会话不受影响）。
   - 以上修完后：162 个测试通过，typecheck、lint 干净，应用已重启。
5. **界面改版（方案 A：保持三栏，外观和交互对齐 CCD）**，用户说"直接开工"：
   - 自绘标题栏（`titleBarStyle: 'hidden'`，Windows 的最小化/最大化/关闭按钮颜色随主题），左边是侧栏开关，中间是"项目 / 会话"面包屑，右边是右侧栏开关；`Ctrl+B` 切换侧栏，开关状态记在 localStorage。
   - 配色和字体按 CCD：暗色 `#262624` / 侧栏 `#1f1e1d` / 橙色强调 `#d97757`，有浅色主题；对话居中、最宽 760px；输入框浮在底部，计划框贴在它上方。
   - 侧栏："New session"按钮、按文件夹折叠的分组、每个会话显示运行中转圈和相对时间（5m / 9h / 4d）。
   - 工具调用：按类型显示图标，有完成 / 失败 / 进行中状态，点一下展开详情。
   - 输入框：模式、模型 + 思考强度改成药丸按钮 + 弹出菜单（`Ctrl+Shift+M/I/E` 打开），有发送 / 停止按钮，输入框随内容变高。
   - 新会话：点 New session 进入欢迎页，先选文件夹、写第一条消息，**发出第一条消息时才真正创建会话**（和 CCD 一样，不会留下空会话）。
   - 审批卡、选择题卡、计划框、Context 卡都重做了样式；右侧栏卡片可以折叠。
   - 新增开发用预览页 `src/renderer/preview.html`：`npm run dev` 时打开 `http://localhost:5173/preview.html` 就能用测试数据看到整个界面（`?view=welcome` 看欢迎页，`?view=idle` 看回合结束后的 recap），不连 agy，也不会打进正式包。
   - 175 个测试通过，typecheck、lint 干净，应用已重启。
   - **之后加了真实窗口截图**（用户指出窗口不在前台也应该能截）：开发模式下设置 `AGY_DEV_CDP_PORT` 会在 127.0.0.1 上开 DevTools 协议端口，`scripts/dev-shot.mjs` 通过它截图，窗口在后台也行，还能切到预览页、指定窗口大小和深浅色。正式包里不会开这个端口。
   - 用截图看过真实窗口和预览页（运行中 / 回合结束 / 浅色），据此又修了：侧栏加载中显示 "Loading sessions…"；文件类工具行显示 "Read hello.txt" / "Edit out.txt"，不再是 agy 的 "File /C:/很长的路径"；细滚动条；输入框聚焦边框改得更克制。177 个测试通过，typecheck、lint 干净。
   - 截图只拍得到网页内容；右上角的最小化 / 最大化 / 关闭按钮是 Windows 自己画的，拍不进去。
6. **Task 12 真机验收（用户同意后做）**，结果见 `docs/m1-acceptance.md`，截图在 `docs/m1-acceptance/`：
   - 通过：1（计划框推进、工具行逐个出现、recap）、6（队列跨应用重启保留）、7（杀 agy → Agent exited → Restart 恢复会话和队列）、8（侧栏打开会话完整回放）。
   - 部分通过：2（命令审批卡片和"本会话放行"都正常；但这次 agy 写文件没发审批请求，带 diff 的审批卡片没在真机上出现）。
   - **未测：3、4、5**。测试中途订阅额度用完（agy 回 `⚠ Individual quota reached`）。
   - 验收中发现并修了：欢迎页加模式 / 模型选择（之前第一条消息总用默认的 Hydrogen / High）；宿主自己的计划 / 收尾工具行默认隐藏；回合开始 / 结束时刷新侧栏，让新会话出现；截图模式下窗口被遮挡也继续渲染。182 个测试通过。
   - 已修（验收后）：重新打开会话后模型回到 agy 默认（Hydrogen / High）。agy 加载会话时不保留模型设置，现在应用把每个会话的选择记在 userData 的 `session-config.json`，加载后重新设置；真机重启验证过（没发 prompt）。
   - 等额度期间的界面打磨（只用预览页截图验证，没发 prompt）：审批卡片标题改成 "Write out.txt" / "Edit a.txt" / "Run command"，路径单独一行、过长时从左边省略；diff 按行显示，-/+ 标记用 CSS 画（复制出来是干净文本），工具行展开也用同一个 diff 组件；计划框加了 "1 of 4 done" 标题、进度条，点标题可折叠（折叠时显示当前步）；recap 前加了对勾；"Working…" 后面显示已用时间；欢迎页输入框下方列出最近的项目文件夹，点一下即选中；标题栏的视图模式（Normal / Thinking / Verbose）变成可点击切换的按钮；右栏的 `/compact` 改成小按钮样式。新增 `test/renderer/polish.test.tsx` 7 个测试，共 195 个通过，typecheck、lint 干净。
   - 第二轮打磨（侧栏和标题栏，同样只用预览页截图验证）：侧栏顶部加了按标题过滤会话的输入框（Esc 清空，过滤时折叠的文件夹也会搜到，没结果时有提示）；每个项目文件夹标题右侧悬停出现 "+"，点了打开欢迎页并预选这个文件夹；折叠的文件夹显示会话数；侧栏右边缘可以拖动调宽（200–420px，双击恢复 260，键盘方向键也能调），宽度记在 localStorage；标题栏左块跟着侧栏宽度走，隐藏侧栏后面包屑紧跟应用名；会话运行时标题后面有转圈。欢迎页发出第一条消息后才把文件夹记为"上次使用"。新增 `test/renderer/sidebar-titlebar.test.tsx` 8 个测试，共 203 个通过，typecheck、lint 干净。
   - 第三轮打磨（输入框和右栏，预览页截图验证）：输入框里没发出的草稿按会话保存在 localStorage（`draft.<sessionId>`），切换会话或重启都不丢，发出后清除；输入框为空时按 ↑ 取回本会话上一条消息；权限模式不是 Default 时模式按钮带颜色（Accept edits / Auto 用橙色，Plan 用蓝色），欢迎页同样；排队消息上方有一行说明"2 queued, sent in order when this turn ends"（agy 不在时说 "when the agent is back"）。右栏 Context 卡片显示剩余 token，用量 ≥70% 进度条变黄、≥90% 变红；新增 Session 卡片（文件夹、模型和思考强度、模式、会话 ID，文件夹和 ID 可一键复制）和 Files 卡片（本会话改过 / 读过的文件，改过的在前，来自工具调用，不读文件内容）。新增 `test/renderer/composer-rail.test.tsx` 10 个测试，共 213 个通过，typecheck、lint 干净。
   - 汉化：不加依赖，`src/renderer/src/i18n.ts` 里放中英两份字典（类型保证中文不缺键，测试检查占位符一致）和 `useI18n()`，`I18nProvider.tsx` 管语言状态。默认跟随系统语言（zh 开头即中文），标题栏右侧 "中 / EN" 按钮切换并记在 localStorage `ui.lang`；`<html lang>` 跟着变。界面文字、相对时间（"5 分钟"）、计时（"2 秒"）、reducer 写的 "Interrupted" / "Error:" 提示都按语言显示；agy 自己的内容（模型名、回复、工具输出、问题文本）原样显示，只把已知的模式（默认 / 自动接受编辑 / 自动 / 计划）和思考强度（低 / 中 / 高 / 极高）翻成中文。主进程的"无法启动 agy"错误页按 `app.getLocale()` 显示中文或英文。测试环境 jsdom 是 en-US，原有英文断言不变；新增 `test/renderer/i18n.test.tsx` 6 个测试，共 219 个通过，typecheck、lint 干净。真实应用（系统 zh-CN）已确认默认显示中文。
   - 11-27 用 Claude Sonnet 4.6 补测（Gemini 组周额度 0%，用户同意用 Claude 组）：第 3 项（排队）、第 4 项（Esc 中断）通过；`session/load` 后系统提示词和 agyhost 工具都生效；第 5 项第一次失败——agy 对每次 MCP 工具调用固定 3 分钟超时（单独实验确认，`timeoutSeconds` 和进度通知都延长不了）；按用户同意的方案改为"回合内最多等 2.5 分钟，没答就让 agent 结束回合、卡片保持打开、晚到的回答作为新消息发出"，重测通过（6 分 11 秒作答，回复正确）。补测中还发现并修了：欢迎页选 Claude 后第一条消息发不出去（换模型后可选思考强度变了，`set_config_option` 返回的新列表被丢掉）。227 个测试通过。详见 `docs/m1-acceptance.md`。
   - **第 1 块（2026-11-27，分支 `block1`）**：按 `docs/superpowers/plans/2026-11-27-block1-settings-account-usage-composer.md` 的 15 个任务原生执行（executing-plans），记录在 `docs/block1-ledger.md`（含全部取舍 `Ruling:` 和延后的次要问题）。做了：设置页（通用 / 账户 / 用量 / agy 配置只读 / 关于，`Ctrl+,`）、`userData/app-settings.json`（语言、主题、默认视图、新会话默认、通知；旧 localStorage 选择迁移一次）、只读 agy 命令运行器（`agy -p "/<cmd>" --output-format json`，参数数组不经 shell，30 秒超时、最多 4 个并发、缓存）、每回合用量日志 `userData/usage-log.jsonl`、账户页（退出登录 / 切换登录都先弹确认框）、输入框额度数字和 0% 横幅、额度报错补本地重置时间、系统通知、斜杠命令菜单、图片 / 文件附件（`image`、`resource_link` 块；排队只存路径）、`@` 引用文件。真机验收（Claude Sonnet 4.6）：用量与 agy `/usage` 一致、账户 / agy 配置 / 关于为真实数据、`@` 引用模型正确读文件、图片模型答对颜色、`/compact` 正常，见 `docs/block1-acceptance.md`。最终审查（独立审查员）无 Critical，7 个 Important 加 1 个升级的问题全部用先写失败测试的方式修完。352 个测试通过，typecheck、lint 干净。agy 已自行更新到 1.5.18（仍满足 ≥ 1.5.9）。
   - **应用内 Google 登录（11-27，block1）**：ACP 的 `authenticate` 没法传授权码，改用 agy 官方给客户端的 `agy acp --login`。它需要真实控制台，所以通过 `cmd start /wait` 开一个独立窗口（见 `src/main/login-window.ts`）。应用每 15 秒查一次 `/credits`，查到已登录就把应用调到前台、关掉登录窗口、重连 agy。用户实测发现：浏览器登录后 agy 通常自己就完成登录，不用贴授权码，窗口随即被关，用户会以为没地方贴码，所以说明文字改成"一般自动完成，没反应时才贴码"。另修了三处：登录后侧栏会话列表不刷新（它停在登出时的认证错误上）、横幅"登录"的请求不清除导致每次进设置都弹登录框、退出后缓存的旧结果把横幅清掉。共 362 个测试通过。用户已在真机上确认（11-27）：登录后会话正常加载，再进设置不再弹登录框。
   - **第 2 块（2026-11-28，分支 `block2`）**：按计划 `docs/superpowers/plans/2026-11-28-block2-git.md` 用 subagent-driven 方式执行（每个任务一个实现子代理 + 一个独立审查，有问题就修到审查通过）。记录（含全部 `Ruling:` 和延后的次要问题）在 `docs/block2-ledger.md`。
     - 第一段（任务 1–7）：`src/shared/git-types.ts`、`diff-parse.ts`、`word-diff.ts`；主进程 `src/main/git/`（`run-git.ts` 加固的 git 调用、`repo-info.ts` 仓库状态和基准分支、`changes.ts` 相对分叉点 / 未提交 / 单个提交的改动、`git-service.ts` IPC 入口和 `userData/session-git.json`）；右栏 Changes 卡片；Diff 面板（对话区和右栏之间、可拖宽、`Ctrl+Shift+D`，范围和 Compare against 选择，Unified / Split，隐藏空白，按词高亮，大文件折叠，文件菜单）。
     - 第二段（任务 8–10）：`src/shared/review-comments.ts`（评论块拼装 / 解析 / 重新对位）；Diff 面板里写评论（`+` 或拖选行号，`Ctrl+Enter` 立即发），随下一条消息发出，输入框上方提示条；对话里把 `<review-comments>` 块显示成评论卡片（实时和 `session/load` 回放都一样）。
     - 审查中加的安全措施（Ruling R3–R6a）：git 从临时目录启动并用 `-C`，防止项目里放的 `git.exe` 被执行；只读命令严格白名单；每条 git 都带 `-c core.fsmonitor=false`，diff/show/log 强制 `--no-ext-diff --no-textconv`；`revealPath` / `openPath` 只接受已打开会话目录里的绝对路径，`openPath` 遇到可执行文件、脚本或可疑文件名只在资源管理器里显示，不打开。
     - 第三段（任务 11–13）：`src/main/git/gh.ts`、`src/shared/agent-actions.ts`（Create PR / Commit 提示词、标记解析、PR 网址识别）；从 `gh pr create` 输出和 `<pr-created>` 标签认出 PR、按"会话 + 分支"绑定（`session/load` 回放不绑定，Ruling R10）；Diff 面板的 Create PR / Create draft PR / Manually create PR / Commit changes / View PR，防重复点击。
     - 第四段（任务 14–18）：侧栏归档（`archived-sessions.json`）；worktree 记录、slug、不跟随 junction 的删除（`safe-remove.ts`）；创建 worktree（`--no-checkout` + 空 hooksPath 检出、`.worktreeinclude`、失败 / Stop 用 compare-and-delete 清分支）；欢迎页 Worktree 开关（Ruling R15：放在输入框上方一行，不在文件夹菜单里，因为欢迎页没有文件夹菜单）、设置页 Git 组、侧栏按原文件夹分组；归档时检查未提交改动、30 天自动清理、清理后的会话只读。
     - 任务 19：`docs/block2-acceptance.md` 验收清单。
     - 整分支审查（opus）：无 Critical，修了 4 个 Important（基准未知时改为和 HEAD 比、`openPath` 改为白名单、归档指纹包含文件内容、轮询开销）和若干次要问题。修完后复审还剩 2 个 Important（见 Next steps）。
     - 结果：803 个测试通过（原 362），typecheck、lint 干净（11-28 实跑，提交 736305c）。
     - 12-01 修完复审剩的 2 个 Important（都先写失败测试）：Diff 面板的刷新键改为整个改动摘要加 compare 版本，提交后会重新取 diff；`gh pr list` 改为 `--limit 30` 并只认同仓库、owner 相同的 PR，默认分支上只认打开的 PR。809 个测试通过，typecheck、lint 干净。**没有在真实窗口里跑过**：各段末的 `npm run dev` 冒烟按 Ruling R7 挪到计划任务 19，由用户终端启动。
   - **环境坑**：从 Claude Code 沙箱 shell 启动的应用，对 `AppData` 的写入会被重定向，原子写 rename 报 `EXDEV`。验收必须在用户自己的终端里启动应用（`$env:AGY_DEV_CDP_PORT = '9333'; npm run dev`），Claude 可以用 Terminal 面板工具启动它。
7. **关键取舍**（已写进计划）：
   - M1 只做"会话核心闭环"，界面用固定三栏，自由面板网格放到 M3。
   - 队列持久化用原子写 JSON 文件，不用 SQLite，避免在 Windows 上给 Electron 重编译原生模块。
   - 注入的 MCP 服务器名为 `agyhost`。agy 侧看到的工具名是 `mcp_agyhost_update_plan`、`mcp_agyhost_wrap_up`、`mcp_agyhost_ask_choices`，这三个由宿主自动放行。
   - "本会话放行"由宿主维护白名单；对命令类工具，按"工具名 + 命令首词"区分。
8. **调研 + 视觉改版设计（2026-12-01，Claude Code，只改文档，没动产品代码）**：
   - 调研 GitHub 上其他 agy 前端和 Antigravity 插件，写成 `docs/spec/ecosystem-survey.md`（只读了 README，没读源码）。
   - 用户对现在的 UI 不满意，选了 Obsidian Prism 和 Antigravity Enhanced 的整体风格、AG Usage 的图表；决定**整体换风格，能力不变，尽量对齐 Claude Code**。做了静态设计稿，用户逐项确认：方向 A（黑曜石光晕）、主色偏紫、深色星空背景、欢迎页居中的大用量卡片、输入框右下角的用量圆环、上下文卡片含未使用空间、右栏加后台任务和子代理卡片、套餐可能没有 5 小时限额要自适应、小宠物（形象暂定）。设计稿：`docs/spec/ui-mockup-direction-a.html`。
   - 写了设计文档 `docs/superpowers/specs/2026-12-01-visual-redesign-design.md`（批准后才写实施计划）。
   - 用户 12-01 审阅后已修改（文档 §3 末尾"12-01 审阅修改"）：星空改为静态、星星加多（用户定）；以下由我定：`UsageEntry` 加可选 `cwd`，给"项目文件夹数"提供来源；上下文估算去掉"思考"类，残差改名"系统提示、工具定义及其他"，没有对话内容时不显示明细；浅色强调色加深到 `#5a44f0`；第 1–3 段排在第 3 块之前，第 4 段（后台任务与子代理）排到第 3、4 块之后。用户 12-01 批准。
   - 写了实施计划 `docs/superpowers/plans/2026-12-01-visual-redesign.md`：16 个任务，第 1 段皮肤（Task 1–5）、第 2 段用量与上下文（Task 6–13）、第 3 段小宠物（Task 14–16）；Task 5、13、14 是和用户对齐截图 / 形象稿的检查点。写计划时查代码发现：深色 `--accent #9a86ff` 当按钮底色配白字对比度不够，所以新增 `--accent-strong`（`#7357ff`）给按钮用；浅色 `--muted #6c6890` 在 `#eeebfb` 上约 4.45:1，不达标，计划里由对比度测试逼它加深。
   - 查代码时发现：`/usage` 的真实样本里 Gemini 组只有每周限额、没有 5 小时；`PromptResponse.usage` 有 token 明细但回合日志还没记；上下文明细和后台任务、子代理在协议里没有现成数据（设计文档 §6 写了做法和探针）。
   - 临时文件在 `.superpowers/gallery/`（图集页、设计稿的生成脚本 `build-a2.mjs`，已被 git 忽略；设计稿的成品已存进 `docs/spec/`，生成脚本不必保留）。我起的三个预览服务（5199、5301、5302）已全部停掉。
   - 已知问题：用户那边 5173 端口上跑着的 `npm run dev` 缓存过期，`preview.html` 打不开（`App.tsx` 被当成空模块），重启 `npm run dev` 即可。

9. **插件宿主（2026-12-03 – 12-04，分支 `plugin-host`）**：设计 `docs/superpowers/specs/2026-12-02-plugin-host-design.md`（用户 12-03 批准），计划 `docs/superpowers/plans/2026-12-03-plugin-host.md`，执行记录（全部 Ruling、每个任务的提交和审查结论）在 git 忽略的 `.superpowers/sdd/2026-12-03-plugin-host/progress.md`，**恢复时先读它**。插件开发说明 `docs/plugins.md`。
   - Task 1–8 由子代理实现并逐个审查（12-03）。Task 8 审查剩的 2 个 Important 12-04 处理：① 右键菜单的 `.context-menu` 和后面的 `.menu` 同优先级，被盖掉了固定定位、层级和最小宽度，改成 `.menu.context-menu`，加了 CSS 回归测试（先红后绿）；② "测试里 console.error 的 spy 没还原、错误路径测试可能无效"经核实不成立：测试文件顶部早有 `afterEach(() => vi.restoreAllMocks())`，探针测试确认 vitest 5.1.2 会还原 spy，把 `runPluginItem` 故意改成不记日志后 3 个错误路径测试都失败，所以没改。
   - 12-04 在同一会话里接着做完 Task 9–12（没再派子代理、没做逐任务独立审查）：Task 9 右栏"文件"卡片每行的 `⋯` 菜单（在文件管理器中显示 + 插件项）；Task 10 输入框的插件提示条、模式菜单里的"技能"分组（按会话开关，欢迎页里作为新会话初始值）、参考块（`src/shared/prompt-blocks.ts`、`references-store.ts`，发送时放在正文前，失败保留）和用户消息里交给插件渲染、"正在应用设置…"状态行；Task 11 插件工具调用显示成插件卡片（内置三个宿主工具照旧在普通视图隐藏，插件工具不再被隐藏）；Task 12 `docs/plugins.md`、`scripts/check-private-leak.mjs`（词表从环境变量 `AGY_PRIVATE_TERMS` 读，不进仓库）、预览页 `?page=plugins`（`&empty=1` 空状态、`&lang=zh`）、截图 `docs/plugin-shots/`。
   - 实跑（12-04）：`npx vitest run` 102 个文件 1145 个测试通过；`npm run typecheck` 0 错误；`npm run lint` 0 错误 55 警告（和基线一样）；不设 `AGY_PRIVATE_PLUGINS` 时 `npx electron-vite build` 成功，产物里搜不到测试插件和插件预览页；泄漏检查脚本跑过一次，0 命中。
   - 12-04 的提交（`plugin-host`，最新 `68b4cf8`）：`61906e3` Task 8 修复、`7243090` + `afb6efa` Task 9、`7009ec1` Task 10、`d0e8126` Task 11、`68b4cf8` Task 12。12-05 核对：工作区干净（只有未跟踪的 `tsconfig.node.tsbuildinfo`），没有新的改动，用户还没回复截图确认和探针。
   - 截图是用 Chrome 无头模式对 `.superpowers/vite.preview.config.mjs` 起的预览服务（5199 端口，已停）拍的，不是 Electron 窗口；**还没交给用户确认样式**。
   - **12-05 整分支只读审查（plugin-host@8bb9546）后修了两条**（各先写失败测试，确认红了再改）：
     - 权限：`routePermission` 不再按 `mcp_agyhost_` 前缀放行所有工具，只放行内置三个工具和已打开插件注册的工具（新增第 4 个参数 `isPluginTool`，`SessionManager` 传 `FeatureService.hasTool`）。用户自己配的 `agyhost_*` MCP 服务器会照常弹审批卡片。
     - 超时：`PluginHost` 的 `activate` 最多等 `ACTIVATE_TIMEOUT_MS`（10 秒，可用 `activateTimeoutMs` 覆盖），超时标记为失败并继续下一个插件，所以 `pluginsReady` 不会被卡住；之后才完成的 activate 会被 `deactivate()` 收拾，它的 `host` 失效；关掉再打开会重试。`docs/plugins.md` 同步写了这两点。
     - 实跑：因为 Windows 原生包在 Linux 下用不了，测试在云端 Linux 副本里装依赖后跑：`npx vitest run` 1152 个里 1142 通过，10 个失败都在 `git-service` / `safe-remove` / `worktree-create` / `minor-fixes`（M7 进程树），改动前在同一环境也是这 10 个失败，属于 Linux 与 Windows 路径和进程差异；`npm run typecheck` 0 错误；`npx eslint .` 0 错误。**还没在 Windows 本机跑过完整测试**，`npm run dev` 冒烟也还没跑。

10. **agy 1.5.24 兼容（2026-12-05，分支 `agy-1525-compat`，从 `main` 的 `03afb33` 拉出，12-05 用户同意后快进合并进 `main`（`de61e18`），未推送）**。依据是"评估新版 agy 对软件的影响"那次讨论的结论。两处都先写测试、确认红了再改。
   - **敏感路径不进会话白名单**：agy 1.5.24 起在 default / accept-edits / auto 模式下读写 `.env`、`.git`、`.vscode`、`~/.gemini` 会先请求权限，而且这种批准只管这一次调用。我们的"本会话始终允许"按工具名记（`permissionKey`），以前对 `edit_file` 点过一次，之后改 `.git/config` 也会被静默放行。现在：新文件 `src/main/sensitive-paths.ts`（`isSensitivePath`、`touchesSensitivePath`），`permissions.ts` 新增 `rememberable(tc, cwd)`，`routePermission` 第 5 个参数 `cwd`：白名单命中但请求碰到敏感路径时照样弹卡片；`SessionManager.resolvePermission` 勾了"本会话始终允许"也不把它记进白名单。完全权限模式照旧全部放行；内置三个宿主工具和已注册的插件工具不受影响。
     - 识别规则：按路径段、不分大小写，段名是 `.git`、`.vscode`、`.gemini`（任何叫这个名字的文件夹都算，不依赖 home 目录），或 `.env` / `.env.*`。`/` 和 `\` 混用、`/C:/` 写法、`file://`、引号都认；相对路径按会话文件夹解析，`..` 会跟进去；原样写的段和解析后的段只要有一个命中就算（宁可多问）；Windows 会把 `.env.`、`.git `、`.env::$DATA` 当成同一个名字，也认。
     - 看哪些字段：`args` / `rawInput` 里键名像路径的（Path、TargetFile、AbsolutePath、DirectoryPath、Cwd 等，排除 Content 之类正文字段），`locations`、diff 的 `path`，命令行（`CommandLine`）的每个词，以及 `title` 的每个词。命令按它的 `Cwd` 解析相对路径。
     - 影响：Phase 1 录下的 `permission-write.json` 写的是 agy 自己在 `~/.gemini/antigravity/brain/.../scratch` 下的文件，现在也算敏感，所以测试里"允许一次后自动放行"改用 `fake-agy.mjs` 新增的 `needs-permission-project`（写 `C:\w\out.txt`），另加 `needs-permission-dotenv`（写 `C:\w\.env`）。如果 agy 往自己的 brain 目录写文件也会请求权限，用户会每次都看到卡片，这是有意的（和 agy 的规则一致）。
     - 没做：审批卡片上"本会话始终允许"的勾选框对敏感路径仍然显示，勾了不生效；要隐藏或加说明属于 UI 改动，需要先出设计稿。
   - **插件工具名长度校验**：插件工具在 agy 里叫 `mcp_agyhost_<插件id>_<工具名>`，agy 的工具名最长 64 字符，超长会加载不出来。`src/shared/plugin-api.ts` 新增 `AGY_TOOL_NAME_MAX`、`agyToolName`、`pluginProblem`；`PluginHost.activate` 启动插件前先检查，插件 id 不合规（最长 31 字符）或任一工具的全名超过 64 字符，就不启动，标记为失败，错误信息写出工具名、在 agy 里的全名、长度、上限，以及这个插件 id 下工具名最多几个字符（id 31 字符时最多 20）。
   - 实跑（Windows 本机，worktree `E:\demo-workspace-wt\agy-1525-compat`，`node_modules` 是指向原目录的 junction）：改动前基线 `npx vitest run` 102 个文件 1152 个测试通过（第一次跑有 4 个 `git-service` 超时，dev 应用同时在跑，重跑全过）；改动后 103 个文件 1195 个测试通过；`npm run typecheck` 0 错误；`npm run lint` 0 错误。没有耗 agy 额度的步骤，没有真机验证。
   - **注意（11-28 踩过的坑）**：这个 worktree 里的 `node_modules` 是 junction，删 worktree 前必须先单独删掉 junction（PowerShell `(Get-Item .\node_modules).Delete()` 或 `cmd /c rmdir node_modules`，不要带递归），**不能直接 `git worktree remove --force`**，否则会顺着 junction 清空原目录的 `node_modules`。

11. **界面小问题一批（2026-12-05，分支 `ui-polish`，从 `integration` 的 `bd712bd` 拉出，worktree `E:\demo-workspace-wt\ui-polish`，`node_modules` 是 junction；12-05 用户同意后快进合并进 `integration` 和 `main`（`f1db16d`），未推送）**。用户记录的 9 个小问题，设计稿（静态 HTML，用户已看过第一版并逐项回复）在主目录 git 忽略的 `E:\demo-workspace\.superpowers\ui-polish\design.html`。每项先写测试、确认红了再改。
   - **缓存命中率超过 100%**（`9daa5d4`）：本机 `usage-log.jsonl` 11 个回合都满足 `totalTokens = inputTokens + cachedReadTokens + outputTokens`，即 agy 的 `inputTokens` 不含缓存读取。`usage-stats.ts` 改成 缓存读取 ÷（inputTokens + 缓存读取）；`fake-agy.mjs` 的 `with-usage` 和预览页假数据按真实口径改。
   - **设置页统一拨动开关 + 参考药丸字数**（`83297c7`）：通用设置的四项和插件卡片总开关改成 `role="switch"` 的 `.switch`，文字在左、开关在右；`addReference` 加可选 `chars`（药丸显示的字数，非负整数，缺省为 `text` 长度），`docs/plugins.md` 已写；"减少动态效果"现在也关掉 transition。
   - **用户消息复制按钮**（`3d7cd15`）：用户消息外包一层整行的 `.user-row`，鼠标进到这一行就在气泡下方显示"复制"（用户要求"移动到附近就显现"），复制的是用户自己打的正文，不含插件块和评审评论。
   - **第一条消息立刻进启动视图**（`a4538b3`）：原因是欢迎页要等 worktree、agy `session/new`、逐个 `setConfig` 都做完才跳转。现在点发送就在欢迎页位置显示用户消息和启动步骤，输入框可继续打字（会话建好后写进该会话草稿），失败时消息和附件放回输入框。开发模式控制台打印每步耗时（`[welcome] session/new: N ms`），**真实耗时还没量过**。草稿读写抽到 `src/renderer/src/drafts.ts`。
   - **拖文件悬停提示**（`f01b4fd`）：`src/renderer/src/file-drop.ts` 的 `useFileDrop` + `components/FileDrop.tsx` 的 `DropVeil`。会话页的放置区是整个 `.main`（对话区 + 输入框），欢迎页是输入框；只认带文件的拖动，拖文字、排队消息排序不触发。
   - **状态过渡**（`b000534`）：流式回复每批文字约 300ms 内匀速出现（`src/renderer/src/smooth-text.ts`，回合结束或非最后一条立即显示全文）；新条目淡入上移；运行中的工具行有流光、完成时 ✓ 弹出；展开详情有高度过渡；**跟随滚动改为只在停在底部时跟随**，往上翻不再被拉回，发消息或切会话恢复跟随。
   - 实跑（Windows 本机，worktree，带私有插件 `AGY_PRIVATE_PLUGINS=private-plugins`）：`npx vitest run` 122 个文件 1425 个测试通过；`npm run typecheck` 退出码 0；`npm run lint` 无问题。中途一次全量跑有 1 个 `git-service` 超时（"in-flight calls are shared"，5 秒），单独重跑通过。界面只在 Vite 预览页（`.superpowers/vite.preview.mts`，端口 5181）里看过，**没在真 Electron 应用里看过**。
   - **一键回到底部**（`66ffd4d`）：离底部超过 200px 时对话区底部正中出现圆形按钮（`.to-bottom-dock` 是滚动区里 sticky 的零高度条），下面有新输出时亮紫点，点击平滑滚到底并恢复跟随。
   - **选中 agent 文字回复**（`edf1660`，用户选了设计稿 B，照 Claude Code Desktop 的样子）：agent 回复里选中文字，上方出现"回复"气泡（右键菜单第一项也是"回复"，只对 agent 回复）；点开在选区下方的评论框（`components/ReplyBox.tsx`）里写，回车后变成输入框里和附件排在一起的回复卡片（`src/renderer/src/replies-store.ts`，按会话、只在内存），可点开修改、可删；发送时以 `<reply>\n<quote>…</quote>\n回复\n</reply>` 块放在正文前（`src/shared/reply-blocks.ts`，在评审评论和插件参考块之后），用户消息里显示成引用样式，重新加载也认得。和截图的差别：卡片里显示原句文字，不是选区截图。
   - 第 5、9 项实现完后再跑：带私有插件 `npx vitest run` 125 个文件 1436 个测试通过，`npm run typecheck` 退出码 0，lint 无问题。全量跑时偶发一个 `i18n.test.tsx` 超时，单独跑通过。

12. **接手核对（2026-12-06）**：梳理了主进程会话管理、IPC、渲染层状态和构建时插件入口。指定路径的 `agy.exe --version` 输出 `1.5.25`。设置 `AGY_PRIVATE_PLUGINS=private-plugins` 后运行 `npm test -- --maxWorkers=4`，125 个文件、1436 个测试全部通过。Vite 提示未来的原生配置加载器对 `src/shared/plugin-build.ts` 的模块格式有兼容性限制。`npm run typecheck` 和 `tsc -p private-plugins/tsconfig.json --noEmit` 均退出 0。`npm run lint` 为 0 错误、55 个警告，均在 `.superpowers/` 草稿脚本中。本次仅做本地验证，未启动 Electron 或向 agy 发送消息。

13. **文件预览和自由输入设计稿（2026-12-06）**：本地预览在 `.superpowers/preview-ask/design.html`（Git 忽略）。用示例数据演示右栏预览、窄窗返回、Markdown 切换源码、代码行定位，以及单选和多选的自定义答案。运行 `node .superpowers/preview-ask/verify.mjs`，文件操作、键盘返回与焦点恢复、空白校验、答案回显、草稿保留三组检查均通过。Chrome 视口 320–1024px，检查了明暗主题。验证范围为设计稿。

   - 按用户澄清调整单选和多选，复跑 `node .superpowers/preview-ask/verify.mjs`。320–1024px 的六个视口均通过布局检查，每个选项独占一行，输入框在最后一项下方展开。
14. **文件预览与问题卡片自由输入（2026-12-06，设计已通过）**
   - `Markdown.tsx` 和 `RailCards.tsx` 通过 `FilePreviewContext` 打开同一个 `FilePreviewPane`。支持本地文件链接、相对路径、`:行号` 和 `#L行号`。Markdown 可切换源码，文档内相对链接以该文档所在目录为基准。窄窗或展开时保留会话组件，Esc 先恢复分栏或关闭预览。
   - `previewFile` 经 preload 和主进程 IPC 白名单转发，`src/main/file-preview.ts` 从会话目录解析路径，校验真实路径和敏感目录。UTF-8 文本、源码和 Markdown 上限 1 MiB，PNG、JPEG、WebP、GIF、BMP 上限 5 MiB。读取失败显示原因，可返回文件列表。
   - `AskCard.tsx` 单选、多选的每个选项各占一行。选中最后一项「其他，自己输入」可输入多行文字，空白禁止提交，切回固定项保留草稿。复用原有 `answerAsk`、延迟发送与取消流程。已答卡片回显实际内容。
   - 用 Vite 预览页的真实 React 组件和模拟 API 跑 `node .superpowers/preview-ask/check-app.mjs`，1440px 深色和 900px 浅色均通过。主进程读取用临时目录测试，覆盖了目录穿越、junction、敏感路径、过大文件、二进制文件和无效 UTF-8。
   - 首轮回归发现两个插件菜单测试把文件预览按钮也匹配进来，改用完整菜单名称定位。设置 `AGY_PRIVATE_PLUGINS=private-plugins` 后重跑 `npm test -- --maxWorkers=4`，127 个文件、1442 个测试通过。`npm run typecheck`、私有插件 `tsc -p private-plugins/tsconfig.json --noEmit`、`git diff --check` 均退出 0。`npm run lint` 为 0 错误、55 个既有警告，均在 `.superpowers/` 草稿脚本里。

15. **会话左侧进度条设计稿（2026-12-06）**：本地预览在 `.superpowers/turn-navigation/design.html`（Git 忽略）。每轮提问对应一条短横线，滚动时高亮当前轮次，悬停显示提问和回复摘要，点击刻度或摘要跳到该轮开头。书签仅在预览中临时保存。运行 `node .superpowers/turn-navigation/verify.mjs`，Chrome 下 1024px 和 375px 的预览、书签、点击、键盘、回到底部、滚动跟随及布局检查通过，320px 的触控跳转、减少动态效果及布局检查通过。

   - 按用户两张截图修订。鼠标模式下刻度中心距从 24px 缩至 15px，静止时统一长 9px，当前位置仅用亮度区分。悬停时从指向位置向两侧按 39、30、21、15、9px 逐级收短，移开恢复等长。用 8 轮示例重跑上述脚本，1024px 和 375px 下已实测间距、逐条宽度、移动和复位，原有交互及 320px 触控检查通过。

16. **会话左侧进度条（2026-12-06，第二版已确认）**
   - `Chat.tsx` 以用户消息为定位点。`TurnNavigation.tsx` 在会话区左侧显示每轮刻度，鼠标模式下中心距 15px，静止时等长 9px，当前轮次更亮。悬停或键盘聚焦时按距离逐级伸展，显示已解析的提问和该轮最后一段可见回复摘要。点击刻度或摘要跳转，支持方向键、Home、End、Enter 和 Esc。书签按会话保存在当前窗口的 sessionStorage，只存轮次序号。
   - 长会话可独立滚动刻度列表。跳转短尾轮次时临时补足列高，返回底部、发送新消息或切换会话时恢复。查看历史时暂停自动跟随，继续使用原有的新消息提示和回到底部按钮。
   - 新增 `test/renderer/turn-navigation.test.tsx`。首次全量测试发现书签标记用了不符合主题约束的背景色，改用 `--accent-strong`。导航、主题、滚动与动效 4 个文件共 38 个测试通过。`npm run typecheck`、私有插件类型检查、`git diff --check` 均退出 0。`npm run lint` 为 0 错误，55 个既有警告。
   - 用 Vite 预览页的真实 React 组件和模拟 API 跑 `node .superpowers/turn-navigation/check-app.mjs`，1440px 深色及 900px 浅色均通过。用 69 轮数据验证刻度尺寸、摘要和书签、首尾及中间轮次定位、查看历史时追加回复、恢复跟随、长列表和键盘跳转。另跑 `node .superpowers/preview-ask/check-app.mjs`，前两项功能的两种窗口回归均通过。

   - 修复主题约束后，设置 `AGY_PRIVATE_PLUGINS=private-plugins` 运行 `npm test -- --maxWorkers=4`，128 个文件、1446 个测试通过。
   - 随后按用户反馈将刻度列表上限改为可见对话区高度的 50%，向下取整到完整刻度。滚轮只移动列表，移开鼠标或调整窗口时让当前刻度回到可见区域。重新跑导航、主题、滚动、动效 38 个测试及类型检查和相关文件 ESLint，均通过。重跑上述 69 轮 Chrome 验证，深浅主题均验证了滚轮在边界不带动正文，705px 和 475px 高的对话区分别显示 345px 和 225px 高的刻度列表。

17. **启动开发版（2026-12-06）**：按用户要求设置 `AGY_PRIVATE_PLUGINS=private-plugins` 并运行 `npm run dev`。窗口标题为 Antigravity Desktop，进程响应正常，日志显示 `[dev] window.agy = object:52`。留给用户操作，未代发提问。

18. **当前会话产物预览与开发版报错（2026-12-06）**：此前只允许工作区 cwd，且通用敏感路径规则拦截整个 `.gemini`。主进程现额外识别已加载会话在 `antigravity-cli` 或 `antigravity` 下的 `brain/<会话 UUID>`，按真实路径复核，排除隐藏目录和跨会话跳转。未改变 agy 工具审批规则。用截图中的文件调用预览函数，只输出结果类型，同一会话为 text，换会话为 denied。文件预览、敏感路径和 IPC 共 38 个测试通过，类型检查和改动文件 ESLint 通过。
   - 改中文提示时漏写逗号，03:09:20 开发窗口显示 Vite 解析错误。补上逗号后，运行中的 Vite 返回 HTTP 200，`npm run typecheck:web` 和 Prettier 检查通过。只读检查原窗口，能识别会话界面，未检出错误浮层。未重启、未操作当前会话。

19. **会话表格里的 Markdown 链接和换行（2026-12-06）**：用含空格的中文文件夹名复现，原解析器把链接留作文本，且默认转义 HTML。`Markdown.tsx` 在 GFM 后使用 `remark-local-links.ts`，只为未识别的本地盘符链接恢复链接节点，纯 `<br>`、`<br/>` 转为换行。保留代码、已解析链接和其他原始 HTML 的原有处理，点击仍走现有预览流程。先在隔离副本验证，再热更新。会话、预览、链接及相关回归共 4 个测试文件、25 个测试通过，类型检查、相关 ESLint 和差异检查通过。在用户当前开发版窗口只读确认 17 个文档链接和 3 个图片链接，未检出残留链接语法或换行标签。未点击用户文件。

20. **会话文档预览（2026-12-06）**：沿用既有右侧栏、展开、滚动和 Esc。PDF 直接读取，DOC/DOCX、XLS/XLSX、PPT/PPTX、RTF、ODT/ODS/ODP 用本机 LibreOffice 转 PDF。主进程只把已通过现有路径、句柄和大小检查的字节写入独立临时目录，使用单独的配置禁用宏，转换后清理。原件和 PDF 各限 25 MiB，最多 5000 页，同时最多两次转换，单次超时 45 秒。渲染端按需加载 PDF.js 和本地 worker，绘制视口附近页面，回收远处位图。未放宽文件访问范围。
   - 使用生成的中文样本，在独立 Electron 窗口中用模拟会话、真实 preload 和预览处理函数检查 11 种格式的首尾页、展开和返回。另测 40 页滚动、位图释放、损坏及加密 PDF 提示。未读取用户办公文档，未消耗 agy 额度。
   - 含私有插件的全量测试 130 个文件、1467 项通过。随后新增两项渲染测试，预览相关 4 个文件、25 项通过。类型检查、相关 ESLint、差异检查和独立输出目录的生产构建通过。已有 Vite 配置和 React act 警告。

21. **开发版预览生效验证（2026-12-06）**：旧窗口主进程构建于 03:03，缺少 03:27 加入的文档转换逻辑。确认会话空闲后正常退出，用原私有插件设置重新运行 `npm run dev`，恢复托盘驻留。03:36 生成的主进程包含 `previewDocument`。重新加载原会话，点击用户截图对应的 DOCX 链接，右栏显示第 1、2 页，加载和错误提示消失。未发送新提问。

22. **本地合并与 Windows 1.1.0 更新（2026-12-06）**：用户确认后，提交会话预览、导航、自填答案及相关测试，`main` 从 `4de1a1d` 快进到 `integration` 的 `e3480b0`。未推送。插件仓库仍为 `6f76703`。打包配置额外排除根目录的 TypeScript 编译缓存。
   - 启用私有插件，全量 Vitest 131 个文件、1469 项全部通过。主项目和插件类型检查通过，ESLint 排除本地临时目录 `.superpowers` 后退出 0，`git diff --cached --check` 通过。
   - `AGY_PRIVATE_PLUGINS=private-plugins` 下运行 `npm run build:win -- --publish never` 成功。生成未签名的 `dist/antigravity-desktop-1.1.0-setup.exe`，121449577 字节，SHA-256 为 `0E3626A708F966BFD4D968AA485974D6768075F47C606B074CD19E691C593910`。检查归档内包含预览处理、PDF worker、导航和私有插件，MCP 宿主在解包资源目录。
   - 按当前用户覆盖安装 1.0.0，NSIS 退出 0。注册表为 1.1.0，安装目录的 app.asar 与构建产物 SHA-256 一致。核实桌面快捷方式指向新版程序并从该路径启动，窗口加载安装目录内的页面，历史会话和插件菜单可见。未发送提问。

23. **目录浏览和会话菜单（2026-12-06）**。用户确认左键在应用内浏览目录，右键弹出菜单，所有项目的置顶会话集中显示在侧栏顶部。
   - 主进程用文件系统信息识别文件和目录。预览栏支持进入子目录、打开文件、返回上级。在会话链接、文件列表和预览栏右键可复制路径或调用资源管理器。目录直接打开，文件只选中。操作前重新校验当前工作区和本会话产物的访问范围。
   - 归档菜单原先被通用菜单的底部定位规则压缩。会话与文件菜单现共用定位和键盘逻辑。重命名和置顶顺序保存在本机，搜索和标题栏使用新名字。取消置顶恢复原分组。
   - 启用私有插件的 Vitest 全量通过（131 个文件，1477 项）。主项目和插件类型检查、ESLint（排除临时目录）、生产构建及差异检查通过。Chromium 预览页验证了小窗口下的归档按钮、跨项目置顶和刷新、重命名、左右键与目录导航。实测反馈中的目录可列出 11 项，资源管理器调用使用模拟接口验证。

24. **本地合并与 Windows 1.2.0 更新（2026-12-06）**。按用户要求提交第 23 条，`main` 从 `b4ae966` 快进到 `integration` 的 `56beed8`。私有插件沿用 `6f76703`，未向远端发布。
   - 主项目及插件类型检查、ESLint（排除本地临时目录）、差异检查通过。首次与打包并行时一项 Git 测试超时，单独复测通过。沿用默认超时、4 个 worker 全量复跑通过，131 个文件共 1477 项。
   - 启用私有插件执行 `npm run build:win -- --publish never`，生成未签名的 `dist/antigravity-desktop-1.2.0-setup.exe`，121451315 字节，SHA-256 为 `782D0B4C487FA0269956AA459354C5AB2C53A677EDA375561069ABF86A9C26A5`。
   - 确认客户端未运行后，在当前用户下覆盖安装 1.1.0，NSIS 退出 0。注册表和应用文件版本均为 1.2.0，安装目录的 app.asar 与构建产物 SHA-256 一致。包内已核对路径操作接口、目录、侧栏偏好和 Gemini 插件。通过桌面快捷方式启动，安装版窗口响应正常，未发送提问。

25. **技能、MCP 和插件的统一入口准备（2026-12-06）**。用户选定先做统一入口、查看与搜索，保留桌面插件开关。[设置 → 扩展交互稿](spec/extensions-preview.html) 使用项目样式和示例数据，直接在浏览器打开。三个标签独立搜索，技能可筛选来源、展开详情。Chromium 深浅主题均验证了 9 项技能、切换标签、清空筛选、键盘操作、模拟插件开关及 970 / 640 / 390 px 面板宽度。
   - 用指定路径的 agy 1.5.25 在应用的 `agy-home` 目录执行只读清单命令。`/skills` 返回 9 项（8 内置、1 自定义，0 回合），`mcp list` 没有用户服务，`plugin list --json` 返回空数组。宿主注入的 `agyhost` 和构建时加入的桌面插件不在这两份 CLI 清单里。
   - 已复现技能丢项。仓库 `skills.json` 的 `command.data.skills` 有 8 项，旧 `parseSkills(response)` 按空行拆出 2 项。优先使用结构化记录，保留内置标记、调用权限和路径，旧文本按带制表符的记录头兼容。
   - 用隔离的临时用户目录和虚构数据验证了非空输出。`mcp list` 返回 NAME / TYPE / STATUS / COMMAND/URL，最后一列可含敏感参数，主进程仅提取前三列，失败时也不转发原文。`plugin list --json` 提供 name、enabled、version、path。启用状态以 CLI 为准，配置清单不代表实时连接。没有修改真实 agy 配置。

26. **设置 → 扩展首期实现（2026-12-06）**。用户已确认交互稿。原「插件」导航改为「扩展」，技能从「agy 配置」迁入。三个标签保留各自的搜索词，技能可筛选来源并展开原始说明、调用方式和路径。区分内置 MCP 与 agy 服务、桌面插件与 agy 插件，保留桌面插件总开关、自定义设置和 `openSettings()` 直达插件标签。说明见 [插件文档](plugins.md)。
   - 主进程仅使用固定清单命令，MCP 命令行和 URL 不进入缓存或渲染层。失败与空清单分开，读取本地清单不会改变登录状态。实机只读查询有一次返回 8 项技能，随后返回 9 项，两次解析数量均与原始记录一致。隔离目录 3 个模拟 MCP、2 个模拟 agy 插件均正确解析，模拟密钥未出现在结果中。
   - 首轮全量只有导航图标断言仍使用旧入口，更新为校验扩展入口的拼图图标后，启用私有插件执行 `npm test -- --maxWorkers=4 --no-color`，131 个文件、1485 项全部通过。主项目和私有插件类型检查、ESLint（排除 .superpowers）、生产构建通过。Vite 仍提示未来原生配置加载器的兼容性问题。
   - Chromium 中用真实 React 预览页和替身 API 检查了中英文、深浅主题、900 px 窗口、空清单与非空搜索、键盘切换、搜索词保留。未重启或覆盖安装桌面应用，未发起模型回合。

27. **通用外部 MCP 缺口复核（2026-12-06）**。详见[复核记录](spec/2026-12-06-generic-mcp-review.md)。15 个相关测试文件、253 项通过。额外模拟复现了跨目标记忆、缺少允许选项时仍写入许可、审批缺参数、历史原样显示模拟密钥和大输出等问题。未改产品代码，未发起模型回合。

28. **通用 MCP 第一期审批和授权（2026-12-06）**。用户确认审批卡片稿，选择完全权限下继续自动允许。普通模式外部 MCP 按次审批，主进程不接受强制记住。仅确实选择了 allow_once 才能形成许可，缺少选项时界面和协议一致返回取消。检查嵌套敏感路径。宿主插件工具按会话核对启用状态，已启用插件的完整卡片输入保持不变。
   - 外部 MCP 的审批和工具事件在进入渲染进程前处理输入。显示目标、操作及脱敏参数，标记冲突与截断，系统通知只带工具名。处理范围与限制见 [插件文档](plugins.md)。
   - 使用第 27 条的模拟 ACP 脚本复测，换站并重载后重新询问，缺少允许选项时协议和界面均为 cancelled，后续请求未继承许可。用 Chromium 预览页验证了深浅主题、900 px 窗口、键盘展开、允许和拒绝。没有发起真实模型回合、写入 agy 配置或更新安装版。
   - 启用私有插件运行 `npm test -- --maxWorkers=4 --no-color`，132 个文件、1500 项通过。主项目和私有插件类型检查、ESLint（排除 .superpowers）、生产构建、差异检查通过。仍有此前 Vite 配置兼容提醒。

29. **通用 MCP 第二期工具结果与托盘停止（2026-12-06）**。用户确认交互稿后接入。主进程为外部工具结果设置单条和会话累计限额，覆盖历史重放，遮盖常见凭据。兼容直接与嵌套图片块，资源链接只显示文本。时间线支持缩略图放大、长文本展开和复制、运行 30 秒及 120 秒提示。限额详见[插件文档](plugins.md)。
   - 托盘右键按运行回合选择，单个直接显示项目与短 ID，多个使用子菜单。绑定打开菜单时的回合，过期回调不会取消新回合。复用原有取消流程，明确显示已请求停止。
   - Chromium 以模拟事件验证正式 React 界面深浅主题、900 px 窄窗口、键盘放大、Esc 关闭与焦点恢复、长输出展开和复制。隔离 Electron 原生菜单验证单个目标、子菜单和已请求停止的禁用状态。未操作真实系统托盘，未启动外部服务或真实模型回合，未写 agy 配置或更新安装版。
   - 启用私有插件运行 `npm test -- --maxWorkers=4 --no-color`，134 个文件、1,512 项通过。主项目与私有插件类型检查、ESLint（排除 .superpowers）、生产构建及差异检查通过。保留此前 Vite 配置兼容提醒。

30. **通用 MCP 第三期应用托管与会话挂载（2026-12-06）**。用户确认管理页和会话开关稿。设置 → 扩展 → MCP 增加应用托管分组，支持搜索、新增、管理、启用和删除。保存默认关闭。主进程用系统对话框确认启动，启用和挂载时重新核对 agy 清单，保留宿主命名空间。环境变量只填名称。配置与会话选择合并为一个加密快照，避免跨文件更新不一致。详见[使用说明](plugins.md)。
   - 新会话默认值与旧会话选择分离。ACP 新建和加载时追加已获授权的服务，保留 agyhost。菜单区分已提交、未挂载、等待应用和失败。重载前保存对话以便失败恢复，忙时的变更合并到回合结束后，先重载再处理队列。撤销全局授权后不因会话卸载失败恢复授权。
   - 隔离的 Electron safeStorage 验证加密写入和读回。模拟 ACP 和 React 的 7 个文件、110 项针对性测试通过。Chromium 预览验证深浅主题、900 px 窄窗口、添加、切换、管理、删除确认、Esc 与会话菜单。未启动真实外部 MCP 服务或发起模型回合，未改 agy 全局配置或安装版。
   - 启用私有插件运行 `npm test -- --maxWorkers=4 --no-color`，最终 136 个文件、1,534 项全部通过。主项目与私有插件类型检查、ESLint（排除 .superpowers）、生产构建和差异检查通过。仍有此前 Vite 配置加载兼容提醒。

31. **MCP 开源项目交叉复核（2026-12-06）**。对照 AgyMobile、Zed、VS Code、Gemini CLI、OpenCode 及 Antigravity、ACP、MCP 官方文档，见[三期交叉验证](spec/2026-12-06-generic-mcp-review.md#三期实现后的交叉验证)。保留三标签和应用独立管理。6 个相关测试文件、97 项通过。额外用模拟 ACP 复现停止后迟到的请求仍获批、全局撤销失败后仍可发送、关闭选择落盘失败后恢复旧配置、缺变量阻断新会话。只更新文档，未改产品代码，未发真实模型请求。

32. **MCP 交叉复核修复（2026-12-06）**。停止后拒绝迟到的审批和宿主交互。停用、编辑、删除及会话内关闭时撤销旧挂载，失败时仅暂停受影响会话的发送及续队，支持在原菜单重试。关闭选择先持久化，加密中断时保留原密文并记录拒绝摘要。可选服务预检失败时逐项跳过并解释原因。按实际项目查重，按 ACP 的加载能力约束重载和历史会话入口。详见[修复与验证](spec/2026-12-06-generic-mcp-review.md#修复与验证)和[使用说明](plugins.md)。
   - 修复前新增断言出现 11 项失败，第一批修复后 3 个文件、57 项通过。用隔离用户目录和真实 agy 1.5.25 清单命令复现工作区声明漏报。补充检查工作区服务名后，通过两个隔离项目切换验证同名拦截。Electron safeStorage 通过模拟加密中断、关闭后冷启动验证。Chromium 深浅主题验证卸载重试、禁用项与菜单宽度。未启动真实外部服务、发送模型请求、修改 agy 全局配置或更新安装版。
   - 启用私有插件执行 `npm test -- --maxWorkers=4 --no-color`，最终 136 个文件、1,553 项全部通过。主项目与私有插件类型检查、ESLint（排除 .superpowers）、本轮 TypeScript 文件格式检查、生产构建与差异检查通过。保留原有 Vite 配置加载兼容提示和测试时出现的 Git 换行符提醒。

33. **扩展管理六阶段（2026-12-06）**。用户已确认[管理交互稿](spec/extensions-management-preview.html)及验证用量。操作说明见[扩展与插件](plugins.md)，历史对照见[外部 MCP 复核](spec/2026-12-06-generic-mcp-review.md)。
   1. **兼容与权限**。区分应用托管服务、agy 配置、agy 原生插件与桌面构建插件。应用通过 MCP SDK 与版本适配层处理旧版初始化及 2026-07-28 发现。普通权限逐次处理收到的请求，完全权限保留自动允许。
   2. **agy 插件**。使用官方 CLI 校验、安装、导入、启停和卸载，限定目标、防止选项注入，系统确认后操作，清单显示随附组件。隔离用户目录中用本地样例验证校验、安装、列表、停用、启用、卸载，最终清单为空。探测帮助时发现当前 CLI 会把 `plugin uninstall --help` 的选项当成目标并报告成功，探测前后清单均为空。避免用变更子命令读取帮助。
   3. **技能**。按个人、项目、内置及插件来源合并目录和 agy 清单。支持 YAML 校验、创建、导入、正文和附件查看、版本冲突检查、停用恢复、回收站移除和插入草稿。工具记录按读取路径提供证据。
   4. **远程服务与诊断**。stdio 及 Streamable HTTP 走独立转发，支持无认证、环境变量 Bearer、OAuth 授权及本机加密存储。工具清单过滤及调用拦截同时生效。支持资源、模板、提示词和诊断。用模拟授权端、正式 SDK 和真实回环监听验证 PKCE、授权回调、静默复用、删除授权，用本机 HTTP 验证 Bearer 和新版发现请求。
   5. **会话生命周期**。在 agy 1.5.25 上复现只加载会话仍会尝试使用旧工具。变更前预检，关闭原工作进程再恢复历史。每个会话、服务独立授权，撤销期间再次校验权限。取消单次调用不影响同服务其他请求。重载失败时阻止向已关闭的工作进程发送。
   6. **验证**。使用隔离项目共 8 个真实模型回合，含复现、对照和两次正式 SessionManager 联调。最后一次输出 `ticket true skill true approvals 1`、`absent true calls 1 exited true approvals 1`，测试处理器只批准样例工具。正式 Electron 构建使用临时 userData、受限的样例确认替身，实测三个标签、真实技能和插件清单、preload、IPC、safeStorage、stdio 诊断与禁用。Chrome 预览验证中文界面控件及亮暗布局。带私有插件的 `npm test -- --maxWorkers=4 --no-color` 输出 `Test Files 138 passed (138)`、`Tests 1579 passed (1579)`。主项目及私有插件类型检查、ESLint（排除 .superpowers 本地工具）、生产构建、差异空白检查通过。

34. **Windows 1.3.0 扩展兼容与安装验收（2026-12-06）**。用户同意升级本机。新增[验收记录](extensions-1.3.0-acceptance.md)。
   - 实测官方市场插件、Claude 格式样包、Microsoft Learn 远程 MCP 和 Cloudflare 的公开授权发现。修正插件技能内部目录误报、非拉丁字符清单过滤、HTTPS 大小写校验、资源地址脱敏后无法读取和 OAuth 客户端绑定保留。客户端版本随应用版本更新。补测 OAuth 动态注册、两轮刷新令牌轮换及清除。
   - 发布版复现 agy 重载后立即停止可能漏收通知。对未结束的原回合有限重试，自动测试覆盖后续回合隔离。修复后在最终包和本机安装版各验证一次，隐藏窗口时触发托盘停止均得到 `cancelled`。
   - 带私有插件的完整回归为 138 个文件、1,582 项通过。主项目与私有插件类型检查、ESLint、Prettier、生产构建及差异检查通过。隔离安装、升级、启动和卸载通过。正式安装器升级本机成功，注册版本 1.3.0，安装目录 77 个文件与正式包逐一一致。保留 1.2.0 旧包。

35. **集成终端与应用预览（2026-12-06）**。按[原稿](spec/terminal-browser-preview.html)接入底部终端、右侧浏览器和 9 个会话开发工具。随后用户要求停止底部方案，终端与应用预览改用右侧标签页，不做分屏。[精简版交互稿](spec/terminal-browser-tabs-preview.html)将每个终端和应用预览放在同一排，支持 × 独立关闭、＋ 新建，其他操作归入更多菜单。已用 Chromium 检查 1280、900、730、390 宽度、关闭前后台标签、运行中确认、关闭末页收起、重新打开、键盘切换和元素引用。
    - 每会话独立的 node-pty + xterm.js，支持 PowerShell、CMD、检测到的 Git Bash。收起保留进程，退出后可重启。模型只能在有效回合调用开发工具，Plan 禁用，普通模式读取终端、输入命令和访问本地页面前确认。启动项目配置单独确认。
    - 读取项目的 `.agy/launch.json`，不存在时尝试 `.claude/launch.json`，支持 `configurations` 下的 `name`、`runtimeExecutable`、`runtimeArgs`、`cwd`、`port`、`autoVerify`，也可手动输入服务命令。预览采用独立临时分区，默认仅本地，外部 HTTPS 站点按来源确认。自动验证在页面加载和模型回合结束时检查 HTTP 状态、可见文字和控制台错误，不会自动发送截图。截图进入草稿后可附文字，未做图片绘制工具。
    - 首版实测 Windows x64 开发版与隔离的 electron-builder --dir 目录，真实 PowerShell 命令写文件、npm run dev 服务启停、页面隔离、截图草稿、真实 agy dev_list 返回 local。另用 Electron 测了三种 shell、选元素和关闭服务。首版 npm run typecheck 通过，全量测试 140 个文件、1600 项通过。未制作新版安装器，未覆盖本机 1.3.0。

36. **Windows 本地 P0 / P1**。用户排除 Side Chat、SSH 远控、企业能力与跨平台。[右侧动态标签页交互稿](spec/p0-p1-workspace-preview.html) 中的后台任务已按两轮意见精简，默认每行只有状态、名称、用时，点开单项显示日志和一个操作菜单。浏览器脚本验证九个面板、折叠零按钮、展开一个按钮、停止与重试。
    - 主进程已实现多页预览、同源本地页面交互、自动探测启动脚本和空闲端口、带版本校验的文本保存，保留 BOM 及 CRLF。隔离 Electron 实测三种终端、启动与停止服务、页面检查和切换、跨站请求拦截。
    - 本地工作服务支持同一项目的子会话、消息、一次性与 Cron 调度、审查报告和 PR 状态。定时执行依赖应用运行，按需补跑七天内错过的一次，启用需确认。真实 agy 在独立仓库完成两个并行子会话及一次性任务。代码审查改为由宿主筛选 Git 变更片段，使用计划模式和专属报告工具，真实回合收到结构化报告。单次最多提供 48000 字符的完整文本块，跳过敏感文件、二进制和超出上限的块。
    - PR 修复和归档仅在当前应用进程内按会话开启。GitHub 自动合并需独立确认并指定提交。通过替代 gh 执行器验证绑定和命令参数，没有对真实仓库开启自动化或执行合并。
    - 当前开发源码通过类型检查、私有插件类型检查、ESLint、git diff --check 及全量 141 个测试文件、1609 项测试。交互稿在 540、730、1024 和 1440 像素宽度下通过键盘展开及单项切换检查。未更新安装版。

37. **已接入用户确认的精简版工作区**。每个会话独立保存右侧标签，工具按钮收起后保留终端进程与网页。标签可单独关闭、切换、键盘导航和横向滚动，支持拖动面板宽度。加号菜单提供已检测到的终端、预览、打开文件、差异、计划、后台任务、并行协作、定时任务、代码审查与 PR。任务列表常态仅状态、名称和用时，展开单项才出现日志和操作菜单。
    - 本地应用预览支持多个网页、启动配置与自定义命令、控制台、选元素、截图画框和附说明后加入草稿。文件可手动或自动保存，外部修改时保留编辑草稿并提示冲突。未保存草稿仅保留在当前应用进程内。
    - 真实 Electron 和隔离 agy 从界面并行发起两个子任务并收到对应输出。独立审查识别样例仓库 sum.js 第 1 行的加减法错误，已测试忽略发现。定时任务默认停用，执行时依赖应用运行。真实 GitHub 写入和合并未执行，PR 绑定与参数由模拟执行器覆盖。
    - 私有插件构建、主进程和网页类型检查、ESLint、git diff --check 完成，全量 142 个文件、1612 项测试通过。Windows x64 electron-builder --dir 产物在隔离 userData 下复测双终端关闭确认与取消、预览多标签、截图批注、后台停止、编辑手动与自动保存、外部文件冲突、停用状态的定时任务。未制作新版安装器或覆盖已安装版本。

38. **Windows 1.4.0 发布与本机升级**。将根清单和锁文件的应用版本改为 1.4.0。使用私有插件配置运行 `npm run build:win`，构建成功。全量 142 个测试文件、1612 项测试通过。
    - 正式安装包 `dist/antigravity-desktop-1.4.0-setup.exe`，127,807,880 字节。SHA-256 为 `808AAE4D6A30246CA340CCD8FCA9C8C192D0D37457169ED19D1CF777A406A140`。核对了 latest.yml 的版本、大小和 SHA-512，已生成 blockmap。未配置代码签名，安装包为 NotSigned。
    - 7-Zip 读取内嵌归档时提示尾部存在安装器数据，解出 254 个应用文件，逐个与构建目录比对 SHA-256 一致。ASAR 根目录与版本正确，MCP 脚本和 ConPTY 依赖已包含。使用独立数据目录启动解出的程序，检查插件清单、CMD 写文件、调度初始状态。
    - 正式 NSIS 安装器从 1.3.0 升级至 1.4.0，退出码 0。注册项及可执行文件均为 1.4.0，安装目录 254 个应用文件与构建结果逐个核对一致，另外包含卸载器。桌面和开始菜单快捷方式均指向本机安装目录。
    - 直接从安装目录启动，使用隔离 userData 和测试项目。通过多终端交互、取消和确认关闭、启动本地预览服务、截图批注进入草稿、后台任务展开和停止、网页多标签切换、收起保活、编辑草稿与手动保存、自动保存及磁盘冲突保护、停用状态的定时任务保存、两个真实并行任务和独立审查。审查发现 sum.js 第 1 行错误并验证忽略操作。未对真实 GitHub 仓库执行写入或合并。
    - 1.3.0 回退包 SHA-256 为 `143A5CE018A3448B49905997DD8707FF234423BF85A428EF2FF6F4BD68FE652B`，升级前后与清理后均一致，未实际降级。其余旧安装器和 blockmap 保留。直接递归删除被自动审批拦截，改用 Windows 回收站。将本轮和工作区前期联调的 17 个样例目录、3 个构建及测试目录和 51 个临时文件（合计 2,312,661,249 字节）移入回收站，复核原路径已清空。未清空回收站。

39. **Windows 1.4.1 技能列表修复和安装验收**。只读内置技能的名称校验允许下划线，保留调用时的原名。个人技能仍按原规则校验。将 agy 在 `.gemini/skills` 下报告的直接符号链接匹配到已扫描的个人技能，合并列表并保留双路径搜索和原管理入口。独立同名目录仍分开，未修改技能文件或链接。
    - 新增 3 项回归测试，相关 24 项通过。首轮全量有一项 Git 测试超时，保持原超时设置重跑 `npm test -- --maxWorkers=4 --no-color`，142 个文件、1615 项全部通过。
    - Windows x64 安装包 `dist/antigravity-desktop-1.4.1-setup.exe`，127,808,164 字节，SHA-256 为 `79BC49FD77AE663F8CEB02D43D9B3F8A8D1B45E80B2B32D33E0BBEB186784A28`。已核对 latest.yml、SHA-512 与 blockmap。安装包未签名。用户同意关闭窗口后运行安装器，退出码 0，注册表及文件版本均为 1.4.1，254 个应用文件逐个比对 SHA-256 一致。
    - 构建版和安装版均用独立用户数据目录及真实 agy 验证。18 个内置技能中格式异常 0 项，5 个此前误报的技能均有说明、可读正文，agent-reach 只出现一次。已重新打开正常应用窗口，将 447,105,118 字节验收临时文件移到回收站，复核 1.4.1 和 1.4.0 安装包哈希。

40. **Windows 1.5.0 技能管理和调用**。按用户确认的 `docs/spec/skill-library-preview.html` 接入。技能分来源，内置技能提供中文摘要。共享技能合并链接、只读可调用，内部技能默认折叠。分开处理斜杠命令和自动调用，优先用 ACP 原生命令，缺失时可按目录读取内置说明与配套文本。
    - 新增定时任务确认、当前会话的 Swarm 概览和面板入口、本地 HTML 隔离预览及 MCP Apps 内联视图。真实模型验证 agent-reach、示例 MCP Apps 和交互卡片。首次打包实测发现流式输出导致组件收起，增加回归测试，修复后重新打包验证通过。完整范围与限制见 `docs/skills-1.5.0-acceptance.md`。
    - `npm run build:win` 含两端类型检查，变更代码 ESLint、Prettier 通过。`node node_modules/vitest/vitest.mjs run --maxWorkers=4 --no-color` 最终 146 个文件、1,627 项通过。打包应用连接 agy 1.5.25 验证 19 个条目、搜索、折叠、草稿、交互点击和看板跳转。
    - Windows x64 未签名安装包 `dist/antigravity-desktop-1.5.0-setup.exe`，127,907,919 字节，SHA-256 为 `EBB9ACFDF5D19B7B97430C4C8333B60A4004B2D9F6FC3C1D42C7C60A63EF04BE`。核对 latest.yml 与 SHA-512，确认 blockmap 非空，复核 1.4.1 回退包。17 个临时目录共 513,554,400 字节已移到回收站，保留截图、日志及安装包。

41. **Windows 1.5.1 技能宿主补齐**。根据用户对第一稿一致性的反馈，改用实际桌面组件样式预览，经确认接入会话整理、右侧协作截图时间线、MCP 应用全页与辅助面板、可移除的上下文。离线提供生成式组件所需的 Tailwind。
    - agy 1.5.25 的 GetConversation 实测 HTTP 404，改用本机持久化会话标记与官方 CLI 精确清理预演。真实模型完成测试会话整理，随后触发个人额度限制。未删除真实会话。官方服务差异及测试范围见 `docs/skills-1.5.1-acceptance.md`。
    - 最终 `npm run build:win` 成功，全量 Vitest 146 个文件、1,637 项通过，变更代码 ESLint、Prettier、git diff --check 通过。隔离打包版重新读取会话并编辑搜索、启动和关闭 MCP 应用、验证引用移除及离线组件样式。模拟数据驱动实际协作面板完成缩略图、切换和放大验证。
    - 1.5.1 未签名安装包 127,989,841 字节，SHA-256 为 `F72F235ED822E1E0A104E12F575283ABFA5EBA12A3ED91D841675217850E9315`，核对更新元数据及旧包哈希。已移到回收站 472,867,274 字节验收目录，保留截图和日志。

42. **1.5.1 本机安装验收**。按用户要求从 1.4.1 升级。核对安装包 SHA-256、更新清单 SHA-512 和两个旧包。确认托盘没有运行中的回合后正常退出，旧进程数归零。NSIS 退出码 0，注册表版本 1.5.1，安装目录文件版本 1.5.1.0。
    - 使用已安装程序及独立用户目录验收，技能共 19 项，共享技能 agent-reach 只出现一次，内部组默认折叠，搜索 swarm_monitor 自动展开且仅匹配一项。测试配置目录已移入回收站，保留 1.5.0 和 1.4.1 回退包。按原用户配置重新启动正常窗口，窗口响应正常，已启动 agy 子进程。未发起真实模型回合。

43. 桌面正式入口与离线原型共用 WorkspaceDesign。桌面默认启用蓝紫星空稿，原型保留九版对照。首页用量卡、队列跳转条和工具标签沿用已确认的交互。提交分支通过 Electron 构建与 1,425 项测试。真实 Electron 窗口实测三种窗口宽度、命令面板键盘操作、设置页、浅色和高对比模式；离线原型实测长会话、35 条排队消息、任务状态、代码高亮和工具标签。

44. **四个主题和切换动画（12-17，设计稿和动画演示看过后通过，分支 `feat/four-themes`，待合并）**。
    - 主题由"风格 × 明暗"组成：星空 / 晨曦（`appearance.look: 'sky'`）、简约-深色 / 简约-浅色（`'plain'`）。明暗仍用原来的 `theme`，"跟随系统"改成单独开关。原"背景星空"开关去掉，旧设置里关掉星空的自动变成简约。
    - 样式在 `src/renderer/src/design/themes.css`，选择器 `settings/ThemePicker.tsx`，逻辑 `themes.ts`。星空的配色没有改。
    - 切换动画 `theme-switch.ts`（View Transitions）：星空和晨曦之间整屏一起变亮或变暗，没有方向，1.6 秒（用户看演示后选定；先做过的"从下往上拉幕布"和"地平线日出"两版因各处变化不同步被否）。中途选回原主题会倒放，快放完才保存。涉及简约的切换淡入淡出 0.22 秒。系统关闭动画效果时直接切换。
    - 窗口按钮区和启动底色跟随主题（`src/main/window-colors.ts`）。动画期间按钮底色临时透明，图标中途换色，其余时间用实色：透明底偶尔会有一帧不画图标（截图抓到过，实色底 7500 次没有）。
    - 验证：typecheck 通过，lint 0 错误。全量 1437 项，1434 通过、1 跳过、2 项是 `gh.test.ts` / `git-service.test.ts` 的 5 秒超时，这两个文件单独重跑全部通过。真实 Electron 窗口（隔离用户数据，未发消息）实测各种切换、中途反悔、连续快速点击，无报错；动画约 240 帧/秒，每次启动后第一次切到晨曦开头有一次约 0.09 秒停顿。会话、差异、终端、并行协作、定时任务、菜单在离线原型里按主题抽查。
    - 同一分支还有：`electron.vite.config.ts` 开发服务器固定 127.0.0.1。`localhost` 会绑定 `::1`，有些电脑会拦截 IPv6 回环，开发窗口就是空白的。
    - **审阅后修复（12-17）**：倒放写回前改主意会取消写回并正常结束，写回后再选会等写回落定再保存，最后一次选择总是生效；设置在开窗前读取，风格随页面地址传给渲染进程，首帧就是保存的主题；离线原型的 `matchMedia` 跟随所选主题，日夜动画不再退化成淡入淡出。测试净增 8 项。全量 1445 项，1440 通过、1 跳过、4 项是同样两个 git 测试文件的 5 秒超时，单独重跑 53 项全部通过。真实窗口按审阅步骤在 8 个时刻复测，最后一次选择都已保存。

## Current state
- **12-17：第 44 条在分支 `feat/four-themes`，未合并、未打包**。远端分支 `codex/desktop-1.5.1-context`（`adec9e3`，会话分叉、定时任务等）未合并，它也改了 `App.tsx`、`GeneralSection.tsx`、`app-settings.ts`，合并时要留意冲突。
- 正式桌面入口默认加载确认稿。交互测试使用隔离的用户数据目录。
- **源码、打包与本机安装版本均为 1.5.1**。已通过安装版技能管理验收。1.5.1、1.5.0 和 1.4.1 安装包均在 `dist/`。工作区和后台任务已接入安装版。定时执行、PR 修复、自动归档及自动合并不会默认开启。以下旧版本记录仅供追溯。
- **验证范围**。本机 agy 1.5.25、Windows x64、公开 MCP 和官方市场实测通过。第三方账户授权只走到公开授权入口，令牌交换、刷新和删除在可控测试服务验证。桌面插件按构建清单接入，agy 自行配置的服务只读。
- **2026-12-06 历史发行状态**。本机曾安装并启动 1.2.0，包含第 23 条的改动。以下为此前的状态记录。
- **2026-12-06 发行状态**：当前使用本机安装版 1.1.0。主仓库两条本地分支已合并，私有插件沿用原版本，未发布到远端。下方为此前各阶段记录。
- **2026-12-06**：当前开发窗口已加载新版主进程，文档预览和会话产物范围修复已生效。已验证工作区 DOCX，保留预览窗口。本机已安装 LibreOffice，发行包不自带转换器。Excel 按打印布局显示，复杂排版与原软件可能有差异。
- **2026-12-06**：Markdown 渲染修复在现有开发窗口已生效。未修改文件访问权限。
- **2026-12-06**：原开发版窗口的前端已恢复。主进程仍为启动时的代码，文件预览范围修复尚待重启生效。未放开任意路径。
- **2026-12-06**：会话进度条及长会话半高滚动已接入 `integration` 工作区，尚未提交。已确认开发版窗口和 preload 启动正常，实际会话交互待用户体验。
- **2026-12-06**：两项改动在 `integration` 工作区，尚未提交。验证使用 Vitest 和浏览器预览页，未启动真实 Electron 会话，未消耗 agy 额度。
- **2026-12-06**：接手时 `integration`（`a00e429`）比 `main`（`4de1a1d`）多一条文档提交，差异仅为 Next steps 第 8 条。两分支均已包含 Git、视觉改版、插件宿主、agy 兼容修复和界面打磨。以下为历史快照。
- **`main` = `integration`（12-05）**：界面小问题一批（Done so far 第 11 条）已快进合并进两者，未推送。合并后在主目录 `E:\demo-workspace` 带私有插件跑 `npx vitest run`：125 个文件 1436 个测试通过；`npm run typecheck` 退出码 0；`npm run lint` 0 个错误，55 个 prettier 警告全在 git 忽略的 `.superpowers/` 草稿脚本里（`cdp-eval.mjs`、`gallery/*.mjs`、`rename-probe.mjs`），不是产品代码。界面只在预览页看过，没在真 Electron 应用里看过。
- **分支 `agy-1525-compat`（12-05）**：见 Done so far 第 10 条，worktree 在 `E:\demo-workspace-wt\agy-1525-compat`，已快进合并进 `main`（`de61e18`），未推送。`integration` 还停在 `03afb33`，不含这两处修复。
- **分支 `plugin-host`（12-04）**：在 `redesign` 之上，插件宿主 Task 1–12 的代码和文档都已提交，未合并、未推送；本仓库自带的插件清单为空，开源构建里只多出设置 › 插件（空状态）、回复悬停工具条和选中文字右键菜单（复制）、文件卡片的 `⋯` 菜单（在文件管理器中显示）。`redesign` 也还没合并进 `main`（见 Next steps 第 4 条），合并顺序见执行记录 Ruling R1。
- **`main` 现在包含 M1、第 1 块、第 2 块（Git）**（第 2 块 12-01 合并，`block2` 分支已删）。2026-12-01 实测：`npx vitest run` → 77 个文件、809 个测试通过；`npm run typecheck` 退出码 0。工作区里除本次的文档改动外没有未提交的产品代码。
- 代码在 `main`（M1 和第 1 块已合并，代码结构如下；第 2 块新增 `src/main/git/` 和 `src/renderer/src/components/diff/`）。结构按计划的 File Structure：`src/shared`（types、paths、transcript reducer、ipc-contract）、`src/main`（agy 定位、JSON-RPC、ACP 客户端、宿主桥、权限、队列、SessionManager、入口）、`src/preload`、`src/renderer/src`（store + 组件 + styles.css）、`resources/agyhost-mcp.mjs`、`test/`（fixtures + `fake-agy.mjs` 替身）。
- 依赖版本跟模板走：Electron 44、React 19、Vite 8、Vitest 5（计划写的是 React 18，已记 Ruling）。
- fixture `test/fixtures/turn1-updates.json`：工具调用和 usage 是 Phase 1 抓包原文；agent 文本是把抓包里的 `fullText` 重新切成 14 块放在工具调用之后（抓包没保留逐块顺序）。细节见 `test/fixtures/extract-fixtures.py` 顶部说明。
- 计划外补充：HostEvent 新增 `turn_error`；SessionManager 新增 `queueList`、`handleBridgeCall`；`HostBridgeServer` 新增 `url` getter；QueuedPrompt / QueueOp / ManagerEvent 类型移到 `src/shared/types.ts`；主进程加了 IPC 发送方校验和 `will-navigate` 拦截；IPC 调用会等 agy 启动/重启完成。
- `src/main/index.ts`（Electron 胶水层）没有单元测试，只靠冒烟启动验证。
- 审查修复后新增的行为：已打开的会话在侧栏点击只切换、不重新加载；会话正在运行时主进程拒绝重新加载它；agy 退出后发的消息进队列；Restart 会把已打开的会话清空重载；去掉了默认菜单。
- **Task 12 真机验收做了 8 项里的 5 项**（3、4、5 因额度用完未测），详见 `docs/m1-acceptance.md`。

## Next steps
- 审阅并合并 `feat/four-themes`（第 44 条）；`codex/desktop-1.5.1-context` 也未合并，两者改了几个相同的文件。终端面板在所有主题下都是深色底，是否跟随浅色主题未定。
- 可运行 npm run dev 查看桌面实现；打开 docs/spec/client-prototype/index.html 可切换原版和视觉风格稿。
本机已升级并恢复正常窗口。对外发布前配置签名并重新校验。模型额度恢复后，补验真实协作、工作流和应用发起新会话。关注官方会话 HTTP 接口、远端看板及第三方服务的可用性，详见 1.5.1 验收文档。PR 对真实远端的写入验收需使用明确授权的测试仓库。Side Chat、SSH 远控、企业功能与跨平台不在本轮范围。

**1.3.0 后续**。实际使用指定的企业或个人 OAuth 服务时，由账号所有者完成登录与授权，核对服务端撤销。对外分发前如有签名证书，使用正式签名重新构建、校验和验收。下文为历史任务记录。

1.2.0 已合并并安装，无待执行的安装步骤。资源管理器实际弹窗和文件选中效果尚未在安装版实测。后续里程碑顺序见第 3 条。

1. **第 2 块（Git，原 M2），已完成并合并。** 用户 11-27 决定：**按原计划全做**，范围即 M1 计划 Roadmap 的 M2 行和设计书 §2.3、§2.4：
   - Worktree：默认关；放 `<repo>/.agy/worktrees/<slug>`；创建前把 `.agy/` 写进 `.git/info/exclude`；从默认分支拉出、跳过 `post-checkout`；按 `.worktreeinclude` 复制被忽略文件；清理规则（有未提交改动先确认、30 天 GC、不删非本应用创建的、Windows 下先处理 NTFS junction 如 `node_modules`）。
   - 右栏 Changes 卡片：`+N -M` 和改动文件列表。
   - Diff 面板：默认对比 `HEAD`（含暂存、未暂存和未跟踪文件），可切到 `origin/<默认分支>`；逐文件看；行号旁 `+` 写行评论，`Ctrl+Enter` 随下条消息一起发。
   - Create PR：调 `gh pr create`。
   - 设计书里 Changes 卡片的 PR 列表 / CI 状态 / Auto-fix 属于 M5，不在本块。
   - 已查到的现状：对话里工具调用的 diff 已有组件 `src/renderer/src/components/Diff.tsx`；右栏 Files 卡片只来自工具调用，不读 Git；主进程里只有 `src/main/file-search.ts` 用到 git（`ls-files`）；本机 git 2.47.1、`gh` 2.89.0 已登录 GitHub。
   - 11-27 用户要求"都参考 CCD 的做法"：已查清 CCD 的 diff 基准、行评论、Create PR、worktree 做法，写在 `docs/spec/ccd-git-findings.md`（有几处和设计书 §2.4 不同，等用户确认）。
   - 11-28 用户确认"各项都照 CCD"。设计书草稿已写好：`docs/superpowers/specs/2026-11-28-block2-git-design.md`（G1–G9；Diff 基准改为相对分叉点、Create PR 由 agent 完成、补了一个最小"归档"功能作为 worktree 清理的前提）。builder 检查提出的 6 个问题都已按 CCD 做法或作者判断写进文档，没有需要用户另外拍板的。
   - 11-28 用户批准设计书。实施计划已写好：`docs/superpowers/plans/2026-11-28-block2-git.md`（19 个任务，分四段：读改动 + Diff 面板 → 行评论 → Commit / Create PR → 归档 + Worktree + 清理）。
   - 11-28 用户选 subagent-driven 执行，中途要求"完成 stage2 后先停下来"，之后又说"继续把后面的都做完"。19 个任务都已完成。
   - **合并前必须修的 2 个 Important（12-01 已修完，见 Done so far）**（整分支修复后的复审发现）：
     1. Diff 面板在提交之后不刷新：`DiffPane.tsx` 判断"内容没变就不重新取 diff"的键没包含 `repo.head`、`dirty`、`base`，agent 提交后 Uncommitted 范围、Commits 列表、领先数都停在旧值。改法：键用 `JSON.stringify(summary)` 加 compare 版本。
     2. `gh pr list --head <分支>` 会匹配到 fork 里同名分支的 PR（`--state all --limit 1`），在 `main`、`patch-1` 这类分支上可能显示别人的 PR。改法：`--json` 加 `isCrossRepository,headRepositoryOwner`，`--limit 30`，只取同仓库的 PR，默认分支上忽略已关闭 / 已合并的。
   - 然后做验收：`docs/block2-acceptance.md` 前 10 项不耗额度，在用户终端里启动应用；后 6 项耗额度，每项先问用户。
   - 恢复时先读 `docs/block2-ledger.md`：每个任务的提交范围、全部 Ruling（R1–R25）和延后的次要问题（整分支审查已分拣：其余都可以以后再做）。
   - **踩过的坑（11-28）**：一个子代理为了对比，手动给本仓库建了临时 git worktree 并在里面放了 `node_modules` 的 junction，然后用普通 `git worktree remove --force` 删除，结果 git 顺着 junction 把项目的 `node_modules` 清空了（正是 CCD 出过的那个 bug，我们的 `safe-remove.ts` 就是为防它写的）。已用 `npm ci` 恢复，`package.json` / lockfile 没变。以后测试只在 `os.tmpdir()` 下建仓库，**绝不给本仓库建 worktree**。
2. 第 1 块延后的次要问题见实施记录 `docs/block1-ledger.md` 的 `minor (deferred)` 行（如发送失败时附件丢失、额度百分比取整、设置写入没有重试等），按需再修。
3. 之后按用户确认的顺序做第 3 块（面板，原 M3）、第 4 块（agy 高级功能）。
4. **视觉改版执行中（分支 `redesign`，subagent-driven，用户 12-01 选定）。** 执行记录（含全部 Ruling、每个任务的提交范围和审查结论）在 git 忽略的 `.superpowers/sdd/2026-12-01-visual-redesign/progress.md`，**恢复时先读它**。
   - 第 1 段（Task 1–5）12-02 用户通过：配色变量和对比度测试、静态星空和开关、玻璃样式、图标统一；按截图反馈加了左右栏渐变、整体加深（新值记在设计文档 §3"12-02 第 1 段截图反馈"）。截图在 `docs/redesign-shots/stage1-*.png`。853 个测试通过，typecheck、lint 干净。
   - 用户 12-02 定：窗口宽度 < 1100px 时自动收起右栏（Task 5b，已完成并审查，900px 截图确认对话区不再被挤；857 个测试通过）。
   - 第 2 段（Task 6–12）12-02 做完，每个任务都过了独立审查（Task 9、11、12 各有 1–2 轮修复）：回合日志记 token 和 `cwd`、统计函数、输入框用量圆环和限额浮层、欢迎页用量概览、额度快照（`usage-snapshots.jsonl`、IPC `usageSnapshots`）、设置·用量重做（趋势、热力图、每日柱条、按模型）、上下文构成卡片（估算按条目缓存、卡片收起时不算）和右栏新顺序。实跑：`npx vitest run` 909 个测试通过，typecheck 通过，lint 0 错误。截图 `docs/redesign-shots/stage2-*.png`，**等用户确认（Task 13）**。`scripts/dev-shot.mjs` 加了 `--eval`（截图前在页面里执行一段 JS，比如点开浮层）。
   - 第 2 段延后的次要问题记在执行记录里（`minor (deferred)` 行），最后整分支审查时统一分拣。
   - **12-02 用户要求暂停**：第 2 段截图（Task 13）还没确认，先把当前 `redesign` 分支打成安装包实际用一阵。`npm run build:win`（在 Terminal 面板里跑，不走沙箱）生成 `dist/antigravity-desktop-1.0.0-setup.exe`（约 115 MB，未签名，单击安装、按用户安装）；已安装到 `%LOCALAPPDATA%\Programs\antigravity-desktop`，桌面快捷方式 "Antigravity Desktop"（OneDrive 桌面，旁边那个 "Antigravity" 是官方反重力客户端）。实测启动后主进程拉起 `C:\Users\demo\.gemini\bin\agy.exe acp --process-per-session`，没发 prompt。`electron-builder.yml` 加了排除项，`docs`、`test`、`scripts`、`.superpowers` 不再打进安装包。
   - 发现：应用没有单实例锁，双击两次快捷方式会开两个窗口、各起一个 agy，共用同一个 userData（队列、设置等文件）。安装程序装完会自动启动一次，我又从快捷方式启动了一次，出现过两个实例，已关掉后一个。用户 12-02 决定：**加单实例锁**（再次启动时把已有窗口调到前台），下次恢复时和第 3 段一起做。
   - **12-02 恢复后（试用反馈 + 第 3 段设计稿）**：设计稿 `docs/spec/pet-states.html`。用户已定：① 小宠物改成**小猫**（12×10 格、48×40），等待用 B（瞪圆眼 + 歪头），出错用 A（> < 眼 + 冒汗）；毛色：**紫猫、黑猫两种都做成预设**（设置 › 通用 › 外观 新增"毛色"单选，默认紫猫；关掉小宠物时该行变灰；黑猫在深色主题下加淡紫描边），设置字段建议 `appearance.petCoat: 'purple' | 'black'`。设计稿各项用户均已确认，下一步实现（Task 15 按小猫改写，连同完全权限、K/M、单实例锁）。② 新增第五个模式**"完全权限"**：agy 本身只有 default / accept-edits / auto / plan，做法是把 agy 切到 `auto`，宿主对该会话所有 `session/request_permission` 直接回 `allow_once`（问题卡片照常弹，计划模式和 Side Chat 只读拦截不变），按会话记住，红色按钮，**开启时弹确认框**（可勾"以后不再提示"）。③ token 数统一用 K / M：<1000 原样，1K–1M 一位小数去 .0，≥1M 一位小数去 .0（1,048,576 → 1M），悬停显示精确值，用在上下文卡片、欢迎页、设置·用量、圆环浮层。用户问"上下文只有 100k？"——不是，`usage_update.size` 是 agy 报的 1,048,576（2^20）。
   - **12-02 实现了上面这批（分支 `redesign`，未提交）**：① `src/shared/format.ts` 的 `formatTokens` / `formatExact`，上下文卡片、欢迎页用量卡片都改用，悬停显示精确值（设置·用量页和圆环浮层本来就没有 token 数）。② 完全权限：`src/main/full-access.ts`（给 `mode` 选项追加 `full-access`），`SessionManager` 每会话 `fullAccess` 标志，`routePermission` 第三参数，开启时 agy 设为 `auto`、所有审批自动允许并留一张"已自动允许"卡片（宿主 UI 工具和会话白名单仍静默），按会话记住并在重新加载后恢复；agy 自己报别的模式则关闭；渲染端 `FullAccessDialog` + `use-full-access-guard.tsx`（"以后不再提示"存 localStorage `agy.fullAccessAck`），红色药丸和菜单项；欢迎页不会把别的会话的完全权限当作新会话默认值。③ 小猫：`pet.ts`、`Pet.tsx`、`use-pet-mood.ts`，`appearance.petCoat`（purple / black），设置·通用·外观里开关 + 毛色，输入框宽度 < 560px 时隐藏（容器查询）。④ 单实例锁（`src/main/index.ts`，dev 模式不加锁，**只能在打包版里验证，还没验证**）。⑤ 顺带修：`.menu` 和 `.dialog` 背景原来是半透明玻璃，下面的文字会透出来，改成 `--bg-2` 不透明。预览页 `?page=pet` 可看所有姿势，截图 `docs/redesign-shots/stage3-*.png`。实测：`npx vitest run` 89 个文件 960 个测试通过；lint 和 typecheck 见下方最后一次结果。**还没做**：真机验证完全权限（耗额度，先问用户）、重新打包、第 2 段和第 3 段截图的用户确认。
   - **12-02 晚，用户装完新版后反馈"会话只剩一个"**：根因是 **agy 1.5.22 的 `session/list` 不再返回反重力桌面端的会话**（它们在 `~/.gemini/antigravity`，agy 现在 `session/load` 直接回 -32002 "belongs to another app (app data dir \"antigravity\") and cannot be loaded or resumed here"）；之前能看到是因为旧的 agy 进程（1.5.18）一直开着，重启应用才换成 1.5.22。这些会话在磁盘上没丢，但 agy 不让这个应用打开，**暂时没办法显示**。同时发现 `own-sessions.json`（应用自己建过的会话）只记了 1 个，而 `usage-log.jsonl` / `session-config.json` 里有 6 / 11 个——原因没查出来。修法：启动时把这两处出现过的会话 id 并进 own 集合（`OwnSessions.adopt`），"卫星影像系统"等会话回到侧栏。欢迎页也加了小宠物（空闲 / 创建会话时工作 / 报错或额度用完时出错）。965 个测试通过，lint、typecheck 干净；截图 `stage3-welcome-pet.png`。**还没重新打包，也没提交。**
   - **踩坑（12-02）**：Bash / PowerShell 工具里 AppData 被沙箱重定向（`fs.rename` 报 EXDEV）。我在那里 `Start-Process` 启动了装好的应用，它写的数据落在沙箱覆盖层、不是真实的 userData。以后启动应用、查真实的 userData 一律用 Terminal 面板里的 shell（`run_in_terminal`），别用 Bash / PowerShell 工具。
   - **12-02 晚，最小化托盘**：`src/main/tray.ts`（纯函数 `shouldHideOnClose`、`trayLabels`），`index.ts` 里 `syncTray()`（随设置 `closeToTray` 创建 / 销毁托盘图标，默认开，设置·通用·窗口 里有开关）、窗口 `close` 事件里隐藏到托盘而不退出（会话继续跑）、托盘左键显示窗口、右键菜单"显示窗口 / 退出"、第二次启动和托盘都走 `showMainWindow()`、`before-quit` / `session-end` 时放行真正关闭、第一次隐藏弹一次气泡提示（Windows）。实测：开发版里发 WM_CLOSE 后进程还在、窗口不可见、页面仍可响应；972 个测试通过，lint、typecheck 干净。**没测的**：托盘图标的实际外观、左键 / 右键菜单、气泡、装好的包里的行为；**还没重新打包、没提交**。注意：开着托盘时，普通的 `taskkill`（不带 /F）和点 ✕ 都不会退出应用，要从托盘右键"退出"；安装程序关旧版的办法没验证过（electron-builder 的安装程序一般会补一次强制结束）。
   - **新会话从这里接着做（12-02 夜用户说"先这样"）**：`redesign` 分支的第 1–3 段（皮肤 → 用量与上下文 → 小宠物）和以下附加项都已实现并提交，用户已通过第 1、2 段截图；`npx vitest run` 90 个文件 972 个测试通过，typecheck、lint 干净。剩下的，按顺序：
     1. **（12-05 已完成：13 项全部通过，见 `docs/redesign-acceptance.md`）计划 Task 16 的真机验收**（`docs/superpowers/plans/2026-12-01-visual-redesign.md` 末尾，结果写新文件 `docs/redesign-acceptance.md`）：设置里开关星空 / 小宠物 / 毛色立即生效且重启后保持；系统"动画效果"关闭时宠物不动；窗口缩到 900px、右栏和 Diff 面板都开时布局不破；真实账号只有每周限额时圆环 / 浮层 / 欢迎页 / 设置页都不出空的 5 小时行；审批、提问、队列、Diff、Create PR、worktree 与改版前一致（抽查）；**耗额度的一项（发一条消息看宠物 工作 → 完成 → 待机、用量记录出现）先问用户**。
     2. **（12-05 已完成：用户自测通过，验收第 13 项）完全权限用真实 agy 验证**（耗额度，先问用户）：开一个会话开启完全权限，发一条会写文件、跑命令的消息，确认不弹审批卡片、对话里出现"已自动允许"，再切回默认确认审批恢复。目前只有单元测试和假 agy 的测试。
     3. **（12-05 已完成：验收第 8 项通过）托盘的实际外观**（任务栏右下角图标是否被折叠、左键 / 右键菜单、第一次隐藏的气泡）用户还没看；装好的包里已验证"关窗口进程不退、再启动窗口回来"。
     4. （12-05 已完成：审查无 Critical / Important，`redesign` 已快进合并进 `main`）整分支审查（执行记录里的 `minor (deferred)` 行统一分拣），然后把 `redesign` 合并进 `main`（要先问用户）。
     5. 之后是第 3 块（面板）、第 4 块、第 4 段（后台任务与子代理，要先做探针，探针耗额度须先问用户）。
   - **12-02 23:06 重新打包（用户要"把目前稳定的应用做成安装包"）**：基于 `redesign` 的 `1abb636`（代码同 `0204cb3`），打包前 `npx vitest run` 90 个文件 972 个测试通过、lint 0 错误 55 警告；Terminal 面板里 `npm run build:win` 成功，`dist/antigravity-desktop-1.0.0-setup.exe` 120,979,553 字节，SHA-256 `00000002…0e14`，未签名；asar 里没有 docs/test/scripts，`agyhost-mcp.mjs` 在 `app.asar.unpacked/resources`。这次没有安装、没有启动。
   - **已知问题 / 提醒**：① agy 1.5.22 的 `session/list` 不再返回反重力桌面端的会话，`session/load` 也拒绝（"belongs to another app"），所以这些会话在侧栏里看不到，暂时没办法，也没有友好提示；应用自己建过的会话靠 `own-sessions.json` + 启动时从 `usage-log.jsonl`、`session-config.json` 补全。② `own-sessions.json` 之前漏记的原因没查出来（`recordOwn` 代码看着没问题），补全只是兜底。③ 开着托盘时，点 ✕ 和普通 `taskkill` 都不会退出应用，要从托盘右键"退出"；安装程序能否自己关掉托盘中的旧版没验证。④ **不要用 Bash / PowerShell 工具启动应用或查真实 userData**（AppData 被沙箱重定向）；构建、安装、启动都用 Terminal 面板。⑤ 安装：`npm run build:win` 出 `dist/antigravity-desktop-1.0.0-setup.exe`，装之前先退出应用，静默安装用 `Start-Process -FilePath .\dist\antigravity-desktop-1.0.0-setup.exe -ArgumentList /S -Wait`，装完应用不会自动启动。⑥ 截图办法：Terminal 面板里 `& .\.superpowers\dev-cdp.ps1`，再 `node scripts/dev-shot.mjs <out.png> --url "http://localhost:5173/preview.html?view=welcome|idle|running|?page=pet|?page=settings" --width 1300 --height 900 --scheme dark|light [--eval "<js>"]`。
   **规划第 3 块及之后的功能前（用户 12-01 要求）**：先读 `docs/spec/ecosystem-survey.md`（GitHub 上其他 agy 前端和 Antigravity 插件的调研，10 条借鉴候选，都未排期）。用户对当前 UI 不太满意，且还没系统用过各功能，所以：**凡是涉及 UI 前端的设计，先出可视化设计稿（预览页截图或 HTML 稿）和用户对齐，通过后再写实现**；功能的"是否合理"也要和用户一起走查，不能只按自己的判断推进。

5. **插件宿主收尾（分支 `plugin-host`）**，按顺序：
   1. 用户看 `docs/plugin-shots/` 的截图（深色、浅色、空状态、中文），确认回复工具条、右键菜单、文件菜单、提示条、技能分组、参考药丸、"正在应用设置…"、插件卡片、设置 › 插件的样式；有意见先改再继续。也可以 `npm run dev` 后打开 `http://localhost:5173/preview.html?page=plugins` 自己看。
   2. 计划 Task 12 Step 4 的探针：直接起 `agy acp`，新建会话（agyhost 不带额外工具）→ 带一个额外工具重新 `session/load` 同一会话，看新的 agyhost 进程收到的 `tools/list`；不发 prompt、不耗额度，但会在 `~/.gemini` 下留一个会话，**先征得用户同意**再跑。
   3. 整分支审查（独立审查员，opus），执行记录里的 `minor (deferred)` 行统一分拣；Task 9–12 没有逐任务审查，这次要重点看。12-05 已做只读审查，合并前要修的两条（权限前缀、activate 超时）已修；`private-plugins/` 还没加进 `.git/info/exclude`。
   4. `npm run dev` 冒烟（日志里 `window.agy` 的方法数应比之前多 5），以及审查修完后问用户是否合并（要先合 `redesign`）。
   - 本次 12-04 决定（都记在执行记录里）：R12 用户消息里先认开头的插件块、再认评论、再认插件块（发送顺序是评论在前）；R13 模式菜单里的技能分组是复选项，点了菜单会关；R14 `toolCards` 的键用 `toolNameFor(id, tool)`，只写工具名也认。

6. **agy 1.5.24 兼容（分支 `agy-1525-compat`）收尾**：① （12-05 已完成：快进合并进 `main`，`de61e18`；`integration` 要用上需再合 `main`）；② 用新版 agy 真机看一次 `.env` 写入的卡片是否每次都弹（耗额度，先问用户）；③ 审批卡片对敏感路径隐藏或说明"本会话始终允许"不生效（UI 改动，先出设计稿）；④ 删 worktree 时先删 `node_modules` junction，见 Done so far 第 10 条最后一点。
7. **界面小问题收尾（分支 `ui-polish`）**：① （12-05 已完成：第 5 项按 B、第 9 项照设计稿实现，并快进合并进 `integration` 和 `main`）；② 用户在 Windows 上用开发版实际看一遍（启动视图、拖放、动效、开关、复制按钮、选中回复、回到底部），开发模式控制台看 `[welcome]` 每步耗时；③ worktree `E:\demo-workspace-wt\ui-polish`（内含私有插件 worktree）和 `E:\demo-workspace-wt\agy-1525-compat` 的内容都已在 `main` 里，可以清理，等用户决定；清理时先单独删各自的 `node_modules` junction（PowerShell `(Get-Item .\node_modules).Delete()`），再 `git worktree remove`，私有插件仓库那个 worktree 也要用它自己的 `git worktree remove`。
8. **文件预览与问题卡片自由输入（12-06 实现）**：真机走查时，从已有会话的回复和文件列表打开本地文件，检查行定位、扩展与返回。发起真实提问前按项目规则先征得用户同意，验证自填答案即时返回及超过 150 秒后作为后续消息发送。

9. **会话左侧进度条（12-06 实现）**：Windows 开发版中用已有长会话走查不同缩放比例下的半高刻度列表、滚轮、摘要与跳转，切换会话确认书签隔离。若需要发真实提问验证流式回复，先按项目约定征得同意。

10. **会话产物预览**：开发版已重启，后续可从现有会话文件列表验证 scratch 内的文件。用户询问过任意路径开放的考量，尚未选择扩大权限。

11. **文档预览**：已从既有会话内的表格链接打开用户反馈的 Word 文件。Excel、PowerPoint 和 PDF 已用生成的样本验证，后续按实际反馈核对排版。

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
- **M3 的取舍**：只有在 agy 对这一回合一条 `session/update` 都没发过就退出时，才把这条队列消息放回队列（真 agy 接受 prompt 后会立刻回显用户消息）。如果 agy 默默接受了却什么都没发就崩溃，这条消息可能被放回队列一次；因为 agy 退出后不会自动续发，要你手动再发，不会被执行两遍。
- **`npm run dev` 的日志里会有一行 `[dev] window.agy = object:14`**：这是开发模式下的自检，确认 sandbox 下 preload 正常；生产包里没有这行。
- **审查子代理没能判断、要靠 Task 12 真机确认的**：agy 自己对 MCP 工具调用有没有超过 5 分钟的超时；对已加载的会话再发 `session/load` 时 agy 怎么处理；agy 回显用户消息时会不会改空白或 CRLF（会影响去重）；`set_config_option` 之后 agy 会不会推送 `config_option_update`（不推的话下拉框会跳回旧值）；agy 启动 MCP 子进程时会不会继承它自己的环境变量（决定 `ELECTRON_RUN_AS_NODE` 能否生效）。
- **剩余额度的合规来源（2026-11-26 查明）**：ACP 里没有额度，但 agy 官方支持 `agy -p "/usage" --output-format json`（还有 `/quota`、`/credits`、`/model`、`/effort`、`/skills`、`/permissions`、`/hooks`、`/help`、`/config`），按 changelog 原话"不启动 agent 回合、不消耗额度"，返回结构化 JSON：按模型组（Gemini / Claude 和 GPT）给每个额度桶的 `remaining_fraction`、`reset_time`（UTC）、`window`（weekly / 5h）。实测当天 Gemini 组周额度 0%（12-03 10:47 UTC 重置），Claude 和 GPT 组 100%。额度用完时的报错文字里也带 "Resets in 147h10m53s"。用量页、设置页的数据可以走这条路。
- **agy 对每次 MCP 工具调用有固定 3 分钟上限（2026-11-27 实验确认）**：超时报 `MCP tool call to server "…" timed out after 3m0s: context deadline exceeded`。在 ACP `session/new` 的 `mcpServers` 条目里加 `timeoutSeconds` 无效；工具在等待期间发 `notifications/progress` 也无效。`ask_choices` 不能靠一次调用等用户几分钟。实验脚本在会话草稿目录 `mcpto/`，结论见 `docs/m1-acceptance.md`。
- **ACP `logout` 不校验参数，调用即真退出（2026-11-27 事故）**：为确认方法名，我用畸形参数（一个字符串）探测 `logout`，以为存在的方法会报 -32602，结果 agy 直接返回 `{}` 并把本机 agy 退出了登录（`authenticate` 则会报 -32602）。以后**绝不用"畸形参数"探测有副作用的方法**；`logout` 只在用户在确认框里确认后才调用。退出后 `agy -p "/credits"` 会打印登录网址并等授权码——授权码只能由用户在自己的终端里输入。
- **本机测试环境写 AppData 会被沙箱重定向**：从 Claude Code 的 shell 往 `%TEMP%`、`%APPDATA%` 写的文件，用户终端里跑的应用看不到（第 1 块验收时图片附件因此报"找不到"）。给真实应用用的测试文件放到项目目录下（如 git 忽略的 `.superpowers/`）。
- **从 Git Bash 调 agy 时，以 `/` 开头的参数会被改写成 Windows 路径**（`/usage` 变成 `C:/Program Files/Git/usage`），agy 会把它当普通 prompt 发出去。2026-11-26 因此误建了一个失败的 CLI 会话 `00000001…`（额度已用完，0 token）。调 agy 的斜杠命令要用 PowerShell，或者设 `MSYS_NO_PATHCONV=1`；应用里用 `spawn` 传参数组不受影响。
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
- **视觉改版的几处关键事实（12-01 查代码得到，设计文档 §6 有详细做法）**：真实 `/usage` 里 Gemini 组只有每周限额（没有 5 小时），界面不能假设有 5 小时；`PromptResponse.usage` 带 token 明细（`session-manager.ts` 的 `endTurn` 已拿到 `result.usage`），但 `UsageEntry` 还没记；`ContextCard` 现在只显示 `used/size`，注释写着"不编造明细"，改版有意推翻其中的明细部分并标注"估算"；后台任务、子代理在协议里没有已确认的数据来源，实现前要先做探针（耗额度，先问用户）。
- **改 UI 前先出稿**：用户要求涉及 UI 前端的设计一律先出可视化设计稿对齐，通过后再写实现。设计稿用静态 HTML 做、放进预览窗格给用户看最顺手（窗格窄时用 CSS 缩放整页）。

## How to verify / run
在 `main` 上（`npm run dev` 会真的拉起 agy，但只要不发消息就不耗额度）：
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
看界面（开发模式）：
```bash
AGY_DEV_CDP_PORT=9333 npm run dev
```
然后截图（窗口不用在前台）：
```bash
node scripts/dev-shot.mjs shot.png --width 1440 --height 900
```
用测试数据看各种状态（`?view=welcome`、`?view=idle`，`--scheme light` 看浅色，`--restore` 拍完切回来）：
```bash
node scripts/dev-shot.mjs shot.png --url http://localhost:5173/preview.html --width 1440 --height 900 --restore
```
期望输出 `1.5.9` 或更高。
