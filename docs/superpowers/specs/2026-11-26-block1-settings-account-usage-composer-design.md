# 第 1 块设计：设置、账户、用量、输入框升级

- 日期：2026-11-26
- 状态：草稿，§6 的三项已由用户决定（2026-11-27），待用户确认全文
- 前置：M1（分支 `m1`）已完成 8 项验收里的 5 项；本块在 `m1` 的代码上继续。

## 1. 为什么做、做给谁

用户的目标是**完全替代 Antigravity 桌面端**：日常不再需要打开它。凡是订阅账户能用到的、反重力有的、以及 Claude Code Desktop（CCD）有而反重力没有但宿主能补上的好功能，都要逐步加进来。整体拆成 4 块，按这个顺序做（用户 2026-11-26 确认）：

1. **设置、账户、用量 + 输入框升级**（本文档）
2. Git 和改动（原 M2）
3. 工作区面板：终端、浏览器预览、文件、多面板（原 M3）
4. agy 特有高级功能：定时任务、swarm、远程控制、MCP / 插件 / 代理管理

本块的价值：现在用户想看剩余额度、改默认模型、看账户状态，都得回反重力或命令行；输入框只能发纯文本，没有斜杠命令、不能贴图、不能引用文件。做完本块，这些日常操作都在本应用里完成。

## 2. 目标

### G1 设置页（主窗口内整页）
- 入口：侧栏底部齿轮按钮，快捷键 `Ctrl+,`。打开后中间区域（聊天区 + 右栏的位置）换成设置页，侧栏保留；`Esc` 或"返回"回到之前的会话 / 欢迎页。
- 左侧分类导航，右侧内容。分类：**通用**、**账户**、**用量**、**agy 配置**、**关于**。

```
┌ 侧栏 ───────┬──────────────────────────────────────────┐
│ 会话列表…    │  ← 返回                                  │
│             │  通用      │  语言   [跟随系统 ▾]          │
│             │  账户      │  主题   [跟随系统 ▾]          │
│             │  用量      │  默认对话视图 [普通 ▾]        │
│             │  agy 配置  │  新会话默认：模型 / 思考 / 模式│
│             │  关于      │  系统通知 [开]                │
│ ⚙ 设置      │            │                              │
└─────────────┴──────────────────────────────────────────┘
```

### G2 通用
本应用自己的偏好，存在主进程 `userData/app-settings.json`（不再散落在 localStorage；现有的 `ui.lang`、`welcome.config` 等迁过来，读不到时回退旧键）：
- 语言：跟随系统 / 中文 / English（替代标题栏"中/EN"按钮的持久化，按钮保留作快捷切换）。
- 主题：跟随系统 / 浅色 / 深色（目前只跟随系统；需要 `nativeTheme.themeSource` + 标题栏按钮颜色同步）。
- 默认对话视图：普通 / 思考 / 详细（目前每次启动都是普通）。
- 新会话默认：模型、思考强度、权限模式。**作者的判断**：和欢迎页"记住上次选的"是同一份值，只存一处——在欢迎页改了就成为新的默认，在设置页改也一样；不再有两套规则。
- 系统通知：窗口不在前台时，会话"需要审批 / 提问 / 回合结束"各自可开关，用 Electron `Notification`，点击通知切到该会话（对齐 CCD）。

### G3 账户
数据全部来自 agy 官方接口：
- 当前登录方式：`initialize` 返回的 `authMethods`（4 种：Google、Gemini Enterprise、Gemini API key、Agent Platform）+ `~/.gemini/settings.json` 的 `security.auth.selectedType`（只读这一键）。
- 套餐：`session/new` / `session/load` 的 `_meta.antigravity.tier`（`name`、`id`、`upgradeUri`），"升级"按钮用系统浏览器打开 `upgradeUri`。**作者的判断**：每次拿到就存进 `app-settings.json`（带时间），启动后还没开过会话时显示上次存的值并注明获取时间；从没拿到过就显示"打开任意会话后显示"。绝不为拿套餐名去建会话。
- AI 积分：`agy -p "/credits" --output-format json` 的 `remaining_credits`、`upgrade_uri`。
- **不显示邮箱 / 头像**：agy 官方接口不提供；`google_accounts.json` 按硬约束不读；日志里虽有邮箱但不是接口，不用。页面上直说"agy 不提供账户邮箱"。
- **退出登录、切换登录方式（用户 2026-11-27 决定：做）**：ACP `logout` 和 `authenticate`（`methodId` 取 `authMethods` 的 id，浏览器授权由 agy 自己完成）。每次点击先弹确认框，写明"会让本机所有使用 agy 的地方一起退出，包括反重力桌面端和命令行"。退出后应用进入"未登录"状态：会话列表和发送都给出"请先登录"的提示和登录入口，不报一串错误。

### G4 用量
- **额度**（官方、不耗额度）：`agy -p "/usage" --output-format json`。返回 `command.data.groups[]`，每组 `name`、`description`（含组内模型名）、`buckets[]`（`id`、`name`、`window: weekly|5h`、`remaining_fraction`、`reset_time` UTC、可选 `description`）。
  - 每组一张卡片，每个桶一条进度条：剩余百分比、"X 天 X 小时后重置（本地时间 …）"。`reset_time` 为 `1970-01-01T00:00:00Z` 表示未开始计时，显示"未使用"。
  - 顶部显示 agy 给的整体说明（`data.description`）。
  - 刷新时机：打开用量页时、每个回合结束后、页面打开期间每 5 分钟；手动"刷新"按钮。结果在主进程缓存 60 秒，避免频繁起进程。
- **输入框额度提示**：输入框底栏（现在显示套餐名的位置）显示当前模型所在组的最低剩余百分比。模型归组：组描述是 `Models within this group: Gemini 4 Hydrogen, Gemini 3.8 Flash` 这种格式，取冒号后按逗号拆开；会话的模型显示名（如 `Claude Sonnet 4.6 (Thinking)`）去掉括号部分后与之比较；匹配不上就不显示，不猜（真实样本见 `test/fixtures/agy-cli/usage.json` 和 `session-new.json`，两边名字实测能对上）。
- **额度为 0% 时（作者的判断）**：只提醒、不拦截（反正 agy 会直接报错，不耗额度）。输入框上方出现一条提示："这个模型的额度已用完，X 天 X 小时后重置"，后面列出**剩余额度大于 0 的组里的每个模型**作为按钮，用户自己点选，不自动挑；切换时保留当前思考强度（新模型不支持就用它的默认）。欢迎页同样提示；排队中的消息不单独检查（发出后报错，错误提示里带重置时间）。
- **本应用统计**（agy 不提供历史，只能自己记）：主进程在每个回合结束时往 `userData/usage-log.jsonl` 追加一行：时间、会话 ID、模型、思考强度、模式、耗时、结束原因、上下文已用量、工具调用数、是否遇到额度错误。用量页下半部分按天 / 按模型汇总（回合数、总耗时、额度错误次数），不做 token 费用估算（拿不到真实数）。
- 额度用完报错的文字里带 `Resets in 147h10m53s`，解析出来在对话里的错误提示后面补一句本地重置时间。

### G5 agy 配置（只读，本块）
- `agy -p "/config" --output-format json` 的 `command.data.config`，常用项给中文名和说明（`agentMode`、`toolPermission`、`artifactReviewPolicy`、`notifications`、`useG1Credits`、`enableTerminalSandbox`、`allowNonWorkspaceAccess`、`trustedWorkspaces` 等），其余原样列出。
- 同页列出 `/permissions`（权限规则作用域）、`/hooks`、`/skills`（技能名 + 说明）。
- 本块**不改** agy 的配置（用户 2026-11-27 决定：先只读，是否能改留到第 4 块再定）。

### G6 关于
- 本应用版本；agy 路径、版本（`initialize.agentInfo`）；"查看 agy 更新日志"（`agy changelog` 输出在页面里滚动显示）。

### G7 输入框升级
- **斜杠命令菜单**：输入框开头打 `/` 弹出菜单，列 ACP `available_commands_update` 给的命令（目前 12 个：`/goal`、`/compact`、`/schedule`、`/browser`、`/plan`、`/grill-me`、`/learn`、`/swarm`、技能…），带说明、可筛选、方向键 + Enter 选中，选中后填入 `/命令 ` 等参数。`/swarm` 这类 agy 标了"Quota Heavy"的，菜单里给出提示。
- **图片附件**：粘贴或拖入图片（`agentCapabilities.promptCapabilities.image = true`），输入框上方显示缩略图，可删除；发送时作为 ACP `image` 内容块（base64 + mimeType）。
- **文件附件**：拖入非图片文件，或点回形针选择；发送时作为 `resource_link`（文件 URI），不读入内容（`embeddedContext = true` 但大文件会撑爆上下文，默认只给链接，由 agy 自己读）。
- **@ 引用文件**：输入 `@` 弹出当前会话目录下的文件搜索（主进程列文件，跳过 `.git`、`node_modules`、`.gitignore` 忽略项，最多返回 50 个），选中后插入 `@相对路径` 文本并附一个 `resource_link`。
- 排队消息要能带附件：队列持久化只存附件的本地路径（图片先存到 `userData/attachments/<uuid>.<ext>`），发送时再读。
- **欢迎页也支持（作者的判断）**：附件和 `@` 引用（选了文件夹之后）在欢迎页同样可用，附件随第一条消息发出；斜杠菜单用上一次会话收到的命令列表（存进 `app-settings.json`），从没收到过就不弹。
- **对话里怎么显示带附件的消息（作者的判断）**：agy 怎样回显图片 / 链接块、`session/load` 会不会回放它们，**目前没有实测**（要发真 prompt）。实现上，宿主自己在用户消息下面画附件小卡片（缩略图 / 文件名），回显去重只比对文字部分；只有附件没有文字的消息也要能显示。真机行为留到验收时确认，见 §6 第 3 条。

## 3. 非目标（本块不做）
- 改 agy 自己的配置、MCP / 插件 / 代理管理（第 4 块，需用户拍板）。
- 显示账户邮箱、头像。
- Git、diff、终端、浏览器、多面板（第 2、3 块）。
- token 费用估算、按钱计价。
- Rewind（用户 2026-11-26 决定一期不做）。

## 4. 反目标（做到了也算失败）
- 显示任何 agy 没给的"额度百分比"或估算值。
- 为了拿信息而发 prompt、消耗额度、或在 agy 历史里留下会话（`-p "/usage"` 这类只读命令实测 `conversation_id` 为空、`num_turns: 0`，符合要求；实现必须用参数数组 `spawn`，不能经过 shell，否则以 `/` 开头的参数在 Git Bash 下会被改写成路径并被当成 prompt 发出）。
- 读 `oauth_creds.json`、`google_accounts.json`，写 `mcp_config.json`。
- 设置页一打开就同时起一堆 agy 进程，拖慢机器。

## 5. 约束
- agy 只用 `%USERPROFILE%\.gemini\bin\agy.exe`（≥ 1.5.9），不走 PATH。
- 只读斜杠命令：`agy -p "<cmd>" --output-format json`，cwd 用 `userData/agy-home`，用参数数组 `spawn`。**实测（2026-11-26，9 个 agy acp 进程同时在跑）：每条约 8 秒（7.6–9.2 s），`agy changelog` 0.8 秒；全部 `conversation_id` 为空、`num_turns: 0`，没有和 acp 冲突。** 因此：
  - 超时 30 秒；同时最多跑 4 个；同一命令正在跑时，新请求复用同一个结果，不再起进程。
  - 缓存：`/usage`、`/credits` 60 秒；`/config`、`/permissions`、`/hooks`、`/skills` 10 分钟（页面上有"刷新"）。
  - 预取：应用启动后在后台取一次 `/usage` 和 `/credits`（不挡启动）；每个回合结束后刷新 `/usage`；打开"agy 配置"页时并行取那 4 条。
  - 加载中显示"正在向 agy 查询…（约 8 秒）"，不留白。
  - 退出码 2（API key 登录没有账户额度）显示"当前登录方式没有账户额度，用量请去 AI Studio 查看"。
- 真实输出样本已存进仓库：`test/fixtures/agy-cli/`（`usage`、`credits`、`config`、`permissions`、`hooks`、`skills`、`model`、`effort` 的 JSON，`initialize.json`，`changelog-head.txt`）。解析器和测试以它们为准。
- 只读命令的 JSON 结构是 agy 的输出约定，不是 ACP 协议，升级可能变：解析失败时显示原始 `response` 文本（制表符分隔），不崩。
- 发送内容块要求 agy `promptCapabilities` 声明支持；不支持的类型（如 audio）不提供入口。
- 现有约定：i18n 字典双语齐全；测试 TDD；`docs/PROGRESS.md` 每个任务后更新。

## 6. 做法与取舍（Approaches）

**设置放在哪里**
- A. 主窗口内整页，左侧分类（**选这个**，作者的判断，用户未反对）：和 CCD 一致，实现最省，风格统一。
- B. 独立设置窗口：更像传统软件，但要第二个渲染进程和窗口间通信，工作量大。
- C. 弹出对话框：用量页的进度条和统计表放不下。

**用量 / 额度数据**
- A. 官方只读命令 `agy -p "/usage"` + 本应用本地回合日志（**用户 2026-11-26 选定**）。
- B. 调 agy 进程内本地服务 `GetUserStatus`：能拿到更多字段，但不是公开接口，违背"只走官方接口"的原则，放弃。
- C. 只用界面现有数据现算：没有额度、重启即丢，放弃。

**账户操作**
- 只读展示（登录方式、套餐、积分）走官方数据，确定要做。
- 退出登录 / 切换登录方式：ACP 声明了 `auth.logout` 能力和 `authenticate`（按 `authMethods` 的 id），由 agy 自己走浏览器授权。**影响是全局的**：退出后本机所有用 agy 的地方（含反重力桌面端、命令行）都会退出。是否做、做的话放多深的确认，待用户决定（见下）。

**用户的决定（2026-11-27）**
1. 账户页做"退出登录 / 切换登录方式"，带确认框（见 G3）。
2. agy 配置本块只读；能不能改留到第 4 块再定。
3. 允许用 Claude / GPT 组的额度做真机测试（Claude Sonnet 4.6）：M1 验收第 3、4、5 项现在做；附件的真机表现在本块做完后验收时确认。

## 7. 留给实现者决定的
- 设置页各组件拆分、具体样式（沿用现有 CCD 风格 token）。
- 只读命令的缓存和并发实现细节（满足 §5 的上限即可）。
- `usage-log.jsonl` 的字段名、轮转策略（建议超过 5 MB 时按月切分）。
- 斜杠菜单 / @ 菜单的键盘交互细节（参考 PillMenu 已有的方向键和 Esc 处理）。
- 文件搜索的匹配算法（子串或模糊均可）。
