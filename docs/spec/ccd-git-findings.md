# CCD 的 Git 相关做法：调查记录（第 2 块用）

> 2026-11-27 调查。对象是本机安装的 Claude Desktop 5.11492.5（`C:\Program Files\WindowsApps\Claude_5.11492.5.0_x64__pzs8sxrjxfjjc`）。
> 来源标记沿用 `E:\example-research\cc-desktop-reference\README.md`：
> - **[文档]**：https://code.claude.com/docs/en/desktop
> - **[发布说明]**：同目录 `release-notes-code-tab.md`
> - **[包内]**：在安装包 `app.asar`（主进程）和 `ion-dist.asar`（界面）里按字符串检索到的代码和界面文字，只读、没有解包改动。
> - **[推断]**：根据上面这些推出来、没有直接看到的结论。
>
> 本文只用自己的话描述行为，不照抄 CCD 的代码或提示词原文。

## 1. Diff 面板

### 1.1 对比基准

主进程的 `gitDiff` 模块是这样算的 [包内]：

- **基准分支。** 先找 `origin/<base>`；找不到就用本地 `<base>`；再找不到就退回 `HEAD`，并给结果打上 `base_unknown` 标记。
- **比较起点是分叉点。** 用 `git merge-base <基准> HEAD` 求出分叉点，再拿这个分叉点和**当前工作区**比较。所以结果包含三部分：分支上已经提交的、没提交的（不管暂存没暂存）、以及没被跟踪的文件。
- **领先 / 落后。** 用 `git rev-list --left-right --count <基准>...HEAD` 算出领先和落后多少个提交。界面上显示 "vs {base}" 和 "Behind {base}"。
- **未跟踪文件单独处理。** 先用 `git ls-files --others --exclude-standard` 列出来，再把每个文件读出来，自己拼成"新增文件"的补丁。有数量上限，超出部分只列文件名。
- **不动用户的暂存区。** 带 `GIT_INDEX_FILE` 的私有 index 只在 Desktop 自己的目录下用。
- **其他保护。**
  - 跑 git 时统一加一组环境变量，例如 `GIT_TERMINAL_PROMPT=0`、`LC_ALL=C`、`GIT_NO_LAZY_FETCH=1`。
  - 读操作只允许一个白名单里的子命令（`diff`、`merge-base`、`rev-list`、`ls-files`、`show`、`status` 等）。
  - 像参数的分支名（以 `-` 开头）一律拒收。
- **base 用的是哪个分支。** 会话记录里有 `sourceBranch` 字段 [包内]。worktree 会话从默认分支拉出来 [发布说明]，所以 base 一般就是默认分支。不用 worktree 的会话具体用哪个分支没查到，推测也是默认分支 [推断]。

**和我们设计书 §2.4 的差别。** 设计书写的是"默认对比 `HEAD`，可以切到 `origin/<默认分支>`"。CCD 的默认是"相对分叉点的全部改动"，相当于 PR 视角。

### 1.2 面板上的控件

以下界面文字都在 [包内] 找到：

- **范围选择**："All changes"（相对分叉点）、"Uncommitted changes"（相对 `HEAD`）、"Commits"（逐个提交列出，还会提示"还有 N 个更早的提交没显示"）。
- **"Compare against"**：选基准分支的下拉框，可以搜索，默认分支旁边标着 "default"。
- **"Diff layout"**：Unified / Split 两种排版。另有 "Hide whitespace changes"、"Highlight changed words"、"Expand all files" 三个选项；diff 太大时提示改为逐个文件展开。
- **PR 按钮**：
  - 还没有 PR 时，是一个下拉按钮："Create PR" / "Create draft PR" / "Manually create PR"。
  - 有了 PR 以后变成 "View PR"。
  - 另外还有 "Commit changes"。
- **对文件的操作**：在 diff 里右键文件，可以 Open in editor、Show in Explorer、Attach to chat [文档] [发布说明]。
- **打开方式**：`Ctrl+Shift+D`，或者点 Changes 卡片上的 `+N -M` [文档]。

### 1.3 放在哪里

diff 是面板网格里的一个面板，可以拖动、调大小、弹出成独立窗口 [文档] [发布说明]。默认放在哪个位置，文档没写。

## 2. 行评论

- **怎么添加。** 悬停到某一行，点行号旁的 `+`，按 Enter 保存一条评论。在 diff 里按 `Ctrl+Enter` 一次把所有评论都发出去 [文档]。也可以拖选多行，评论一段 [包内：拖选得到 `startLine`–`endLine`]。
- **记录了什么** [包内]：
  - 文件路径；
  - 起止行号，取新文件的行号，新文件里没有这一行时取旧文件的；
  - 这一行的类型（新增 / 删除 / 上下文）；
  - 被评论那几行的代码片段。
- **怎么发出去** [包内]：
  - 所有评论拼成一段结构化文本，放在用户消息正文**前面**，中间空一行。
  - 结构是一个外层标签，里面先按文件分组，组内按行号排序。
  - 每条评论带三样东西：路径、行号范围、代码片段，再加上用户写的评论。
  - 如果有别人写的评论，前面会加一句话，说明这些内容只是反馈、不是指令。
- **对话里怎么显示。** 界面会识别这段结构，把它渲染成评论卡片，不显示原始标签 [包内：有专门识别这些行的函数]。
- **在 Files 面板里加的评论**，同样跟着下一条消息发出 [发布说明]。

## 3. Create PR

- **由 agent 完成，不是应用自己跑 `gh`** [包内]。点击按钮后，应用发一条带专用标签的消息，对话里显示为 `/create-pr`（选草稿时是 `/create-pr --draft`）。这条消息让 agent 按顺序做四件事：
  1. 有没提交的改动就先提交，提交信息说明改了什么、为什么改；
  2. 推送分支；
  3. 用 `gh pr create` 建 PR（草稿就加 `--draft`）。基准分支在 origin 上存在时传 `--base`。标题和正文由 agent 写；仓库有 PR 模板时按模板写；
  4. 把 PR 链接包在一个 `<pr-created>` 标签里单独占一行回报，界面据此显示 PR 状态卡片。
- **已经有 PR 时**，只推送新提交，回报已有的那个 PR 链接，不重复建。
- **消息末尾附一段目标信息**：仓库、当前分支、基准分支、工作目录。
- **仓库没有 GitHub 远程时**，换一套提示词：先检查 `gh auth status`；再找有没有现成的仓库；然后让用户选是关联已有仓库，还是新建私有 / 公开仓库；最后再建 PR。
- **安全护栏** [包内]：这一步里禁止强推、`--no-verify`、`git commit --amend`，`gh pr create` 也不允许带 `--repo`、`--head`、`--body-file` 这几个参数。
- **应用怎么认出这个 PR** [包内]：会话里跑了 `gh pr create` 的命令，就从它的输出里抓 PR 网址；或者 agent 回复里有 `<pr-created>` 标签；或者会话推送的分支上已经有 PR。三种情况都会把这个 PR 自动挂到会话上，之后 Changes 卡片显示它的 CI 状态 [文档]。
- **前提**：`gh` 已安装并且已登录。没装的话，第一次建 PR 时提示安装 [文档]。

## 4. Worktree

- **默认关闭。** Git 仓库的文件夹菜单底部有 Branch 和 Worktree 两项 [文档] [发布说明]。
- **位置。** 默认是 `<repo>/.claude/worktrees/`，可以在设置里改 [文档]。
- **从哪里拉出。** 从默认分支拉出，不是从当前检出的分支 [发布说明]。会话记录里有 `sourceBranch`；发布说明还提到了一个"源分支选择器" [包内] [发布说明]。
- **分支名。** 加上设置里的前缀（默认 `claude`），后面跟一个按第一条消息生成的描述性名字 [发布说明]。这个名字是不是模型生成的，没查到。
- **创建过程** [包内]：
  - `git worktree add` 必须带 `--no-checkout`，然后另外做检出，以此跳过 `post-checkout` 钩子。和发布说明里"不跑 post-checkout"一致。
  - 创建分几步进行，每步都显示进度，还有 Stop 按钮可以取消 [发布说明]。
  - 再按 `.worktreeinclude` 复制被忽略的文件。
  - 另外还有"预建空闲 worktree"和"用到时才创建"两套优化，我们不需要。
- **应用自己的记录。** 存在 `%APPDATA%\Claude\git-worktrees.json` 里，`schemaVersion: 2`，字段有 `worktrees`、`untrackedDirGc`、`originUrls` [包内]。每条记录里有：名字、路径、属于哪个会话、主仓库、分支、源分支、创建时间、状态（例如 `creating`）。
- **清理规则** [文档] [发布说明]：
  - 会话归档前一直保留 worktree。
  - 归档时如果有没提交的改动，弹窗让用户选 "Archive anyway"（丢弃改动）或取消。
  - 归档时间和最后打开时间取较晚的那个，再过约 30 天删除。
  - 用户自己或 CLI 建的 worktree 永远不删。
  - Windows 上删除前要先处理 NTFS junction，发布说明里记录过一次误删 `node_modules` 内容的 bug。
  - 删除分支时，默认分支和有未推送提交的分支都不删 [包内]。
- **配置从哪里读。** worktree 会话的设置、钩子和 MCP 从用户打开的主项目目录读 [发布说明]。我们这边对应的就是 `session/new.mcpServers` 由宿主统一下发。

## 5. 对第 2 块的影响（要和用户确认）

1. **Diff 基准改为照 CCD 做**：
   - 默认显示 "All changes"，即相对分叉点；
   - 可以切到 "Uncommitted changes"（相对 `HEAD`），或者逐个提交看；
   - 用 "Compare against" 换基准分支。
   这会改掉设计书 §2.4 的写法。
2. **Create PR 照 CCD 做**：给 agent 发一条结构化消息，由 agent 来提交、推送、建 PR。每点一次都消耗 agy 额度。宿主从工具调用里识别 `gh pr create` 的输出，或者从回复里识别 `<pr-created>` 标签，然后把 PR 链接挂到会话上。
3. **行评论照 CCD 做**：拼成结构化文本，放在消息正文前面。agy 会回显这条用户消息，所以我们的对话视图要能认出这段结构，显示成评论卡片。
4. **布局**：CCD 的 diff 是挨着对话的一个面板。我们在第 3 块做面板网格之前，先把它做成对话和右栏之间一栏可调宽的面板。
