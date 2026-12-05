# 插件

Antigravity Desktop 有一个插件宿主：插件在**构建时**加入应用，能往界面里的固定位置（插槽）加东西、给会话加提示词片段和宿主工具、调用自己主进程里的方法。本仓库自带的插件清单是空的，所以开源构建里只能看到宿主本身：设置 › 插件（空状态）、回复的悬停工具条（复制）、选中文字的右键菜单（复制）、右栏"文件"卡片的文件菜单（在文件管理器中显示）。

## 一个插件由两半组成

| 半边 | 类型定义 | 作用 |
|---|---|---|
| 主进程 | `src/main/plugins/types.ts` 的 `MainPlugin` | 启动 / 停止、IPC 方法、按会话的功能（提示词片段 + 工具）、工具处理函数、自己的存储 |
| 渲染进程 | `src/renderer/src/plugins/api.ts` 的 `RendererPlugin` | 往插槽里放组件和菜单项 |

两边共用的类型和辅助函数在 `src/shared/plugin-api.ts`（`PluginManifest`、`PluginToolDef`、`isPluginId`、`toolNameFor`、`featureKey`）。两半的 `manifest` 要一致（同一个 `id`）。

### 主进程半边

- `activate(host)`：插件被打开（或应用启动时已是打开状态）时调用。`host` 提供：
  - `store`：插件自己的目录 `userData/plugins/<id>/` 里的 JSON 读写（`read(name, fallback)` / `write(name, value)`，原子写）。插件不得写这个目录以外的应用数据。
  - `broadcast(event, data)`：发给渲染进程半边（`RendererHost.onEvent` 收到）。
  - `onWindowFocus(cb)`、`appWindow()`、`sessionCwd(sessionId)`、`send(sessionId, text)`（走正常的发送 / 排队）。
  - `activate` 最多等 10 秒（`ACTIVATE_TIMEOUT_MS`）。超时的插件在设置 › 插件里标为失败，不算打开，发送、新建、加载会话不再等它；它之后才完成的话，宿主会调一次 `deactivate()` 收拾，期间它拿到的 `host` 失效（`broadcast` 不发、`onWindowFocus` 不订阅、`send` 被拒绝）。关掉再打开会重试。
- `deactivate()`：插件被关掉时调用。
- `methods`：渲染进程用 `host.call(method, ...args)` 调用；只有已打开的插件的方法会被放行。
- `features`：按会话开关的功能。每个功能有 `id`、`label`、`defaultOn()`、`prompt`（追加到系统提示词）、`tools`（宿主工具定义）。
- `tools`：工具处理函数，键是**不带**插件 id 前缀的工具名。处理函数里仍应检查功能是否开着，作为兜底。

### 渲染进程半边（插槽）

| 插槽 | 位置 | 拿到什么 |
|---|---|---|
| `titlebarItems` | 标题栏右侧 | `host` |
| `messageActions` | agent 回复的悬停工具条（"复制"之后） | `run({ sessionId, text })`，`text` 是回复的原始 Markdown |
| `selectionMenuItems` | 对话区选中文字的右键菜单（"复制"之后） | `run({ sessionId, text })` |
| `fileMenuItems` | 右栏"文件"卡片每个文件的 `⋯` 菜单（"在文件管理器中显示"之后） | `run({ sessionId, path })`，`path` 是绝对路径 |
| `composerBanners` | 输入框上方，额度横幅之后 | `host`、`sessionId` |
| `promptBlocks` | 用户消息里的带标签文本块 | 声明 `tag` 和 `render({ label, text })` |
| `toolCards` | 对话里插件工具调用的位置 | `host`、`sessionId`、`item`（工具项）、`args`（工具参数，去掉 `toolSummary`） |
| `settingsSection` | 设置 › 插件里该插件卡片的下方 | `host` |

每个插件组件都包在一个错误边界里：组件出错只会隐藏它自己，应用照常工作。菜单项和工具条按钮的 `run` 抛异常或返回被拒绝的 Promise 时只记日志。

渲染进程的 `RendererHost` 提供：`lang`、`call`、`send`、`toast`、`addReference`、`onEvent`、`revealPath`、`activeSession()`、`openSettings()`。插件被关掉后，这些调用不再起作用（`call` / `send` 返回被拒绝的 Promise）。

注意：插槽组件在**首次渲染时或 `useLayoutEffect` 里**读宿主状态，可能还是上一份"已打开插件"清单；在 `useEffect` 里读是最新的。

### 参考块（`addReference` + `promptBlocks`）

`host.addReference(sessionId, { tag, label, text, chars? })` 往该会话的输入框里加一个"参考"药丸（"label · 约 N 字"，可删除）。N 默认是 `text` 的长度；`text` 开头带了插件自己加的说明时，可以用 `chars`（非负整数）只算用户的内容，说明照样发出去。发送时参考块按下面的格式放在消息正文前面，发送成功后清掉，失败时保留：

```
<tag label="...">
...
</tag>

正文
```

`label` 和 `text` 里的 `< > & "` 会被转义。对话里（实时和 `session/load` 回放一样）宿主从用户消息开头识别出这些块，交给声明了该 `tag` 的插件的 `promptBlocks.render` 显示；插件关掉后，这些块原样显示成文字。

### 工具卡片（`toolCards`）

插件工具在 agy 侧的名字是 `mcp_agyhost_<id>_<tool>`。`toolCards` 的键用 `toolNameFor(id, tool)`（即 `<id>_<tool>`；只写 `<tool>` 也认）。插件打开且有对应卡片时，对话里显示卡片（所有视图模式）；否则显示普通工具行。

## 按会话的功能和重新加载

agy 只在 `session/new` / `session/load` 时接收系统提示词和宿主工具，中途改不了。所以：

- 输入框的模式菜单里有"技能"分组，每个功能一行开关。欢迎页里的开关值作为新会话的初始值。
- 会话中途切换开关（或插件总开关变化）时，宿主重新加载受影响的会话：空闲时立刻加载，加载期间输入框上方显示"正在应用设置…"，发送的消息进队列；正在运行（或有挂起的审批 / 提问卡片）时等这一回合结束再加载，并提示"本回合结束后生效"。
- 按会话的开关加载失败时退回原值，错误显示在该会话里；插件总开关打开后启动失败的，在设置 › 插件里显示为失败，可以再关掉。

## 怎么接入

插件放在本仓库以外的一个目录里，目录下有两个文件：

- `registry.main.ts`：`export const mainPlugins: MainPlugin[]`
- `registry.renderer.ts`：`export const rendererPlugins: RendererPlugin[]`

构建（或 `npm run dev`）前设置环境变量 `AGY_PRIVATE_PLUGINS=<目录>`（绝对路径，或相对本仓库根目录）。构建时别名 `@plugins/main`、`@plugins/renderer` 会指向这两个文件；不设时指向本仓库里的空清单（`src/main/plugins/registry.ts`、`src/renderer/src/plugins/registry.ts`）。插件代码不能 import 应用内部的 `@renderer/...` 模块，只用上面列出的类型和宿主 API。

## 命名规则

- 插件 id：`^[a-z][a-z0-9]{1,30}$`（小写字母开头，不含连字符，因为它要拼进工具名）。
- 工具名：`<id>_<tool>`（宿主自动加前缀），agy 侧为 `mcp_agyhost_<id>_<tool>`。agy 的工具名最长 64 字符，所以 `<tool>` 最多 `64 - 13 - id 长度` 个字符（id 31 字符时最多 20）。宿主启动插件前用 `pluginProblem` 检查 id 和每个工具的全名，不合规的插件不启动，设置 › 插件里显示失败原因。
- 参考块标签：必须以 `<id>-` 开头（例如 `myplugin-note`）。不符合的 `addReference` 会被忽略并记一条警告，渲染时也不认。
- 功能键：`<id>.<featureId>`（`featureKey`）。

## 硬约束（插件同样适用）

- 不读 `~/.gemini/oauth_creds.json`、`~/.gemini/google_accounts.json`。
- 不写 `~/.gemini/config/mcp_config.json`、`~/.gemini/antigravity/mcp_config.json`。
- 会消耗 agy 额度的操作，先征得用户同意。
- 插件工具和内置宿主工具一样由宿主自动放行（不弹审批卡片），所以工具处理函数只做插件自己的事。只放行已打开的插件实际注册的工具名（`FeatureService.hasTool`），不是所有 `mcp_agyhost_` 开头的名字：用户自己配的、名字以 `agyhost_` 开头的 MCP 服务器照常弹审批卡片。
- 外部程序由插件自己启动（参数数组、不经 shell），宿主不代管。

## 检查私有内容没有进仓库

`scripts/check-private-leak.mjs` 在 `git ls-files` 列出的文件里做不区分大小写的子串搜索，词表来自环境变量 `AGY_PRIVATE_TERMS`（逗号分隔，不写进仓库）：

```powershell
$env:AGY_PRIVATE_TERMS = "词1,词2"; node scripts/check-private-leak.mjs
```

命中时打印 `文件:行` 并以 1 退出；没有命中以 0 退出；变量为空时打印用法并以 2 退出。
