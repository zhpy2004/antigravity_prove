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
| 系统通知 | ✅（11-27 用户确认） | 窗口在后台时出现审批请求：弹出 "Approval needed / echo NOTIFY_OK"，点击后回到该会话；回合结束时弹出 "Turn finished" |
| 退出登录 | ✅（11-27 用户操作） | 确认框说明清楚；确认后出现红色"agy is not logged in"横幅，四种登录方式都显示"Use this"，发送被禁用 |
| 未登录时的只读命令 | ✅ | 实测 agy 的登录提示打印在 **stderr**（stdout 为空），之后等 60 秒授权码。应用识别为"未登录"用时 0.34 秒，结果里不含登录网址。修复前只看 stdout，会等满 30 秒报超时 |
| 切换登录方式 / 重新登录（Google） | ❌ 走不通 | 点"Use this"→"Switch"后 agy 打开浏览器，登录后 Google 给出**授权码要求粘贴回 agy**；但 ACP 模式下 agy 的 stdin 是 JSON-RPC 通道，应用没有地方提交这个码，登录无法完成，横幅一直在。需改设计：至少改为提示用户在终端运行 agy 登录，或查明 agy 是否有经 ACP 提交授权码的方式 |

## 验收中发现并已修复

| 问题 | 修复 | 提交 |
|---|---|---|
| 窗口在启动广播之后才加载（或重新加载）时，输入框没有额度数字 | 渲染进程加载时主动查询一次 `/usage`（主进程有 60 秒缓存） | `fix(renderer): ask for quota once on load; …` |

## 待处理

1. **应用内登录走不通**（见上表）：Google 登录需要把浏览器给的授权码粘贴回 agy，而 ACP 通道收不了。用户在终端运行 `agy` 完成登录，再重启应用。后续要决定："使用这个"改为引导去终端登录，还是查明 agy 是否支持经 ACP 提交授权码。
2. 退出后"AI 积分"仍显示旧值 0（延后的次要问题：登录状态变化后旧结果没有刷新）。
