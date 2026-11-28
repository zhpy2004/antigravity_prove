# 第 2 块设计：Git（Changes 卡片、Diff 面板、行评论、Create PR、Worktree）

- 日期：2026-11-28
- 状态：已确认（用户 2026-11-28 批准）
- 前置：M1 和第 1 块已合并到 `main`（362 个测试通过）。本块从 `main` 切分支 `block2`。
- 依据：`docs/spec/ccd-git-findings.md`（CCD 做法调查记录）。用户 2026-11-28 决定：**各项都照 CCD 的做法**，因此本文在 Diff 基准上改写了设计书 §2.4。

## 1. 为什么做、做给谁

用户的目标是完全替代 Antigravity 桌面端，交互对齐 Claude Code Desktop（CCD）。现在 agy 改了哪些文件，只能在对话里一条条工具调用里看；看不到整个分支相对主干改了什么，不能对着代码行给 agent 提意见，建 PR 要自己去命令行，也没法让一个会话在独立的分支目录里干活、不碰主目录。

本块做完后：右栏能看到改动总量和文件列表；点开 Diff 面板能按 CCD 的方式看全部改动、未提交改动或单个提交；能在代码行上写评论，随下一条消息发给 agent；一个按钮让 agent 提交、推送、建 PR；新会话可以选择在 worktree 里跑，用完按规则清理。

## 2. 目标

### G1 主进程 Git 模块（所有 Git 读写的唯一入口）
- 新目录 `src/main/git/`。所有 git 调用都走一个 `runGit(cwd, args, opts)`：`execFile('git', args)`（PATH 上的 git，本机 2.47.1），参数数组、不经过 shell，`windowsHide`，有超时和输出上限（沿用 `file-search.ts` 的写法）。
- 统一环境变量：`GIT_TERMINAL_PROMPT=0`、`LC_ALL=C`、`GIT_NO_LAZY_FETCH=1`、`GIT_OPTIONAL_LOCKS=0`（只读命令不抢 index 锁）。
- **只读命令白名单**：`rev-parse`、`symbolic-ref`、`for-each-ref`、`merge-base`、`rev-list`、`diff`、`show`、`log`、`ls-files`、`status`、`worktree list`、`remote`、`config --get`、`check-ignore`。不在白名单的读请求直接拒绝。
- **写命令只有这几种，各自单独封装、不对渲染进程开放任意参数**：`worktree add / remove / prune`、新 worktree 里的检出、`branch -d`（只删本应用建的分支，见 G9）、往 `.git/info/exclude` 追加一行。**绝不**改主目录的 index、工作区或当前分支；提交、推送一律由 agent 在对话里做（G5）。
- 分支名、提交号这类从渲染进程传来的参数：以 `-` 开头一律拒绝；只接受 `git check-ref-format` 合法的名字或 40 位十六进制。
- 不是 Git 仓库、没装 git 时返回明确状态（`not_repo` / `no_git`），界面据此隐藏或提示，不报错。

### G2 Diff 的对比基准（照 CCD）
- **基准分支**：
  - worktree 会话：创建时记下的源分支（G7）。
  - 普通会话：仓库默认分支。取法依次为 `refs/remotes/origin/HEAD` 指向的分支 → 本地存在的 `main` → `master` → 都没有就退回 `HEAD` 并标记 `base_unknown`。**作者的判断**：CCD 对普通会话用哪个分支没查到，这里推定为默认分支（调查记录 §1.1 已标为推断）。
  - 用户可以在 "Compare against" 里换成任意本地或远程分支，选择按会话记住（存进 `userData/session-git.json`）。
- **比较起点**：基准分支优先用 `origin/<base>`，没有就用本地 `<base>`；`git merge-base <基准> HEAD` 求出分叉点，再拿分叉点和**当前工作区**比较。
- **三种范围**（Diff 面板顶部切换）：
  - **All changes**（默认）：分叉点 → 工作区。包含分支上已提交的、暂存的、未暂存的，以及未跟踪的文件。
  - **Uncommitted changes**：`HEAD` → 工作区，加上未跟踪的文件。
  - **Commits**：列出分叉点之后的提交（最多 50 个，更早的显示"还有 N 个更早的提交"），点一个只看该提交自己的改动（`git show`）。
- **领先 / 落后**：`git rev-list --left-right --count <基准>...HEAD`，面板顶部显示 "vs main · 领先 3 · 落后 2"。只显示，不做 pull / rebase。
- **未跟踪文件**：`git ls-files --others --exclude-standard` 列出，主进程读出内容自己拼成"新增文件"补丁。上限：最多 200 个、单文件 1 MB；超出的只列文件名并标"未展开"。二进制文件（含 NUL 字节）只显示"二进制文件"。
- **不动用户的暂存区**：所有比较都用 `git diff <commit>`（直接比工作区），不需要私有 index。
- **不自动 fetch**（作者的判断）：`origin/<base>` 用本地已有的远程引用，不联网。CCD 是否会 fetch 没查到；不 fetch 就不会卡在网络或凭据上。面板上显示所用的基准引用名，用户自己知道新旧。

### G3 右栏 Changes 卡片
- 位置：右栏现有 Session / Context / Files 卡片之后（`RailCards.tsx` 新增 `ChangesCard`）。
- 内容：标题行 `Changes  +N -M`（All changes 范围的总增删行数，未跟踪文件按行数计入）；下面是改动文件列表（状态字母 A/M/D/R + 相对路径 + 每个文件的 `+n -m`），最多显示 20 个，多了显示"还有 N 个"。
- 点 `+N -M` 打开 Diff 面板；点某个文件打开面板并滚动到该文件。
- 不是仓库：卡片显示"不是 Git 仓库"；没有改动：显示"没有改动"。
- 刷新时机（作者的判断，CCD 没查到）：打开会话时；该会话一个 `edit` / `execute` 类工具调用完成后（防抖 1 秒）；回合结束时；窗口重新获得焦点时；Diff 面板开着时每 10 秒一次。同一会话同时只跑一次计算，新的请求合并。
- 设计书 §1.3 里这张卡片的 PR 列表、CI 状态、`⋮` 菜单属于 M5，本块不做；本块只在卡片底部显示已绑定 PR 的链接和状态（G5）。

```
┌ Changes            +128 -40 ┐
│ M  src/main/git/diff.ts  +80 -12 │
│ A  src/shared/diff-parse.ts +40  │
│ D  old/legacy.ts           -28   │
│ PR #12 · Open  ↗                │
└─────────────────────────────────┘
```

### G4 Diff 面板
- **位置**（作者的判断，第 3 块做面板网格之前的过渡）：对话区和右栏之间的一栏，左边缘可拖动调宽（宽度存 `app-settings.json`），最小 420px；窗口太窄时对话区优先保留 480px。`Ctrl+Shift+D` 开关，点 Changes 卡片也能打开。面板开关是全局的，内容跟着当前会话走。
- **顶部**：

```
┌ [All changes ▾]  vs main ▾ · 领先 3 · 落后 2        [⚙] [Commit changes] [Create PR ▾] [×] ┐
│ 12 个文件  +128 -40                                         [全部展开] [全部收起]       │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ ▾ src/main/git/diff.ts                                              +80 -12    ⋯        │
│   12  12 │   const a = 1                                                                 │
│   13     │ - const b = 2                                                                 │
│       13 │ + const b = 3                                                                 │
│  [+]  14 │ + const c = 4      ← 悬停行号出现 +，拖选多行                                  │
```

  - 范围下拉：All changes / Uncommitted changes / Commits（G2）。
  - "vs main ▾"：Compare against 下拉，可搜索，默认分支旁标 "default"，列本地分支和 `origin/*`。
  - `⚙` 菜单：Diff layout（Unified / Split）、Hide whitespace changes（用 `git diff -w` 重算）、Highlight changed words、Expand all files。这些偏好存 `app-settings.json`。
  - 右侧按钮见 G5。
- **文件列表**：每个文件一个可折叠块，标题是路径（重命名显示 `旧 → 新`）、`+n -m`、`⋯` 菜单（复制路径、在资源管理器中显示、用系统默认程序打开、Attach to chat = 往输入框插入 `@相对路径`，复用第 1 块的 @ 引用）。
- **行渲染**：按 hunk 显示，左右两列行号（旧 / 新），hunk 头 `@@ … @@` 显示成分隔条。Split 模式左右两栏对齐。Highlight changed words：成对的删除 / 新增行之间按词做差异，高亮变化的部分。
- **大 diff 保护**（作者的判断，阈值留给实现者微调）：单文件超过 3000 行改动或补丁超过 1 MB 时默认折叠，显示"这个文件改动很大，点击展开"；总文件数超过 100 个时全部默认折叠。
- **解析**：主进程返回原始 unified diff 文本（`--no-color --no-ext-diff --no-textconv -M`），解析放 `src/shared/` 的纯函数（文件、hunk、行、行号、二进制、重命名），方便测试。现有 `Diff.tsx`（工具调用里的整段对比）保持不动。
- **空状态**：不是仓库 / 没改动 / 基准未知（`base_unknown` 时提示"没找到默认分支，正在和 HEAD 比较"）。

### G5 Create PR 和 Commit changes（照 CCD：由 agent 完成）
- **按钮**：
  - 还没有 PR：下拉按钮 "Create PR"（默认）/ "Create draft PR" / "Manually create PR"。
  - 已绑定 PR：变成 "View PR ↗"（系统浏览器打开）。
  - 另有 "Commit changes" 按钮，没有未提交改动时置灰。
  - 菜单里每项下方一行小字："会发一条消息给 agent，消耗额度"。**作者的判断**：不再另弹确认框（CCD 也没有），靠这行提示。
- **前置检查**（宿主做，不耗额度，结果缓存 60 秒）：`gh --version`（没装：按钮置灰，提示安装 GitHub CLI 并给链接）；`gh auth status`（没登录：提示在终端运行 `gh auth login`）；`git remote -v` 里有没有 github.com 远程（决定用哪套消息）。
- **Create PR / Create draft PR**：给当前会话发一条消息，走普通发送路径（回合在跑时进队列）。消息是本应用自己写的提示词（**不照抄 CCD 原文**），结构：
  1. 第一行是标记：`<agy-desktop-action name="create-pr" draft="false">`（草稿为 `true`），对话里据此把整条消息显示成一个小标签 `/create-pr` 或 `/create-pr --draft`，点开可看全文。
  2. 要 agent 依次做：有没提交的改动就先提交（提交信息写清改了什么、为什么）；如果当前就在基准分支上，先新建分支 `<前缀>/<简短描述>` 再提交（**作者的判断**，CCD 这一步没查到）；推送当前分支（需要时设上游）；用 `gh pr create` 建 PR，草稿加 `--draft`，基准分支在 origin 上存在时加 `--base <base>`；标题和正文由 agent 写，仓库有 PR 模板（`.github/pull_request_template.md` 等）就按模板；最后把 PR 网址单独一行写成 `<pr-created>网址</pr-created>`。
  3. 已经有 PR 时：只推送新提交，回报已有 PR 的网址，不重复建。
  4. 禁止：强推、`--no-verify`、`git commit --amend`；`gh pr create` 不得带 `--repo`、`--head`、`--body-file`。
  5. 末尾附目标信息：仓库（owner/name）、当前分支、基准分支、工作目录。
- **没有 GitHub 远程时**：换一套消息，要 agent 先查 `gh auth status`，再看 GitHub 上有没有同名仓库，然后用宿主的 `ask_choices` 工具问用户"关联已有仓库 / 新建私有仓库 / 新建公开仓库"，按回答设好远程，再走上面的流程。
- **Manually create PR**：不发消息、不耗额度。分支已推送（有上游且不领先上游）时，用系统浏览器打开 `https://github.com/<owner>/<repo>/compare/<base>...<branch>?expand=1`；没推送时提示"请先推送分支"。
- **Commit changes**：同样发一条带标记的消息（`name="commit"`，显示成 `/commit`），只要求 agent 提交当前所有改动、写清提交信息，不推送；同样的禁止项。
- **认出 PR 并挂到会话上**（主进程做，结果存 `userData/session-git.json`）：
  - 该会话的 `execute` 类工具调用里，命令文本含 `gh pr create`，且输出里有 `https://github.com/<owner>/<repo>/pull/<n>`；
  - 或 agent 回复里有 `<pr-created>网址</pr-created>`；
  - 或打开会话时（有 gh、已登录、GitHub 远程）`gh pr view <分支> --json url,number,state,isDraft` 查到当前分支已有 PR。
  - **PR 挂在"会话 + 分支"上**（作者的判断）：`session-git.json` 里按会话存 `{ branch, url, number }` 的列表。只有会话当前所在的分支有 PR 时，按钮才变成 "View PR"、卡片才显示它；用户在主目录切了分支就按新分支重新判断，切回来又能看到。同一文件夹里多个会话在同一分支上，看到的是同一个 PR，这是对的。
  - 绑定后 Changes 卡片和 Diff 面板显示 `PR #12 · Open / Draft / Merged / Closed`，状态在打开会话和回合结束时刷新。CI 状态属于 M5。
- **对话里显示**：agent 回复中的 `<pr-created>…</pr-created>` 渲染成一张 PR 小卡片（编号、链接），不显示原始标签。

### G6 行评论（照 CCD）
- **添加**：悬停 Diff 面板的某一行，行号旁出现 `+`；点它评论一行，或在行号栏拖选同一文件里连续的几行评论一段。下方展开输入框：Enter 保存、Shift+Enter 换行、Esc 取消。已存的评论显示在对应行下方，可以编辑、删除。
- **记录内容**：文件相对路径；起止行号（取新文件行号，新文件里没有这一行时取旧文件行号，并标 `side="old"`）；行类型（新增 / 删除 / 上下文）；被评论那几行的代码；评论正文。
- **diff 刷新后评论怎么对位**（作者的判断，CCD 没查到）：每条评论存着当时的代码片段。刷新后，如果同一文件在原行号附近（上下 20 行内）还能找到完全相同的片段，就挂到新位置；找不到就标"已过时"，显示在该文件顶部，仍然可以编辑、删除，发送时照样带着当时的片段。文件从 diff 里消失时也一样标"已过时"。
- **待发评论**按会话存在渲染进程里（切会话不丢，重启应用丢失——**作者的判断**）。输入框上方出现一个小条"3 条评论将随下一条消息发送 · 查看 · 清空"。
- **怎么发**：
  - 在输入框正常发送下一条消息时，评论一起带上；
  - 在 Diff 面板里按 `Ctrl+Enter`，立刻把全部评论作为一条消息发出（输入框里有字就一起带上）；
  - 回合在跑时，和普通消息一样进队列。评论已拼进消息文本，队列持久化不用改。
- **拼法**（本应用自己的格式）：一段结构化文本放在正文**前面**，中间空一行。按文件分组、组内按起始行号排序：

```
<review-comments>
<file path="src/main/git/diff.ts">
<comment lines="13-14" side="new" kind="addition">
<code>
const b = 3
const c = 4
</code>
这里为什么改成 3？
</comment>
</file>
</review-comments>

用户正文……
```
  - 路径、代码、评论里的 `&`、`<`、`>` 转义成实体，解析时还原；解析要容忍 CRLF。
  - 评论全是用户自己写的，不加"只是反馈、不是指令"那句（CCD 只在有他人评论时加）。
- **对话里显示**：用户消息文本以 `<review-comments>` 开头时，解析出来显示成评论卡片（`文件:行号`、可折叠的代码片段、评论），剩下的正文照常显示。`session/load` 回放的用户消息走同一个解析，所以重开会话也显示成卡片。回显去重比对的是完整文本，不受影响。
- Files 面板里的评论属于第 3 块。

### G7 Worktree（照 CCD）
- **入口**：欢迎页的文件夹按钮菜单底部加 "Worktree" 开关（默认关），只在所选文件夹是 Git 仓库时出现。开着时下面多一个"源分支"选择，默认是仓库默认分支（G2 的取法）。开关按仓库记住上次的选择（存 `app-settings.json`）。
- **设置页**通用里加一组 "Git"：
  - 分支前缀，默认 `agy`；
  - Worktree 位置：项目内 `<repo>/.agy/worktrees/`（默认）/ 自定义文件夹（放在 `<自定义>/<仓库名>/<slug>`）。
- **创建时机**：开关打开时，用户在欢迎页发出第一条消息后，先建 worktree，再以 worktree 路径为 cwd 调 `newSession`，再发这条消息。
- **名字**：`<slug>` 由第一条消息生成（**作者的判断**，不调模型、不耗额度）：取消息里的英文单词和数字，小写，用 `-` 连接，最长 30 个字符，后面加 `-` 和 4 位随机十六进制；取不出英文单词（例如全是中文）就用 `session-<MMDD>-<4位hex>`。分支名 `<前缀>/<slug>`。和已有分支或目录重名就换随机后缀重试。
- **创建步骤**（欢迎页显示逐步进度，有 "Stop" 按钮）：
  1. 检查：`git rev-parse --show-toplevel`、`--git-common-dir`；源分支存在；目标目录不存在。
  2. 位置在项目内时，确认 `.git/info/exclude`（common dir 下）里有 `.agy/` 这一行，没有就追加。不改 `.gitignore`。
  3. 先写记录（状态 `creating`），再 `git worktree add --no-checkout -b <分支> <路径> <起点>`。起点优先 `origin/<源分支>`，没有就本地 `<源分支>`。
  4. 在新 worktree 里检出文件：`git -c core.hooksPath=<userData/empty-hooks> checkout <分支>`（空目录做 hooksPath，跳过 `post-checkout` 等钩子）。
  5. 复制 `.worktreeinclude` 列的文件：文件用 gitignore 语法；只复制"同时匹配 `.worktreeinclude` 且被 git 忽略"的未跟踪文件，保持相对路径。不跟随也不复制符号链接和 NTFS junction。上限 2000 个文件或 200 MB，超出就停止复制并提示（作者的判断）。
  6. 记录状态改为 `ready`，建会话后写上会话 ID。
  - 任一步失败或点 Stop：杀掉正在跑的 git，按 G9 的安全删除流程删掉半成品目录和刚建的分支，记录标 `failed`，欢迎页显示原因，消息留在输入框里没发出。
- **应用自己的记录**：`userData/worktrees.json`，`{ schemaVersion: 1, worktrees: [...] }`，tmp 写入再 rename（沿用 `OwnSessions` 的写法）。每条：`id`、`path`、`repoRoot`、`branch`、`sourceBranch`、`startRef`、`sessionId`、`createdAt`、`lastOpenedAt`、`status`（`creating` / `ready` / `removing` / `removed` / `failed`）、`archivedAt`、`archiveConfirmedDirty`。
- **选的是仓库里的子文件夹时**（作者的判断）：worktree 照样按整个仓库建；会话的 cwd 用 worktree 里对应的子文件夹（`<worktree>/<相对路径>`），保持用户选的范围。记录里多存一个 `originFolder`（用户当初选的文件夹）。
- **侧栏分组**：`listSessions` 返回的会话，cwd 命中 worktree 记录时带上 `originFolder` 和 `branch`。侧栏按 `originFolder ?? cwd` 分组，所以 worktree 会话和在同一个文件夹里开的普通会话在同一组（普通会话仍按 cwd 分组，不改现有行为）；行上显示分支图标和分支名。
- **路径的相对基准**：Diff 面板和 Changes 卡片里的路径是 git 给的、相对仓库根目录；"Attach to chat" 插入的 `@` 路径换算成相对会话 cwd，文件不在 cwd 下面就用绝对路径。
- **右栏 Session 卡片**：普通仓库显示当前分支；worktree 会话再显示 "Worktree" 标记和源分支，路径可复制。
- **配置来源**：宿主注入的 MCP（`session/new.mcpServers`）和现在一样由宿主统一下发。agy 自己从 cwd 读的规则文件（`GEMINI.md`、`.agents/`）来自 worktree 的分支，主目录里没提交的规则文件要靠 `.worktreeinclude` 带过去——在设置页 Git 组下写一行说明。
- **打开 worktree 已被删除的会话**：先照常 `session/load`（不发 prompt、不耗额度），对话顶部提示"这个会话的 worktree 已被清理"，输入框禁用。agy 对 cwd 已不存在时怎么处理没实测；如果它拒绝加载，就显示"worktree 已清理，无法加载这段历史"的只读空状态，**不**改用主仓库目录做 cwd（那会让 agy 把主目录当成这个会话的目录），也不为加载临时重建空目录。实现时用一个临时测试仓库实测一次（只 load，不发 prompt），实测前照例先问用户。

### G8 归档（清理规则的前提）
CCD 的 worktree 清理挂在"归档"上，本应用目前没有归档，所以本块补一个最小版本：
- 侧栏会话行的右键菜单（和悬停时的 `⋯` 按钮）加 "Archive"。归档列表存 `userData/archived-sessions.json`（会话 ID + 归档时间），只影响本应用的侧栏，不动 agy 的数据。Antigravity 桌面端的会话也能归档（只是在本应用里隐藏）。
- 侧栏底部加 "Archived (N)"，展开后列出已归档会话，可以打开或 "Unarchive"。
- 归档 worktree 会话时，先在 worktree 里 `git status --porcelain`：
  - 干净：直接归档。
  - 有未提交改动：弹确认框，写明"有 N 个文件未提交，归档后这些改动会在清理 worktree 时丢失"，按钮 "Archive anyway" / 取消。选了 Archive anyway 就记 `archiveConfirmedDirty` 和当时改动的指纹。
- 正在运行的会话不能归档（按钮置灰并提示）。

### G9 清理规则（照 CCD）
- **何时删**：worktree 在会话归档前一直保留。归档后，取"归档时间"和"最后打开时间"中较晚的那个，过 30 天删除（期间打开过就重新计时；取消归档就不删）。检查时机：应用启动后 1 分钟、之后每 6 小时，在后台一个一个处理。
- **正在打开的不删**：会话此刻在应用里打开着（已 load），就跳过，等下次检查。
- **只删自己建的**：只处理 `worktrees.json` 里有记录、且状态是 `ready` 的条目；用户自己或命令行在 `.agy/worktrees` 下建的目录一律不碰。
- **删之前再查一次**：
  - 有未提交改动，而且不是归档时用户确认过的那些（指纹不同）→ 跳过，保留。
  - 目录里套着别的 worktree（`git worktree list --porcelain` 里有路径在它下面）→ 跳过。
- **安全删除**（Windows 重点）：
  1. 状态改为 `removing`。
  2. 从 worktree 根目录往下走，用 `lstat` 判断：遇到符号链接或 NTFS junction，只删链接本身，**绝不进入**；普通目录递归、普通文件删除。不用会跟随链接的递归删除。
  3. `git worktree remove --force <路径>`（目录已空时只清 git 的登记），再 `git worktree prune`。
  4. 删除失败（文件被占用等）：状态回到 `ready`，下次再试，不报错打扰用户。
- **删分支**：只删记录里本应用建的那个分支，并且同时满足：不是默认分支；没有在别的 worktree 检出；没有未推送的提交（`git rev-list <分支> --not --remotes` 为空）。用 `git branch -d`（不用 `-D`）。不满足就留着。
- 删完记录状态改为 `removed`（保留记录，侧栏据此显示"worktree 已清理"）。

## 3. 非目标（本块不做）
- Changes 卡片的 PR 列表、CI 状态、Auto-fix、Merge when ready、Auto-archive（M5）。
- CCD 文件夹菜单里的 "Branch"（在主目录里切分支、提交或暂存当前改动）；Saved Environment。
- 预建空闲 worktree、用到时才建 worktree 这类优化。
- Files 面板和其中的评论、面板网格、Diff 弹出独立窗口（第 3 块）。
- 应用自己执行提交、推送、建 PR（都交给 agent）；pull / rebase / fetch。
- 设置页里列出所有 worktree 并手动删除。
- Rewind（用户 2026-11-26 决定一期不做）。

## 4. 反目标（做到了也算失败）
- 宿主自己的 git 调用改动用户主目录的 index、工作区或当前分支。（这条管的是本应用的代码。用户点了 Commit changes / Create PR 之后，agent 在对话里提交、建分支、推送，是用户要求的、在对话里看得见的操作，和 CCD 一样允许，普通会话里就发生在主目录。）
- 删掉任何不是本应用建的 worktree、分支或文件；删除时跟随 junction 删到外面去（例如主目录的 `node_modules`）。
- 删掉用户没确认过的未提交改动。
- 没有用户点击就给 agent 发消息、消耗额度；打开面板、刷新改动这些操作耗额度。
- git 或 gh 卡在等密码、等输入上（界面一直转圈）。
- 拼 shell 字符串跑命令。
- 显示和 `git` 实际结果对不上的增删行数。

## 5. 约束
- 硬约束照旧：agy 只用 `%USERPROFILE%\.gemini\bin\agy.exe`；不读 `oauth_creds.json`、`google_accounts.json`；不写两个 `mcp_config.json`；任何耗 agy 额度的测试先问用户。
- 不加原生模块。Git 走 PATH 上的 `git` 命令（本机 2.47.1），`gh` 走 PATH（本机 2.89.0，已登录）。启动时探测一次版本，git 低于 2.25 视为不可用。
- 文件读写沿用现有做法：JSON 文件，tmp 写入再 rename。
- 超时：只读 git 命令 15 秒；`worktree add` 和检出 120 秒；`gh` 命令 15 秒。超时就杀进程、返回明确错误。
- 测试：TDD；Git 模块的测试在临时目录里用真 git 建仓库跑（不碰真实仓库）；diff 解析、评论拼装 / 解析、slug 生成、PR 网址识别、清理判断都写成纯函数单测；Windows junction 的删除要有一个真建 junction（`fs.symlinkSync(target, path, 'junction')`）的测试，确认目标目录内容还在。
- i18n 中英文齐全；`docs/PROGRESS.md` 每个任务后更新。
- Create PR、Commit changes 的真机验收会消耗额度，到时候先问用户。

## 6. 做法与取舍（Approaches）

用户 2026-11-28 决定**各项都照 CCD**。各处考虑过的做法：

**Diff 基准**
- A. 照 CCD：默认"相对分叉点的全部改动"，另有未提交、逐提交两种范围，可换基准分支（**选这个**）。看到的就是 PR 会包含的内容。
- B. 设计书 §2.4 原写法：默认相对 `HEAD`，可切到 `origin/<默认分支>`。agent 一提交，改动就从面板里消失，不适合看整个分支，放弃。

**Create PR**
- A. 照 CCD：发一条结构化消息，agent 提交、推送、`gh pr create`，宿主从输出认出 PR（**选这个**）。标题和正文由 agent 根据改动写，能顺手处理没提交的改动和没有远程的仓库；代价是每次点击耗额度。
- B. 宿主直接跑 `gh pr create`：不耗额度，但宿主写不出像样的标题和正文（除非用 `--fill` 只拿提交信息），也处理不了没提交的改动，放弃。

**行评论怎么带给 agent**
- A. 照 CCD：拼成结构化文本放在消息正文前面（**选这个**）。不依赖 agy 的额外能力，队列、回放都不用改。
- B. 作为单独的内容块（`resource`）发：agy 回显和回放行为没实测，对话里难以还原成卡片，放弃。

**Git 怎么调**
- A. 调 `git` 命令（**选这个**）：和现有 `file-search.ts` 一致，worktree、merge-base 全支持。
- B. nodegit：原生模块，违反约束。C. isomorphic-git：没有 worktree，大仓库慢。都放弃。

**Diff 面板放在哪**
- A. 对话区和右栏之间一栏可调宽（**选这个**，过渡到第 3 块的面板网格）。
- B. 替换对话区：看 diff 时看不到对话，写评论不方便。C. 放进右栏：太窄。都放弃。

## 7. 分阶段（作者的判断）
在一个分支 `block2` 上做，计划分四段，每段结束都跑全部测试、typecheck、lint，并做一次不耗额度的冒烟：
1. Git 模块 + 只读 diff + Changes 卡片 + Diff 面板（G1–G4）；
2. 行评论（G6）；
3. Commit changes / Create PR / PR 绑定（G5）；
4. 归档 + Worktree + 清理（G7–G9）。

耗额度的真机验收（Create PR、Commit changes、带评论的消息）放到最后统一做，到时先问用户。时间不够要砍时，从第 4 段的次要项砍起（自定义 worktree 位置、`.worktreeinclude` 的上限提示）。

## 8. 留给实现者决定的
- 组件拆分、样式（沿用现有 CCD 风格 token），Split 视图的对齐算法，按词高亮的差异算法（可以用纯 JS 依赖，不能是原生模块）。
- 大 diff、未跟踪文件、`.worktreeinclude` 复制的具体阈值（在本文给的量级内）。
- `session-git.json`、`worktrees.json`、`archived-sessions.json` 的字段细节和容错（读坏了就按空处理，只影响显示）。
- 刷新的防抖、合并实现；Changes 卡片和 Diff 面板共用一次计算结果。
- 从 `run_command` 工具调用里取命令文本的具体字段（以 `test/fixtures` 里的抓包为准）。
- 侧栏右键菜单的交互细节、Archived 列表的分页。
