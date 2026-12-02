# 第 2 块验收清单（Git：Changes、Diff、行评论、Create PR、Worktree）

- 日期：2026-11-28（清单写好，尚未开始验收）
- 分支：`block2`（从 `main` 切出）
- 自动化：全部测试通过、typecheck 和 lint 干净（数字见 `docs/PROGRESS.md`）
- 实施记录：`docs/block2-ledger.md`（每个任务的提交、全部 Ruling、延后的次要问题）

**规则**：下面"不耗额度"的项目可以直接做；"耗额度"的每一项开始前先问用户。应用要在用户自己的终端里启动（Claude Code 沙箱会重定向 AppData）：

```powershell
npm run dev
```

测试仓库用一个临时目录，不要用真实项目，例如在项目下 git 忽略的 `.superpowers/` 里建：

```powershell
git init .superpowers\sample-pr-repo; cd .superpowers\sample-pr-repo; "hello" > a.txt; git add .; git commit -m init
```

## 一、不耗额度（不发消息）

| # | 项目 | 怎么做 | 预期 | 结果 |
|---|---|---|---|---|
| 1 | Changes 卡片 | 打开测试仓库里的一个旧会话；在仓库里改一个文件、新建一个文件 | 右栏出现 Changes 卡片，`+N -M` 和文件列表正确；窗口回到前台后刷新 | |
| 2 | Diff 面板 | `Ctrl+Shift+D`；拖左边缘调宽；切 All / Uncommitted / Commits；换 Compare against | 面板在对话区和右栏之间；宽度记住；三种范围和基准切换都对；"vs main · 领先 / 落后"正确 | |
| 3 | 排版选项 | ⚙ 菜单切 Split、隐藏空白、按词高亮 | 分栏对齐；`-w` 生效；改动的词被高亮 | |
| 4 | 文件菜单 | 某文件的 `⋯`：复制路径、在资源管理器中显示、打开、Attach to chat；对 `.exe` / `.bat` 文件点"打开" | 前三项正常；Attach 往输入框插入 `@路径`；可执行文件只在资源管理器里显示、不运行；最后一个文件的菜单在窗口底部向上弹出、不被遮挡 | |
| 5 | 行评论（不发送） | 点行号旁 `+` 写一条；拖选几行写一条；切会话再切回 | 评论显示在对应行下；输入框上方出现"2 条评论将随下一条消息发送"；切回后还在 | |
| 6 | PR 按钮状态 | 在没有 GitHub 远程的测试仓库里看 Diff 面板按钮；再在一个有 GitHub 远程的仓库里看 | 菜单三项和"会消耗额度"提示正确；`gh` 未装 / 未登录时有提示；Manually create PR 在未推送时提示"请先推送" | |
| 7 | 归档 | 侧栏会话右键 → Archive；底部 Archived (N) 展开 → Unarchive；运行中的会话 | 归档后从列表消失、出现在 Archived 里；取消归档回到原组；运行中不能归档并有说明 | |
| 8 | 设置 → Git | 改分支前缀、切 worktree 位置（项目内 / 自定义） | 输入非法前缀时提示、不保存；自定义位置走文件夹选择 | |
| 9 | Worktree 创建（到发送前） | 欢迎页选测试仓库，打开 Worktree 开关，选源分支，输入第一条消息后**在发出前**点 Stop（或观察进度后停在"创建会话"之前） | 逐步进度显示；Stop 后输入框内容还在；`.agy/worktrees/` 下的半成品和新分支被清掉；`.git/info/exclude` 里有 `.agy/` | |
| 10 | worktree 已清理的会话（只 load） | 手动把某 worktree 会话的记录状态改成 removed（或等 GC），再打开它 | 顶部提示"这个会话的 worktree 已被清理"，输入框禁用；若 agy 拒绝加载，显示只读空状态。**这一项会调 agy `session/load`，不发 prompt，但仍先问用户** | |

## 二、耗额度（每项先问用户）

| # | 项目 | 怎么做 | 预期 | 结果 |
|---|---|---|---|---|
| 11 | Worktree 会话第一条消息 | 第 9 项不点 Stop，让它发出 | 会话在 worktree 目录里跑；侧栏和原文件夹在同一组、显示分支名；右栏 Session 卡片显示 Worktree 和源分支 | |
| 12 | 带评论的消息 | 写两条评论后发一句话 | agy 回显后，对话里显示成评论卡片（不出现 `<review-comments>` 字样）；重开会话仍是卡片；agy 能看懂评论 | |
| 13 | Commit changes | 有未提交改动时点 Commit changes | 对话里显示 `/commit` 小标签；agent 只提交、不推送 | |
| 14 | Create PR / Create draft PR | 在一个可以随意建 PR 的测试 GitHub 仓库里点 | 显示 `/create-pr`（或 `--draft`）；agent 按顺序提交、推送、查已有 PR、`gh pr create`；回复里的 `<pr-created>` 显示成 PR 卡片；按钮变成 View PR；Changes 卡片显示 `PR #N · Open` | |
| 15 | 没有 GitHub 远程 | 在没有远程的测试仓库里点 Create PR | agent 先查 `gh auth status`，用选择题问用户关联已有 / 新建私有 / 新建公开仓库 | |
| 16 | 重复点击 | Create PR 点两下 | 只发出一条消息 | |

## 验收记录（2026-12-02，Claude Code 在用户终端里启动应用、通过 CDP 驱动）

**环境**：agy 1.5.18；账号现在只有 Gemini 组（Gemini 4 Hydrogen，周额度 100%），**没有 Claude 组**，选 Claude 模型会被 agy 拒绝（`Unknown model ID`）。用户同意耗额度项改用 Gemini 4 Hydrogen（11–16 项，每项只发很短的消息）。测试仓库：`.superpowers/sample-pr-repo`（git 忽略）。

| # | 结果 | 说明 |
|---|---|---|
| 1 | 通过 | Changes 卡片 `+4 -1`、`M a.txt` / `A c.txt`；窗口焦点事件后刷新；提交后卡片仍按基准显示 |
| 2 | 通过（拖宽未测） | `Ctrl+Shift+D` 打开；All / Uncommitted / Commits 都对；`vs main · 1 ahead` 正确；提交后 Uncommitted 范围只剩未提交文件（O1 修复在真实窗口里生效）；拖左边缘调宽没测 |
| 3 | 通过 | Split 分栏；隐藏空白后只有空白改动的 b.txt 从列表消失；按词高亮（"there"） |
| 4 | 通过（向上弹出未测） | Copy path / Show in file manager / Open with default app / Attach to chat 都在；Attach 往输入框插入 `@zz-last.txt`；对 `evil.bat` 点打开，脚本没有运行（标记文件没生成）；底部菜单是否向上弹出没测到（菜单下方有空间，向下展开且没被遮挡） |
| 5 | 通过（拖选未测） | 行号旁 `+` 写了两条；提示条"2 comments will be sent with your next message"；切会话再切回还在；拖选多行没测 |
| 6 | 通过 | 无 GitHub 远程：提示"This repository has no GitHub remote."；加上 GitHub 远程但没推送：Manually create PR 提示"Push the branch first, then try again."；菜单里有 Create draft PR / Manually create PR，旁边有"会消耗额度"说明（`gh` 未装 / 未登录的提示没测，本机 gh 已登录） |
| 7 | 通过 | Archive → 出现在 Archived (N)；Unarchive 回到原组；运行中的会话菜单里 Archive 置灰，提示"A running session can't be archived" |
| 8 | 通过（自定义位置未测） | 非法前缀 `bad prefix~^` 显示错误、没保存；`qa` 保存成功，已改回 `agy`；"自定义文件夹"会弹系统选择框，没测 |
| 9 | 通过（取消点是人为的） | 真机上创建太快，没法在界面里点 Stop；改用 IPC 在创建后立刻 `cancelWorktree`：被拒绝为 "worktree creation was cancelled"，`.agy/worktrees/` 没留目录、没留分支；`.git/info/exclude` 里有 `.agy/`（正常创建后确认） |
| 10 | 通过 | 先归档 worktree 会话（归档不会立即删 worktree，等 30 天清理）；手动把 `worktrees.json` 里该记录的 status 改成 `removed`，重启应用，取消归档后打开：顶部提示 "This session's worktree has been cleaned up"，侧栏标"worktree cleaned up"，输入框禁用，Session 卡片显示 "worktree cleaned up" |
| 11 | 通过 | Worktree 开关 → 会话在 `.agy/worktrees/reply-with-just-the-word-ok-do-cf96` 里跑；侧栏和 sample-pr-repo 同组、显示分支 `agy/reply-with-…`；Session 卡片有 Worktree 标记和 Source branch main |
| 12 | 通过 | agy 回显后对话里是评论卡片（`a.txt:1` / `c.txt:1` + Show code），没有 `<review-comments>` 字样；agy 逐条回应了评论 |
| 13 | 通过 | 对话里显示 `/commit` 小标签；agent 查 status/diff、提交，没有推送（本仓库也没有远程）；Commit changes 按钮在没有未提交改动时变灰并提示 |
| 14 | 通过 | 经用户同意建了私有测试仓库 `example-owner/sample-pr-repo`（agent 走第 15 项的选择题，选私有）；对话里显示 `/create-pr`；agent 按顺序 `gh auth status` → `gh repo create --private` → 推送 main 和 feat/diff-test → `gh pr create`；回复里的 PR 显示成 PR 卡片（PR #1），顶部按钮变成 View PR ↗，右栏 Changes 卡片显示 `PR #1 · Open`。推送第一次卡住：git 走 Git Credential Manager 等 GitHub 登录、没有窗口；我给测试仓库加了本地 `credential.helper = !gh auth git-credential`（只改这个仓库，没动全局）后继续。Create draft PR 没单独测 |
| 15 | 通过 | 没有远程时点 Create PR：agent 先 `gh auth status`、`gh repo view sample-pr-repo`，然后用选择题问"Create a private repository (Recommended) / Create a public repository / Link an existing repository"；**没有选，按 Esc 停止**，没有建任何仓库 |
| 16 | 通过 | 对 Create PR 连点两下，对话里只有一条 `/create-pr` |

**验收中发现的问题（都不阻塞合并，待用户决定是否修）**
1. 欢迎页"最近文件夹"里出现了 worktree 目录（`reply-with-just-the-word-ok-do-c…`）：创建 worktree 会话后，worktree 路径被记成了"上次使用的文件夹"。预期应该只记原项目文件夹。
2. Diff 面板打开时，输入框里的模型按钮被右边裁掉一截（"Gemini 4 Hydroger"），窗口约 1440 宽时就能看到。
3. agy 1.5.18：点开反重力桌面端的旧会话（如 "Greeting And Hello"）会报 `Session not found: … belongs to another app (app data dir "antigravity") and cannot be loaded or resumed here`。和第 2 块无关，是 agy 对其他应用会话的限制；应用侧没有友好提示（只在日志里看到错误）。
4. 工具提示：CDP 的真鼠标点击对弹出菜单项有时不生效（用 `element.click()` 才行），更像自动化问题，不是界面问题。
