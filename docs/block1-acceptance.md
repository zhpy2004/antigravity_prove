# 第 1 块验收记录（设置、账户、用量、输入框）

- 日期：2026-11-27
- 分支：`block1`（从 `m1` 切出）
- 环境：Windows 11，agy 1.5.18（关于页显示；此前是 1.5.9，agy 自行更新过，仍满足 ≥ 1.5.9），Electron 44 开发模式
- 模型：Claude Sonnet 4.6（Gemini 组周额度为 0%；用户 2026-11-27 同意用 Claude 组做真机测试）
- 自动化：全部 344 个测试通过，typecheck、lint 干净

## 预览页截图（假数据为 agy 的真实录制样本）

| 截图 | 内容 |
|---|---|
| `block1-acceptance/2-welcome-slash.png` | 欢迎页：斜杠命令菜单（`/swarm` 带"耗额度"）、0% 额度横幅 |
| `block1-acceptance/3-running.png` | 会话中：0% 横幅列出可切换的 Claude / GPT 模型，底栏红色 0% |
| `block1-acceptance/5-general.png` | 设置 · 通用 |
| `block1-acceptance/6-account.png` | 设置 · 账户 |
| `block1-acceptance/7-usage.png` | 设置 · 用量（额度条 + 本应用统计） |
| `block1-acceptance/8-agy.png` | 设置 · agy 配置（只读，中文说明） |
| `block1-acceptance/9-about.png` | 设置 · 关于 |

## 真机验收

| 项目 | 结果 | 说明 |
|---|---|---|
| 用量页与 `agy -p "/usage"` 一致 | ✅ | Gemini 周额度 0%（12-03 10:47:47Z 重置）；Claude / GPT 周额度 83%、5 小时额度 83%（12-04 08:11:56Z、11-27 13:11:56Z 重置）。页面显示的本地时间与之对应。截图 `real-usage.png` |
| 账户页 | ✅ | 4 种登录方式，"Log in with Google" 标为当前（读 agy settings.json 的 `security.auth.selectedType`）；套餐 Antigravity Starter Quota；AI 积分 0；有"退出登录"按钮 |
| agy 配置页 | ✅ | 显示真实值（agentMode auto、toolPermission request-review 等）并附说明，无输入控件 |
| 关于页 | ✅ | 应用 1.0.0、agy 1.5.18、agy 路径 `%USERPROFILE%\.gemini\bin\agy.exe` |
| `@` 引用文件 | ✅ | 欢迎页输入 `@hel` 弹出 `hello.txt`，选中后发"Reply with only the first line of @hello.txt"：agy 接受 `resource_link` 块，模型读取文件并回复 `HELLO_FROM_DISK_LINE_1`；用户消息下显示附件卡片 |
| 图片附件 | ✅ | 经主进程同一路径发出 64×64 红色 PNG（`image` 块），模型回复 `Red`。截图 `real-attachments.png`。粘贴 / 拖放本身由自动化测试覆盖（CDP 无法模拟系统剪贴板） |
| 附件缺失提示 | ✅（意外验证） | 第一次用的图片路径在 AppData 下，被测试环境的沙箱重定向，应用看不到：对话里出现"Attachment not found: red.png"，文字照常发出 |
| 斜杠命令 `/compact` | ✅ | 输入 `/comp` 选中后发出，agy 无报错（压缩不产生回复） |
| 系统通知 | ⏳ 未观察 | 窗口在后台时会触发；无法从测试环境看到系统通知弹出，需用户在场确认 |
| 退出登录 / 切换登录方式 | ⏳ 未测 | 会真的让本机 agy 退出登录，需用户在场同意并自行重新登录 |

## 验收中发现并已修复

| 问题 | 修复 | 提交 |
|---|---|---|
| 窗口在启动广播之后才加载（或重新加载）时，输入框没有额度数字 | 渲染进程加载时主动查询一次 `/usage`（主进程有 60 秒缓存） | `fix(renderer): ask for quota once on load; …` |

## 待用户确认

1. 系统通知：把窗口切到后台，等一个回合结束或出现审批，看是否弹出通知、点击后是否回到该会话。
2. 退出登录 / 切换登录方式：在设置 · 账户里点一次，确认弹框文字，再自行重新登录。
