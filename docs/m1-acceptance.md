# M1 真机验收记录（Task 12）

- 日期：2026-11-26
- 环境：Windows 11，agy 1.5.9（`C:\Users\demo\.gemini\bin\agy.exe`），Electron 44 开发模式
- 测试目录：`C:\Users\demo\AppData\Local\Temp\agy-m1-accept`（含 `hello.txt`）
- 模型：Gemini 3.8 Flash，思考强度 Low（在欢迎页选好，发第一条消息前生效）
- 操作方式：通过开发模式的 DevTools 端口（`AGY_DEV_CDP_PORT`）在真实界面里点击、输入、按键，每一步截图。截图在 `docs/m1-acceptance/`。

## 结果

| # | 项目 | 结果 | 截图 |
|---|---|---|---|
| 1 | 多步任务：计划框出现并推进；工具行逐个出现；回合结束有 recap | ✅ 通过 | `01-running-permission.png`、`02-turn-end-recap.png` |
| 2 | Default 模式审批卡片；`Allow for this session` 后同类操作不再询问 | ⚠️ 部分通过 | `01-running-permission.png` |
| 3 | 运行中再发一条 → 进队列；回合结束后自动发出 | ✅ 通过（11-27，Claude Sonnet 4.6） | — |
| 4 | 运行中按 Esc → 立即停止，显示 Interrupted，下一条正常 | ✅ 通过（11-27，见细节） | — |
| 5 | `ask_choices` 卡片等 6 分钟后作答，模型收到答案 | ✅ 通过（11-27 改设计后重测；第一次因 agy 的 3 分钟工具上限失败） | — |
| 6 | 关闭应用前队列里留一条 → 重启后仍在 | ✅ 通过 | `06-queue-after-app-restart.png` |
| 7 | 结束 agy 进程 → `Agent exited`；`Restart` 后能继续 | ✅ 通过 | `04-agent-exited.png`、`05-after-restart.png` |
| 8 | 侧栏打开第 1 步的会话 → 历史完整回放 | ✅ 通过 | `07-history-replay.png` |

### 细节

1. 发出"读 hello.txt、写 out.txt、跑 echo、总结"后：约 7 秒进入运行；计划框依次显示 4 步并逐步推进（当前步转圈、完成步打勾）；工具行在执行过程中一条条出现；模型在每组工具调用前都写了一句说明（系统提示词生效）；结束时计划框换成 recap。
2. `echo M1_OK` 弹出审批卡片（显示命令），点 `Allow for this session` 后执行；下一回合再跑 `echo M1_OK` 没有再弹卡片。**没测到的部分**：写 `out.txt` 时 agy 在 Default 模式下没有发审批请求（Phase 1 时同样的写操作是会问的），所以"带 diff 的审批卡片"这次没出现，只有自动化测试覆盖。
3. 第一次尝试时排队消息没进队列，原因是测试环境问题（见"环境问题"）；在正常环境里重试时，第一条消息刚发出 agy 就返回 `⚠ Individual quota reached. Please upgrade your subscription`，回合立即结束，第二条消息就直接发出了（同样拿到额度提示）。**订阅额度已用完，3、4、5 三项需要额度恢复后再测。**
6. 在 agy 退出状态下发的消息进了队列；完全关闭应用（agy 进程全部退出）再启动，打开该会话，队列里那条还在。测试后已把这条删掉。
7. 用任务管理器式的强制结束杀掉 4 个 agy 进程：界面显示 `Agent exited` 和 `Restart`；此时发消息进入队列而不是丢失；点 `Restart` 后 agy 重新启动（3 个进程），已打开的会话被重新加载、历史回放、队列保留。关闭应用后没有残留 agy 进程。
8. 打开第 1 步的会话：两轮用户消息、agent 回复和 3 次工具调用完整回放。计划框、recap、审批卡片不会回放（这些是宿主事件，agy 不保存），属预期。

### 11-27 补测（Gemini 组周额度为 0%，改用 Claude Sonnet 4.6；用户 11-27 同意）

3. 在欢迎页选 Claude Sonnet 4.6 发第一条（14 行诗），运行中再发 `Reply with exactly: QUEUED-B-OK`：第二条进了队列；第一条结束后自动发出，回复正好是 `QUEUED-B-OK`。
4. 发 60 行故事，流式输出中按 Esc：290 毫秒内停止，显示 Interrupted；接着发 `Reply with exactly: AFTER-ESC-OK` 正常回复。**观察**：下一回合 agy / 模型先把被打断的故事从头完整写了一遍（3921 字符），最后才回 `AFTER-ESC-OK`。被打断的回合确实停了（之后没有再来文字），这是 agy 对"被中断任务"的处理方式，不是界面问题。
5. 让模型用选择题问"Red 还是 Blue"，卡片出现后不答，等 6 分钟：卡片变成"已取消"，模型改用纯文字提问并结束回合。agy 日志显示工具 00:13:17 开始、00:16:21 模型继续，约 3 分钟。**单独实验确认**（临时目录里起 agy acp，两个会话各调一个会等 5 分钟的测试 MCP 工具）：两者都在 `3m0s` 报 `MCP tool call to server "slow" timed out after 3m0s: context deadline exceeded`；在 ACP `mcpServers` 里加 `timeoutSeconds: 600` 无效，工具每 20 秒发 `notifications/progress` 也无效。结论：agy 1.5.9 对每次 MCP 工具调用有不可配置的 3 分钟上限，`ask_choices` 的设计要绕开它。
5'. **改设计后重测（11-27 00:58–01:04）**：`ask_choices` 改为回合内最多等 2.5 分钟，没答就返回 `deferred`，卡片保持打开，晚到的回答作为新消息发出。重测：卡片 00:58:33 出现；01:01:10（2 分 37 秒）回合结束，卡片仍打开并提示"Agent 已停止等待…你的回答会作为一条新消息发给它"，agent 只回了"Waiting for your color choice…"，没有猜也没有改用文字重问；01:04:44（6 分 11 秒）选 Blue 提交，自动发出 `My answers to your earlier question:\n- Which color do you prefer for the new logo? → Blue`，3 秒后回复 `COLOR=Blue`，卡片显示"已回答"。
- **加载后的会话（`session/load`）**：重启应用后打开第 1 步的会话，历史完整回放；切到 Claude Sonnet 4.6 发两步任务：计划框出现（3 步）、工具前有一句说明、执行命令弹审批卡片、结束有 recap。说明 `session/load` 时追加的系统提示词和注入的 agyhost 工具都生效；Gemini 组额度为 0% 而回答正常，说明切换后的模型确实在用。

## 验收中发现并已修复的问题

| 问题 | 修复 | 提交 |
|---|---|---|
| 欢迎页没有模型选择，第一条消息总是用 agy 默认的 Gemini 4 Hydrogen / High（更耗额度） | 欢迎页加上模式和模型 / 思考强度选择，新会话在第一条消息前应用 | `feat(renderer): mode and model pickers on the welcome screen` |
| `update_plan` / `wrap_up` 的调用在对话里显示成工具行，和计划框、recap 重复 | 宿主工具行默认隐藏，Verbose 视图才显示 | `fix(renderer): hide host tool rows; …` |
| 新会话不出现在侧栏（agy 要在第一条消息之后才列出它） | 有回合开始或结束时重新读取会话列表 | 同上 |
| 欢迎页选 Claude 后第一条消息发不出去（`Thinking level "low" is not offered for model "Claude Sonnet 4.6 (Thinking)"`）：换模型会改变可选的思考强度，agy 在 `set_config_option` 的返回里给了新列表，我们丢掉了 | 用 agy 返回的列表；先设模型再设思考强度，新模型不支持的档位跳过；加载会话后重新应用设置时同理 | `fix: follow agy's updated option list after set_config_option` |
| 截图在窗口最小化 / 被遮挡时卡住 | 开发截图模式下关闭 Chromium 的遮挡检测和后台节流（最小化仍无法截图） | `chore(dev): keep painting while covered in screenshot mode` |

## 仍未解决的发现

- ~~**重新打开会话后模型回到默认值**~~ **已修**：agy 在 `session/load` 后报告的是它的默认值（Hydrogen / High），不保留会话的模型设置。现在应用把每个会话的模式 / 模型 / 思考强度记在 `session-config.json`，加载后对不一致的项重新 `set_config_option`。真机验证：在会话里切到 Flash / Low，完全重启应用后重新打开，仍是 Flash / Low（`08-config-restored-after-reload.png`，没有发 prompt）。实际回答用的是哪个模型，要等额度恢复后发一条消息确认。
- **Default 模式写文件没有审批**：本次写 `out.txt` 没有触发 `session/request_permission`，是 agy 自己的决定，可能和用户的权限设置或目录有关，需要确认。
- **`session/load` 是否接受 `_meta.antigravity.systemPrompt.append`**：需要在加载后的会话里发一条消息才能判断，等额度恢复。

## 环境问题（不是应用缺陷）

最初的应用实例是从 Claude Code 的沙箱 shell 里启动的。沙箱会把对 `AppData` 的写入重定向到私有层，导致应用的 `queue.json` / `own-sessions.json` 原子写在 rename 时报 `EXDEV: cross-device link not permitted`，排队失败、新会话也没记录。之后改为在用户自己的终端里启动应用（`$env:AGY_DEV_CDP_PORT = '9333'; npm run dev`），第 6、7、8 项和第 3 项的重试都在这个正常环境里完成。

## 待办

1. ~~补测第 3、4、5 项，确认 `session/load` 的系统提示词~~（11-27 已做：3、4 通过，5 失败待改设计，系统提示词确认生效）。
3. ~~第 5 项：改 `ask_choices` 的设计以绕开 agy 的 3 分钟工具上限，改完再测~~（11-27 已改并重测通过）。
2. ~~修"重新打开会话后模型回到默认值"~~（已修）。
