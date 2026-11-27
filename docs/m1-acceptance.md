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
| 3 | 运行中再发一条 → 进队列；回合结束后自动发出 | ⛔ 未测（额度用完） | `03-quota-reached.png` |
| 4 | 运行中按 Esc → 立即停止，显示 Interrupted，下一条正常 | ⛔ 未测（额度用完） | — |
| 5 | `ask_choices` 卡片等 6 分钟后作答，模型收到答案 | ⛔ 未测（额度用完） | — |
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

## 验收中发现并已修复的问题

| 问题 | 修复 | 提交 |
|---|---|---|
| 欢迎页没有模型选择，第一条消息总是用 agy 默认的 Gemini 4 Hydrogen / High（更耗额度） | 欢迎页加上模式和模型 / 思考强度选择，新会话在第一条消息前应用 | `feat(renderer): mode and model pickers on the welcome screen` |
| `update_plan` / `wrap_up` 的调用在对话里显示成工具行，和计划框、recap 重复 | 宿主工具行默认隐藏，Verbose 视图才显示 | `fix(renderer): hide host tool rows; …` |
| 新会话不出现在侧栏（agy 要在第一条消息之后才列出它） | 有回合开始或结束时重新读取会话列表 | 同上 |
| 截图在窗口最小化 / 被遮挡时卡住 | 开发截图模式下关闭 Chromium 的遮挡检测和后台节流（最小化仍无法截图） | `chore(dev): keep painting while covered in screenshot mode` |

## 仍未解决的发现

- ~~**重新打开会话后模型回到默认值**~~ **已修**：agy 在 `session/load` 后报告的是它的默认值（Hydrogen / High），不保留会话的模型设置。现在应用把每个会话的模式 / 模型 / 思考强度记在 `session-config.json`，加载后对不一致的项重新 `set_config_option`。真机验证：在会话里切到 Flash / Low，完全重启应用后重新打开，仍是 Flash / Low（`08-config-restored-after-reload.png`，没有发 prompt）。实际回答用的是哪个模型，要等额度恢复后发一条消息确认。
- **Default 模式写文件没有审批**：本次写 `out.txt` 没有触发 `session/request_permission`，是 agy 自己的决定，可能和用户的权限设置或目录有关，需要确认。
- **`session/load` 是否接受 `_meta.antigravity.systemPrompt.append`**：需要在加载后的会话里发一条消息才能判断，等额度恢复。

## 环境问题（不是应用缺陷）

最初的应用实例是从 Claude Code 的沙箱 shell 里启动的。沙箱会把对 `AppData` 的写入重定向到私有层，导致应用的 `queue.json` / `own-sessions.json` 原子写在 rename 时报 `EXDEV: cross-device link not permitted`，排队失败、新会话也没记录。之后改为在用户自己的终端里启动应用（`$env:AGY_DEV_CDP_PORT = '9333'; npm run dev`），第 6、7、8 项和第 3 项的重试都在这个正常环境里完成。

## 待办

1. 额度恢复后补测第 3、4、5 项，并确认 `session/load` 的系统提示词。
2. ~~修"重新打开会话后模型回到默认值"~~（已修）。
