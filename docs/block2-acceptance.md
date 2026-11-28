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
