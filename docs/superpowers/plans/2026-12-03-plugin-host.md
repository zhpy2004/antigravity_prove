# 插件宿主 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 主程序提供构建时接入的插件清单（开源版为空）、一组通用插槽、按会话的功能开关（开关一变就重新加载会话）和"设置 › 插件"一栏；开源版行为除三处小增强外不变。

**Architecture:** 插件分主进程和渲染进程两半，用 `manifest.id` 对上。两份清单分别通过别名 `@plugins/main`、`@plugins/renderer` 引入，默认指向本仓库里的空清单，设了 `AGY_PRIVATE_PLUGINS` 才换成外部目录里的同名文件。主进程侧 `PluginHost` 管启停、IPC 方法、存储和工具；`FeatureService` 管按会话的功能开关；`SessionManager` 在建会话 / 加载会话时把开着的功能的提示词片段和工具注入（工具经 agyhost 的环境变量传入），开关变化时重新加载会话。渲染侧 `PluginProvider` 把插件的组件挂到各插槽，每个插槽包错误边界。

**Tech Stack:** Electron 44 + React 19 + TypeScript，electron-vite 6，Vitest 5（node / jsdom 两个项目），Testing Library。不新增 npm 依赖。

**Spec:** `docs/superpowers/specs/2026-12-02-plugin-host-design.md`（用户 2026-12-03 批准）。

## Global Constraints

- 前置：`redesign` 分支已合并进 `main`（Task 0 检查）。本计划在新分支 `plugin-host` 上做。
- 硬约束（对插件同样适用）：agy 只用 `%USERPROFILE%\.gemini\bin\agy.exe`；不读 `~/.gemini/oauth_creds.json`、`~/.gemini/google_accounts.json`；不写 `~/.gemini/config/mcp_config.json`、`~/.gemini/antigravity/mcp_config.json`；会耗 agy 额度的步骤先问用户。本计划只有 Task 12 的探针会建会话 / 加载会话，不发 prompt。
- **本仓库被 git 跟踪的任何文件（代码、测试、文档、提交信息）都不写任何私有插件的名字、id 或行为。** 只用"插件""测试用假插件 `fake`"这类中性说法。
- 不新增 npm 依赖；不改已有 IPC 方法的语义（`newSession` 只加一个可选参数）。
- 插件 id：`^[a-z][a-z0-9]{1,30}$`（不含连字符，因为它要拼进工具名；比设计文档 §4.3 更严，见 Ruling R1）。插件工具在 agy 侧的名字是 `mcp_agyhost_<id>_<tool>`。插件的提示词块标签必须以 `<id>-` 开头。
- 插件存储目录：`userData/plugins/<id>/`，每个文件一个 JSON，写法同 `session-config.ts`（写 `.tmp` 再 rename）。
- 按会话的功能开关存 `userData/session-features.json`：`{ version: 1, sessions: { [sessionId]: { [featureKey]: boolean } } }`，`featureKey = "<pluginId>.<featureId>"`。
- 插件总开关存 `app-settings.json` 的 `plugins: Record<id, { enabled: boolean }>`，缺省视为开启。
- 重新加载：空闲立即；运行中、或有挂起的审批 / 提问时等回合结束、续发队列之前；总开关影响的会话同时最多 2 个；失败则开关退回原值并在会话里显示错误。
- 所有新界面文字进 `src/renderer/src/i18n.ts`，中英文齐全。新增可点元素可用键盘操作。
- 每个任务 TDD；任务结束跑 `npx vitest run`、`npm run typecheck`、`npm run lint` 全部干净再提交。
- 写源文件用编辑工具，不用 Bash heredoc。不在 Bash / PowerShell 工具里启动应用或读真实 userData（AppData 被沙箱重定向），启动应用用用户的终端。
- 偏离计划的决定记在 git 忽略的 `.superpowers/sdd/2026-12-03-plugin-host/progress.md` 的 `Ruling:` 行；每个任务完成后更新 `docs/PROGRESS.md`（中性措辞）。

## Review Focus

1. **重新加载时有一张"稍后回答"的提问卡片（`deferredAsks`）**：卡片仍可回答，回答照旧作为新消息发出。→ Task 4 测试 `reload keeps deferred asks answerable`。
2. **回合运行中切换开关、队列里还有消息**：回合结束后先重新加载，再续发队列；续发的消息已经用新的功能集合；按过 Esc 的回合照旧不续发。→ Task 4 测试 `pending reload runs before the queue continues`、`cancelled turn reloads but does not continue the queue`。
3. **插件代码出错**（`activate` 抛异常、工具处理函数抛异常、组件渲染抛异常）：应用照常；工具给 agent 返回 `isError` 文字；出错的插槽只隐藏自己。→ Task 2 测试 `activate failure disables only that plugin`、Task 3 测试 `plugin tool error returns an error result`、Task 6 测试 `a throwing slot hides itself`。
4. **用户消息里出现看着像插件块的文字**（块不在开头、标签属于已关闭 / 不存在的插件、标签没闭合）：原样显示成普通文字，不吞内容。→ Task 10 测试 `unknown or malformed blocks stay as text`。
5. **插件关掉后，对话里已有它的工具调用（含回放）**：退回普通工具行，且在普通视图下也能看到（不被"隐藏宿主工具"的过滤吞掉）；插件开着时显示插件卡片。→ Task 11 测试 `disabled plugin tool falls back to a tool row`、`plugin tool cards show in normal view`。

---

## File Structure

共享（`src/shared/`）
- `plugin-api.ts`（新）：两侧都用的类型：`MessageText`、`PluginManifest`、`PluginToolDef`、`SessionFeatureInfo`、`PluginInfo`、`isPluginId`、`toolNameFor`、`featureKey`。
- `plugin-build.ts`（新）：`pluginAliases(env, root)`，给 electron-vite 和 vitest 配置用。
- `prompt-blocks.ts`（新）：插件提示词块的序列化和拆分。
- `types.ts`（改）：`HostEvent` 加 `reload`；`SessionView` 加 `applying?`。
- `ipc-contract.ts`（改）：新方法和 `HostBroadcast` 新成员。
- `app-settings.ts`（改）：`plugins` 字段。
- `transcript.ts`（改）：处理 `reload` 事件。

主进程（`src/main/`）
- `plugins/registry.ts`（新）：`export const mainPlugins: MainPlugin[] = []`。
- `plugins/types.ts`（新）：`MainPlugin`、`MainHost`、`ToolContext`、`SessionFeature`。
- `plugins/plugin-store.ts`（新）：`PluginStore`（插件私有 JSON 存储）。
- `plugins/plugin-host.ts`（新）：`PluginHost`。
- `plugins/session-features.ts`（新）：`SessionFeatureStore`。
- `plugins/feature-service.ts`（新）：`FeatureService`。
- `bridge/system-prompt.ts`（改）：`buildAgyhostServer` 接受额外工具。
- `permissions.ts`（改）：`mcp_agyhost_` 前缀一律自动放行。
- `session-manager.ts`（改）：注入、插件工具转发、重新加载。
- `index.ts`（改）：组装、IPC 分发、窗口焦点事件。
- `resources/agyhost-mcp.mjs`（改）：读 `AGY_HOST_EXTRA_TOOLS`。
- `preload/index.ts`（改）。

渲染（`src/renderer/src/`）
- `plugins/registry.ts`（新）：`export const rendererPlugins: RendererPlugin[] = []`。
- `plugins/api.ts`（新）：`RendererPlugin`、`RendererSlots`、`RendererHost`、`MenuItem`、`MessageAction`。
- `plugins/PluginProvider.tsx`（新）：上下文、`usePlugins()`、`SlotBoundary`、toast。
- `plugins/references-store.ts`（新）：按会话的待发参考块。
- `components/MessageActions.tsx`（新）：回复悬停工具条。
- `components/SelectionMenu.tsx`（新）：对话区选中文字右键菜单。
- `components/TitleBar.tsx`、`Chat.tsx`、`RailCards.tsx`、`Composer.tsx`、`Welcome.tsx`、`App.tsx`（改）。
- `settings/PluginsSection.tsx`（新）、`settings/SettingsPage.tsx`（改）。
- `i18n.ts`、`styles.css`（改）。
- `preview.tsx`（改）：`?page=plugins`。

构建 / 配置：`electron.vite.config.ts`、`vitest.config.mts`、`tsconfig.node.json`、`tsconfig.web.json`、`eslint.config.mjs`（改）。

测试：`test/fixtures/plugins/fake.main.ts`、`test/fixtures/plugins/fake.renderer.tsx`（新，测试用假插件 id `fake`）；各任务的测试文件见任务内。

文档 / 脚本：`docs/plugins.md`（新）、`scripts/check-private-leak.mjs`（新）。

---

### Task 0: 前置检查和分支

- [ ] **Step 1:** `git log --oneline main..redesign` 应为空（`redesign` 已合并）。不为空就停下问用户。
- [ ] **Step 2:** `git switch -c plugin-host main`；建 `.superpowers/sdd/2026-12-03-plugin-host/progress.md`（被 git 忽略）。

---

### Task 1: 插件类型、空清单和构建接入

**Files:**
- Create: `src/shared/plugin-api.ts`, `src/shared/plugin-build.ts`, `src/main/plugins/types.ts`, `src/main/plugins/registry.ts`, `src/renderer/src/plugins/api.ts`, `src/renderer/src/plugins/registry.ts`
- Modify: `electron.vite.config.ts`, `vitest.config.mts`, `tsconfig.node.json`, `tsconfig.web.json`
- Test: `test/shared/plugin-api.test.ts`, `test/shared/plugin-build.test.ts`

**Interfaces:**
- Produces（`src/shared/plugin-api.ts`）：
  ```ts
  export type MessageText = { zh: string; en: string }
  export interface PluginManifest { id: string; name: MessageText; version: string; description: MessageText; private?: boolean }
  export interface PluginToolDef { name: string; description: string; inputSchema: Record<string, unknown> }
  export interface PluginInfo extends PluginManifest { enabled: boolean; failed?: string }
  export interface SessionFeatureInfo { key: string; pluginId: string; featureId: string; label: MessageText; on: boolean }
  export function isPluginId(s: string): boolean                 // ^[a-z][a-z0-9]{1,30}$
  export function toolNameFor(pluginId: string, tool: string): string   // `${pluginId}_${tool}`
  export function featureKey(pluginId: string, featureId: string): string // `${pluginId}.${featureId}`
  ```
- Produces（`src/main/plugins/types.ts`）：
  ```ts
  export interface SessionFeature { id: string; label: MessageText; defaultOn(): boolean; prompt: string; tools: PluginToolDef[] }
  export interface ToolContext { sessionId: string; cwd: string }
  export interface MainHost {
    pluginId: string
    store: PluginStore                              // Task 2
    broadcast(event: string, data?: unknown): void  // → HostBroadcast { type: 'plugin', pluginId, event, data }
    onWindowFocus(cb: (focused: boolean) => void): () => void
    send(sessionId: string, text: string): Promise<'sent' | 'queued'>
    appWindow(): import('electron').BrowserWindow | null   // 主窗口（插件需要读写它的位置时用）
    sessionCwd(sessionId: string): string | null           // 已打开会话的文件夹
  }
  export interface MainPlugin {
    manifest: PluginManifest
    activate(host: MainHost): void | Promise<void>
    deactivate?(): void
    methods?: Record<string, (...args: unknown[]) => unknown>
    features?: SessionFeature[]
    tools?: Record<string, (args: Record<string, unknown>, ctx: ToolContext) => unknown> // 键为未加前缀的工具名
  }
  ```
- Produces（`src/renderer/src/plugins/api.ts`）：
  ```ts
  export interface MenuItem<C> { id: string; label: MessageText; icon?: React.ReactNode; run(ctx: C): void }
  export type MessageAction = MenuItem<{ sessionId: string; text: string }>
  export interface RendererHost {
    pluginId: string; lang: 'zh' | 'en'
    call<T = unknown>(method: string, ...args: unknown[]): Promise<T>
    send(sessionId: string, text: string): Promise<'sent' | 'queued'>
    toast(t: { text: string; action?: { label: string; run(): void } }): void
    addReference(sessionId: string, ref: { tag: string; label: string; text: string }): void
    onEvent(cb: (event: string, data: unknown) => void): () => void
    revealPath(path: string): Promise<void>
    activeSession(): { sessionId: string; cwd?: string } | null
    openSettings(): void   // 打开 设置 › 插件
  }
  export interface RendererSlots {
    titlebarItems?: React.ComponentType<{ host: RendererHost }>[]
    messageActions?: MessageAction[]
    selectionMenuItems?: MenuItem<{ sessionId: string; text: string }>[]
    fileMenuItems?: MenuItem<{ sessionId: string; path: string }>[]
    composerBanners?: React.ComponentType<{ host: RendererHost; sessionId: string }>[]
    promptBlocks?: { tag: string; render: React.ComponentType<{ label: string; text: string }> }[]
    toolCards?: Record<string, React.ComponentType<{ host: RendererHost; sessionId: string; item: ToolItem; args: Record<string, unknown> }>>
    settingsSection?: React.ComponentType<{ host: RendererHost }>
  }
  export interface RendererPlugin { manifest: PluginManifest; slots: RendererSlots }
  ```
- Produces（`src/shared/plugin-build.ts`）：`pluginAliases(env: Record<string, string | undefined>, root: string): { main: string; renderer: string; dir: string | null }`——返回 `@plugins/main`、`@plugins/renderer` 要指向的文件和外部插件目录。`env.AGY_PRIVATE_PLUGINS` 非空时 `dir` 为该目录（相对路径按 `root` 解析），两个文件为 `<dir>/registry.main.ts`、`<dir>/registry.renderer.ts`；否则 `dir` 为 `null`，两个文件为 `<root>/src/main/plugins/registry.ts`、`<root>/src/renderer/src/plugins/registry.ts`。只用字符串拼接（`/` 分隔，去掉末尾 `/` 或 `\`；以盘符或 `/`、`\` 开头视为绝对路径），不 import `path`（web 的 tsconfig 也包含 `src/shared`）。
- 外部插件目录约定放在仓库根目录下的 `private-plugins/`（用 `.git/info/exclude` 忽略，**不写进 `.gitignore`**），这样它的代码和测试直接用本仓库的 `node_modules`，只有一份 React。

- [ ] **Step 1: 写失败测试** `test/shared/plugin-api.test.ts`：`isPluginId` 接受 `fake`、`a1`，拒绝 `Fake`、`a`、`a-b`、`1a`、32 个字符的串；`toolNameFor('fake','echo') === 'fake_echo'`；`featureKey('fake','x') === 'fake.x'`。`test/shared/plugin-build.test.ts`：没设变量 / 空串时 `dir === null` 并指向本仓库两个 registry；设成 `E:\\priv\\` 时 `dir === 'E:\\priv'`，文件为 `E:\\priv/registry.main.ts`、`E:\\priv/registry.renderer.ts`；设成 `private-plugins` 且 `root = 'E:/repo'` 时 `dir === 'E:/repo/private-plugins'`。
- [ ] **Step 2:** `npx vitest run test/shared/plugin-api.test.ts test/shared/plugin-build.test.ts` → FAIL（模块不存在）。
- [ ] **Step 3: 实现**上面的类型和函数；两个 `registry.ts` 导出空数组（`mainPlugins`、`rendererPlugins`）。
- [ ] **Step 4: 接别名**：`electron.vite.config.ts` 在 `main.resolve.alias` 和 `renderer.resolve.alias` 里加 `'@plugins/main'` / `'@plugins/renderer'`（取 `pluginAliases(process.env, __dirname)`）；`vitest.config.mts` 同样加，并且 `dir` 非空时多两个测试项目：`private-node`（node 环境，`<dir>/test/main/**/*.test.ts`、`<dir>/test/shared/**/*.test.ts`）和 `private-renderer`（jsdom，`<dir>/test/renderer/**/*.test.{ts,tsx}`，setupFiles 复用 `test/renderer/setup.ts`）；`eslint.config.mjs` 给 `private-plugins/**` 和 `test/fixtures/plugins/**` 加 `no-restricted-imports`：只许从本仓库 import `src/shared/plugin-api`、`src/shared/types`、`src/main/plugins/types`、`src/renderer/src/plugins/api`、`src/renderer/src/plugins/PluginProvider`，其余 `src/**` 一律禁止；`electron-builder.yml` 的排除项加 `private-plugins`（插件代码只经打包产物进入安装包，源码目录不进）；`tsconfig.node.json` 加 `baseUrl: "."`、`paths: { "@plugins/main": ["src/main/plugins/registry.ts"] }`，`tsconfig.web.json` 的 `paths` 加 `"@plugins/renderer": ["src/renderer/src/plugins/registry.ts"]`。
- [ ] **Step 5:** 测试 PASS；`npm run typecheck`、`npm run lint` 干净；`npx electron-vite build` 成功（不设 `AGY_PRIVATE_PLUGINS`）。
- [ ] **Step 6: Commit** `feat: plugin types, empty registries and build-time aliases`

---

### Task 2: PluginHost（主进程：启停、存储、IPC 方法）

**Files:**
- Create: `src/main/plugins/plugin-store.ts`, `src/main/plugins/plugin-host.ts`, `test/fixtures/plugins/fake.main.ts`
- Test: `test/main/plugin-host.test.ts`

**Interfaces:**
- Consumes: Task 1 的类型。
- Produces:
  ```ts
  export class PluginStore {
    constructor(dir: string)                       // userData/plugins/<id>
    read<T>(name: string, fallback: T): T          // 文件 <name>.json；缺失或损坏返回 fallback
    write(name: string, value: unknown): void      // .tmp + rename；name 只许 [a-z0-9-]{1,40}
  }
  export class PluginHost {
    constructor(o: {
      plugins: MainPlugin[]
      dataDir: string                               // userData/plugins
      isEnabled(id: string): boolean                // 读设置
      broadcast(pluginId: string, event: string, data?: unknown): void
      send(sessionId: string, text: string): Promise<'sent' | 'queued'>
      appWindow(): import('electron').BrowserWindow | null
      sessionCwd(sessionId: string): string | null
      log?(msg: string): void
    })
    start(): Promise<void>                          // 激活所有已启用插件
    setEnabled(id: string, on: boolean): Promise<void>  // activate / deactivate；不负责重新加载会话
    list(): PluginInfo[]
    active(): MainPlugin[]                          // 已启用且激活成功的
    call(pluginId: string, method: string, args: unknown[]): Promise<unknown>
    windowFocus(focused: boolean): void
  }
  ```
- 测试用假插件 `test/fixtures/plugins/fake.main.ts`：`export const fakeMain: MainPlugin`，id `fake`；`methods.echo(x) => x`、`methods.boom() => { throw new Error('boom') }`；`features: [{ id: 'note', label, defaultOn: () => false, prompt: 'FAKE_NOTE_PROMPT', tools: [{ name: 'note', description: 'x', inputSchema: { type: 'object' } }] }]`；`tools.note(args, ctx) => ({ got: args, sessionId: ctx.sessionId })`；`activate` 把调用次数记在导出的 `fakeCalls` 对象里，方便断言。另导出 `badMain`（id `bad`，`activate` 抛异常）。

- [ ] **Step 1: 写失败测试** `test/main/plugin-host.test.ts`（临时目录用 `os.tmpdir()`）：
  - `starts enabled plugins only`：`isEnabled` 对 `fake` 返回 false 时 `fakeCalls.activate === 0`，`list()` 里 `enabled: false`。
  - `activate failure disables only that plugin`：`[badMain, fakeMain]` 都启用，`start()` 不抛；`list()` 里 `bad` 有 `failed`，`active()` 只含 `fake`。
  - `call routes to an active plugin method`：`call('fake','echo',[3])` 得 3；`call('fake','nope',[])`、`call('other','echo',[])` 都 reject，消息含 `unknown plugin method`；插件被 `setEnabled('fake', false)` 后同样 reject。
  - `method errors are rejected, not thrown out of the host`：`call('fake','boom',[])` reject 消息 `boom`。
  - `setEnabled toggles activate and deactivate`。
  - `store round-trips and survives corrupt files`：写 `{a:1}` 读回；把文件改成 `{` 后读回 fallback；`write('../x', 1)` 抛错。
  - `windowFocus reaches subscribers and unsubscribe works`。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3: 实现**。`activate` 抛异常时记 `failed`（错误消息）、调用 `log`，该插件视为未激活；`MainHost.store` 为 `new PluginStore(join(dataDir, id))`；`call` 先查 `active()` 再查 `methods[method]`，用 `Object.hasOwn` 防原型链属性。
- [ ] **Step 4:** PASS；全套测试、typecheck、lint 干净。
- [ ] **Step 5: Commit** `feat: main-process plugin host with per-plugin storage`

---

### Task 3: 按会话功能和注入（提示词片段 + 工具）

**Files:**
- Create: `src/main/plugins/session-features.ts`, `src/main/plugins/feature-service.ts`
- Modify: `src/main/bridge/system-prompt.ts`, `src/main/permissions.ts`, `src/main/session-manager.ts`, `resources/agyhost-mcp.mjs`
- Test: `test/main/session-features.test.ts`, `test/main/plugin-injection.test.ts`, `test/main/agyhost-mcp.test.ts`（加用例）, `test/main/permissions.test.ts`（加用例）

**Interfaces:**
- Consumes: `PluginHost.active()`（Task 2）、`toolNameFor` / `featureKey`（Task 1）。
- Produces:
  ```ts
  export class SessionFeatureStore {              // userData/session-features.json，格式见 Global Constraints
    constructor(file: string)
    get(sessionId: string): Record<string, boolean> | undefined
    set(sessionId: string, features: Record<string, boolean>): void
  }
  /** SessionManager 用的端口（FeatureService 实现）。 */
  export interface PluginSessionPort {
    resolve(sessionId: string | null, initial?: Record<string, boolean>): Record<string, boolean> // 只含已激活插件的功能；顺序：已存 > initial > defaultOn()
    remember(sessionId: string, features: Record<string, boolean>): void
    contributions(features: Record<string, boolean>): { promptAppend: string; tools: PluginToolDef[] } // tools 的 name 已加 <id>_ 前缀
    callTool(name: string, args: Record<string, unknown>, ctx: ToolContext & { features: Record<string, boolean> }): Promise<unknown>
    hasTool(name: string): boolean                // 已加前缀的名字
  }
  export class FeatureService implements PluginSessionPort {
    constructor(o: { host: PluginHost; store: SessionFeatureStore })
    list(sessionId: string | null): SessionFeatureInfo[]   // 给渲染进程
    // setSessionFeature / onPluginToggled 在 Task 5 加
  }
  ```
- `buildAgyhostServer` 新增参数 `extraTools?: PluginToolDef[]`：非空时加环境变量 `AGY_HOST_EXTRA_TOOLS = JSON.stringify(extraTools)`；序列化后超过 16 000 字符就抛错（Windows 环境变量单个上限约 32 767）。
- `SessionManagerDeps` 新增 `plugins?: PluginSessionPort`；`SessionState` 新增 `features: Record<string, boolean>`；`newSession(cwd: string, initialFeatures?: Record<string, boolean>)`。
- `permissions.ts`：`routePermission` 对名字以 `mcp_agyhost_` 开头的工具一律自动放行（保留 `AUTO_ALLOW_TOOLS` 导出，内容不变）。
- `agyhost-mcp.mjs`：启动时解析 `AGY_HOST_EXTRA_TOOLS`（解析失败当空）；`tools/list` 返回内置三个 + 额外工具；额外工具的 `tools/call`：参数去掉 `toolSummary` 后原样转发宿主，结果以 `JSON.stringify(result ?? null)` 作为文本返回；宿主返回非 200 时 `isError: true`，文本为宿主的错误消息。

- [ ] **Step 1: 写失败测试**：
  - `session-features.test.ts`：`set` 后新实例 `get` 读回；文件损坏时 `get` 为 `undefined` 且 `set` 能覆盖。
  - `plugin-injection.test.ts`（用 `fakeMain` + 假 `acp`，仿照 `session-manager.test.ts` 的替身）：
    - `feature off: no prompt and no tool`：`newSession('C:/p')` 时 `acp.newSession` 收到的 systemPrompt 等于 `SYSTEM_PROMPT_APPEND`，agyhost spec 的 env 里没有 `AGY_HOST_EXTRA_TOOLS`。
    - `feature on: prompt appended and tool passed`：`newSession('C:/p', { 'fake.note': true })` 时 systemPrompt 以 `SYSTEM_PROMPT_APPEND` 开头并含 `FAKE_NOTE_PROMPT`，env 的 JSON 含 `name: 'fake_note'`；`remember` 被调用。
    - `load uses remembered features`：store 里记 `{ 'fake.note': true }` 后 `loadSession` 同样注入。
    - `plugin tool calls reach the plugin`：`handleBridgeCall(hostKey, 'fake_note', { a: 1 })` 返回 `{ got: { a: 1 }, sessionId }`。
    - `plugin tool refused when its feature is off`：功能关时同一调用 reject，消息含 `not enabled`。
    - `plugin tool error returns an error result`：插件工具抛错时 `handleBridgeCall` reject（桥会转成 500，agyhost 转成 `isError`）。
    - `unknown tool still rejects`。
  - `agyhost-mcp.test.ts`：设 `AGY_HOST_EXTRA_TOOLS` 启动脚本，`tools/list` 有 4 个工具；调用额外工具时转发的 body 不含 `toolSummary`，结果文本是 JSON；`AGY_HOST_EXTRA_TOOLS='{'` 时仍只有 3 个工具。
  - `permissions.test.ts`：`mcp_agyhost_fake_note` 自动放行；`mcp_other_x` 照旧询问。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3: 实现**。`FeatureService.contributions` 按插件在清单里的顺序拼提示词，片段之间空一行；`callTool` 先查功能开着（`features[featureKey]`），再调插件的 `tools[原名]`，异常原样抛出。`SessionManager.handleBridgeCall` 的 `default` 分支：`this.deps.plugins?.hasTool(tool)` 时转发，否则照旧 `unknown tool`。
- [ ] **Step 4:** PASS；全套测试、typecheck、lint 干净。
- [ ] **Step 5: Commit** `feat: per-session plugin features injected as prompt and agyhost tools`

---

### Task 4: 开关变化后重新加载会话

**Files:**
- Modify: `src/main/session-manager.ts`, `src/shared/types.ts`, `src/shared/transcript.ts`
- Test: `test/main/feature-reload.test.ts`, `test/shared/transcript.test.ts`（加用例）

**Interfaces:**
- Produces:
  - `HostEvent` 新增 `| { kind: 'reload'; phase: 'start' } | { kind: 'reload'; phase: 'done'; configOptions: ConfigOption[] } | { kind: 'reload'; phase: 'failed'; message: string }`。
  - `SessionView` 新增 `applying?: boolean`。
  - `SessionManager.reloadSession(sessionId: string): Promise<'reloaded' | 'deferred'>`：会话运行中、或有 `pendingPerms` / `pendingAsks` 时记 `reloadPending` 并返回 `'deferred'`；否则立即重新加载（复用 `doLoadSession(sessionId, cwd)`），成功返回 `'reloaded'`，失败抛错。
  - `SessionManager.loadedIds(): string[]`。
- 行为：
  - 重新加载期间 `reloading = true`，`send()` 把消息放进队列（同运行中）；加载前后各发一次 `reload` 事件（`start`；`done` 带最新 `configOptions`，或 `failed` 带消息）。
  - 加载成功后，若会话空闲且队列非空，按现有规则续发一条（`queue.shift` + `startTurn`）。
  - `endTurn` 里，发出 `turn_end` 之后若 `reloadPending`：先清掉标记并重新加载，加载完再按原有规则决定是否续发（`sendNowId` 优先；`stopReason !== 'end_turn'` 或按过 Esc 则不续发）。加载失败时不续发，发 `failed`。
  - `track(...)` 继承 `prev.deferredAsks` 和 `prev.features`（现在只继承 `allow`、`fullAccess`、`config`）。
- `applyHostEvent`：`reload/start` → `emptyView(id, { cwd, title, tierName, configOptions, source })` 加 `loading: true, applying: true`；`done` → `loading: false, applying: false`，换上 `configOptions`；`failed` → `loading: false, applying: false`，追加 notice `Error: <message>`。

- [ ] **Step 1: 写失败测试** `test/main/feature-reload.test.ts`（假 `acp` 的 `loadSession` 可控 resolve / reject）：
  - `idle session reloads at once`：返回 `'reloaded'`；事件依次 `reload/start`、`reload/done`；`acp.loadSession` 被调一次且拿到新的提示词。
  - `running session defers until the turn ends`：运行中返回 `'deferred'`，回合结束后才调 `loadSession`。
  - `pending reload runs before the queue continues`：运行中排队一条消息，回合 `end_turn` 结束 → `loadSession` 先于下一次 `acp.prompt`。
  - `cancelled turn reloads but does not continue the queue`。
  - `send during reload is queued`。
  - `reload keeps deferred asks answerable`：先造一个 deferred ask，再重新加载，`answerAsk` 仍把回答作为新消息发出。
  - `failed reload reports and does not continue`：`loadSession` reject → 事件 `reload/failed`，`reloadSession` reject。
- [ ] **Step 2: 写失败测试** `transcript.test.ts`：`reload start clears items but keeps cwd, title and config`；`reload done clears applying and sets config`；`reload failed adds an error notice`。
- [ ] **Step 3:** 运行 → FAIL。
- [ ] **Step 4: 实现**（只动 `session-manager.ts`、`types.ts`、`transcript.ts`）。
- [ ] **Step 5:** PASS；全套测试、typecheck、lint 干净。
- [ ] **Step 6: Commit** `feat: reload a session when its plugin features change`

---

### Task 5: IPC、设置字段和主进程组装

**Files:**
- Modify: `src/shared/ipc-contract.ts`, `src/shared/app-settings.ts`, `src/preload/index.ts`, `src/main/index.ts`, `src/main/plugins/feature-service.ts`
- Test: `test/main/ipc-contract.test.ts`（加用例）, `test/main/app-settings.test.ts`（加用例）, `test/main/feature-service.test.ts`

**Interfaces:**
- `AppSettings` 加 `plugins: Record<string, { enabled: boolean }>`（默认 `{}`；`normalizeSettings` 只保留 `isPluginId` 的键和布尔值；`mergeSettings` 按键合并）。
- `AgyMethod` / `AgyApi` 新增：
  ```ts
  pluginList(): Promise<PluginInfo[]>
  setPluginEnabled(id: string, on: boolean): Promise<void>
  pluginCall(pluginId: string, method: string, ...args: unknown[]): Promise<unknown>
  sessionFeatures(sessionId: string | null): Promise<SessionFeatureInfo[]>
  setSessionFeature(sessionId: string, key: string, on: boolean): Promise<'reloaded' | 'deferred'>
  newSession(cwd: string, features?: Record<string, boolean>): Promise<SessionInit>  // 加可选参数
  ```
- `HostBroadcast` 新增 `| { type: 'plugin'; pluginId: string; event: string; data?: unknown } | { type: 'plugins' }`（后者：插件列表或启用状态变了，渲染进程重新取 `pluginList`）。
- `FeatureService` 新增：
  ```ts
  setSessionFeature(sessionId: string, key: string, on: boolean, mgr: { reloadSession(id: string): Promise<'reloaded' | 'deferred'> }): Promise<'reloaded' | 'deferred'>
  // 记下新值 → reloadSession；失败则写回旧值并重新抛出
  reloadAll(ids: string[], mgr: { reloadSession(id: string): Promise<'reloaded' | 'deferred'> }, limit?: number): Promise<void>
  // 最多 limit（默认 2）个同时进行；单个失败不影响其他
  ```
- `index.ts`：`boot()` 里建 `PluginStore` 目录、`PluginHost`（`plugins: mainPlugins`、`isEnabled: id => settings.get().plugins[id]?.enabled !== false`、`broadcast` 发 `HostBroadcast { type: 'plugin' }`、`send: (id, t) => manager.send(id, t)`、`appWindow: () => mainWindow`、`sessionCwd: id => manager?.cwdOf(id) ?? null`，`SessionManager` 为此加 `cwdOf(sessionId: string): string | null`）、`SessionFeatureStore`、`FeatureService`，`start()` 放在 `startAgent()` 之前；`startAgent` 把 `plugins: featureService` 传给 `SessionManager`；`setPluginEnabled`：写设置 → `pluginHost.setEnabled` → 广播 `{ type: 'plugins' }` → `featureService.reloadAll(manager.loadedIds(), manager)`；`mainWindow` 的 `focus` / `blur` 调 `pluginHost.windowFocus`；`dispatch` 里新方法分别交给 `pluginHost` / `featureService` / `manager`。

- [ ] **Step 1: 写失败测试**：
  - `ipc-contract.test.ts`：5 个新方法通过 `isAgyMethod`。
  - `app-settings.test.ts`：`plugins` 缺省为 `{}`；`{ 'Bad-Id': { enabled: false }, fake: { enabled: 'x' } }` 规范化后为 `{}`；`mergeSettings` 按键合并。
  - `feature-service.test.ts`：`setSessionFeature` 成功时 store 是新值；`reloadSession` reject 时 store 退回旧值且 reject；`reloadAll` 5 个会话时同时进行的不超过 2 个（用计数的假 `reloadSession` 断言最大并发）；`list(null)` 给出默认值，`list(id)` 给出已存值。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3: 实现**（`index.ts` 无单元测试，靠 Step 5 冒烟）。
- [ ] **Step 4:** PASS；全套测试、typecheck、lint 干净。
- [ ] **Step 5: 冒烟**：用户终端里 `npm run dev`，日志有 `[dev] window.agy = object:<数字>`（数字比原来多 5），不发 prompt；结束后手动关掉 electron 进程。
- [ ] **Step 6: Commit** `feat: plugin IPC, settings field and main-process wiring`

---

### Task 6: 渲染侧插件宿主和"设置 › 插件"

**Files:**
- Create: `src/renderer/src/plugins/PluginProvider.tsx`, `src/renderer/src/settings/PluginsSection.tsx`, `test/fixtures/plugins/fake.renderer.tsx`
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/settings/SettingsPage.tsx`, `src/renderer/src/i18n.ts`, `src/renderer/src/styles.css`
- Test: `test/renderer/plugins.test.tsx`

**Interfaces:**
- Produces:
  ```tsx
  export function PluginProvider(props: { api: AgyApi; plugins: RendererPlugin[]; children: React.ReactNode; activeSession: () => { sessionId: string; cwd?: string } | null; openSettings: () => void }): JSX.Element
  export function usePlugins(): { enabled: RendererPlugin[]; hostFor(id: string): RendererHost; infos: PluginInfo[] }
  export function SlotBoundary(props: { pluginId: string; children: React.ReactNode }): JSX.Element  // 出错渲染 null 并 console.error
  export function useToast(): (t: { text: string; action?: { label: string; run(): void } }) => void
  ```
  `enabled` = `plugins` 里 `infos` 显示为启用且未 `failed` 的；收到 `HostBroadcast { type: 'plugins' }` 时重取 `pluginList()`；`RendererHost.onEvent` 只收到自己 `pluginId` 的 `plugin` 广播；`addReference` 写入 Task 10 的 store（本任务先留接口，Task 10 接上）。toast：底部居中、4 秒自动消失、带可选一个动作按钮、`role="status"`。
- `SettingsSection` 加 `'plugins'`（导航在"agy 配置"和"关于"之间，图标用现有的 `Icon`，无合适的就加 `puzzle`）。`PluginsSection`：有插件时每个一张卡片（名字、`private` 时"私有"标签、版本、说明、总开关 → `api.setPluginEnabled`；`failed` 时显示错误且开关可关），下面渲染该插件的 `settingsSection`（总开关关时变灰、`inert`）；没有插件时空状态"没有安装插件"和一行"插件在构建时加入，详见 docs/plugins.md"。
- 假插件渲染半 `test/fixtures/plugins/fake.renderer.tsx`：`export const fakeRenderer: RendererPlugin`，每个插槽都给一个带 `data-testid="fake-<插槽名>"` 的最小实现；另导出 `throwingRenderer`（id `bad`，`titlebarItems` 里的组件直接抛错）。

- [ ] **Step 1: 写失败测试** `plugins.test.tsx`：
  - `settings shows empty state without plugins`。
  - `settings lists a plugin with its toggle and section`：点开关调 `api.setPluginEnabled('fake', false)`。
  - `disabled plugin renders no slots`：`pluginList` 返回 `enabled: false` 时 `fake-settingsSection` 灰掉、其他插槽（用一个测试组件调用 `usePlugins().enabled`）为空。
  - `a throwing slot hides itself`：`throwingRenderer` 的标题栏组件不让整个 `App` 崩溃。
  - `plugin events reach only their plugin`。
  - `toast shows and its action runs`。
  - `openSettings opens the plugins section`（`PluginProvider` 收一个 `openSettings` 回调属性，`App.tsx` 传入"打开设置并切到 plugins"）。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3: 实现**；`App.tsx` 在最外层包 `PluginProvider plugins={rendererPlugins}`（从 `@plugins/renderer` 导入）。
- [ ] **Step 4:** PASS；全套测试、typecheck、lint 干净。
- [ ] **Step 5: Commit** `feat: renderer plugin host and Settings › Plugins`

---

### Task 7: 标题栏插槽

**Files:** Modify `src/renderer/src/components/TitleBar.tsx`, `styles.css`；Test `test/renderer/plugin-slots.test.tsx`（新）

- [ ] **Step 1: 写失败测试** `titlebar items render between the view switch and the language button`：用 `fakeRenderer`，断言 `fake-titlebarItems` 在 DOM 顺序上位于 `role="radiogroup"` 之后、语言按钮之前；外层包 `SlotBoundary` 且不在拖动区里（类名 `titlebar-plugin`，CSS `-webkit-app-region: no-drag`）。
- [ ] **Step 2:** FAIL → **Step 3:** 实现 → **Step 4:** PASS，全套干净。
- [ ] **Step 5: Commit** `feat: title bar plugin slot`

---

### Task 8: 回复悬停工具条和选中文字右键菜单

**Files:** Create `src/renderer/src/components/MessageActions.tsx`, `src/renderer/src/components/SelectionMenu.tsx`；Modify `Chat.tsx`, `i18n.ts`, `styles.css`；Test `test/renderer/plugin-slots.test.tsx`（加用例）

**Interfaces:**
- `MessageActions`：挂在每条 agent 回复上，鼠标悬停或键盘聚焦该回复时显示（`:hover` / `:focus-within`），内置"复制"（`navigator.clipboard.writeText(原文)`，成功后 toast"已复制"），后接各插件的 `messageActions`（`run({ sessionId, text: 原文 Markdown })`）。
- `SelectionMenu`：对话区（`.chat`）`contextmenu` 事件里，若 `window.getSelection()` 非空且选区在对话区内，阻止默认菜单，在鼠标位置弹出菜单：内置"复制"，后接 `selectionMenuItems`（`run({ sessionId, text: 选中纯文本 })`）；选区为空时不拦截。Esc、点外面、滚动时关闭；方向键可在项间移动。

- [ ] **Step 1: 写失败测试**：`message toolbar copies the raw text`；`message toolbar shows plugin actions and passes the text`；`context menu appears only with a selection inside the chat`；`context menu runs a plugin item with the selected text`；`menu closes on Escape`。
- [ ] **Step 2:** FAIL → **Step 3:** 实现 → **Step 4:** PASS，全套干净。
- [ ] **Step 5: Commit** `feat: message action toolbar and selection menu with plugin items`

---

### Task 9: 右栏"文件"卡片的文件菜单

**Files:** Modify `src/renderer/src/components/RailCards.tsx`（`FilesCard` 加 `sessionId`、`api` 属性）、调用处、`i18n.ts`、`styles.css`；Test `test/renderer/plugin-slots.test.tsx`（加用例）

- [ ] **Step 1: 写失败测试**：`file row menu has reveal and plugin items`：每个文件行悬停出现 `⋯` 按钮（`aria-label` 含文件名），菜单里内置"在资源管理器中显示"（调 `api.revealPath(绝对路径)`）和 `fileMenuItems`（`run({ sessionId, path: 绝对路径 })`）。
- [ ] **Step 2:** FAIL → **Step 3:** 实现（菜单组件复用 Task 8 的 `SelectionMenu` 的菜单部分，抽成 `ContextMenu` 时在同一文件导出）→ **Step 4:** PASS，全套干净。
- [ ] **Step 5: Commit** `feat: file menu in the Files card with plugin items`

---

### Task 10: 输入框：提示条、技能开关、参考块

**Files:**
- Create: `src/shared/prompt-blocks.ts`, `src/renderer/src/plugins/references-store.ts`
- Modify: `Composer.tsx`, `Welcome.tsx`, `Chat.tsx`（`UserMessage`）, `PluginProvider.tsx`（接上 `addReference`）, `i18n.ts`, `styles.css`
- Test: `test/shared/prompt-blocks.test.ts`, `test/renderer/plugin-composer.test.tsx`

**Interfaces:**
- `prompt-blocks.ts`：
  ```ts
  export interface PromptBlock { tag: string; label: string; text: string }
  export function serializeBlocks(blocks: PromptBlock[]): string
  // 每块：`<${tag} label="${escAttr(label)}">\n${esc(text)}\n</${tag}>`，块间空一行；转义同 review-comments.ts
  export function withBlocks(blocks: PromptBlock[], text: string): string   // 块在前，空一行后接正文；blocks 为空时原样返回
  export function splitBlocks(text: string, tags: ReadonlySet<string>): { blocks: PromptBlock[]; rest: string } | null
  // 只从开头连续解析 tags 里的块（容许 BOM、CRLF、行尾空白）；开头不是已知块、或块没闭合 → null
  ```
- `references-store.ts`：`addReference(sessionId, ref)`、`getReferences(sessionId)`、`removeReference(sessionId, index)`、`clearReferences(sessionId)`、`useReferences(sessionId)`（同 `comments-store.ts` 的订阅写法；只存内存，不进草稿）。
- `Composer`：
  - 提示条区：`QuotaBanner` 之后依次渲染各插件的 `composerBanners`（各包 `SlotBoundary`）。
  - 附件条：参考块显示成药丸"`label` · 约 N 字"（N 按字符数，`toLocaleString`），可删除。
  - 发送：`withComments(cs, withBlocks(refs, text))`，成功后清掉参考块，失败时保留（与评论一致）。只有参考块、没有正文也能发送。
  - 模式菜单（`PillMenu` 的 mode 那个）底部加"技能"分组：`api.sessionFeatures(sessionId)` 的每一项一行开关（插件的 `label`），点了调 `api.setSessionFeature`；返回 `'deferred'` 时 toast"本回合结束后生效"。`view.applying` 为真时输入框上方显示"正在应用设置…"（`role="status"`），发送照常（主进程会排队）。
  - 没有任何功能时不显示"技能"分组。
- `Welcome`：模式菜单同样显示"技能"分组，数据来自 `api.sessionFeatures(null)`，改动只存在本地状态里；发出第一条消息时 `api.newSession(cwd, 这些值)`。
- `UserMessage`：先用 `splitBlocks(text, 已启用插件声明的 tags)`，每块交给对应插件的 `promptBlocks.render`（包 `SlotBoundary`），剩下的再走现有的评论拆分和正文显示。

- [ ] **Step 1: 写失败测试** `prompt-blocks.test.ts`：`round-trips label and text with < > & "`；`several blocks then text`；`unknown or malformed blocks stay as text`（块不在开头、标签不在 tags 里、没闭合 → `null`）；`handles BOM and CRLF`。
- [ ] **Step 2: 写失败测试** `plugin-composer.test.tsx`：`plugin banners render above the input`；`a reference becomes a chip and is sent as a block`（断言 `api.send` 收到的文本以 `<fake-ref label="...">` 开头）；`references stay when sending fails`；`skills group toggles a session feature`；`deferred toggle shows a toast`；`applying shows a status line`；`welcome passes chosen features to newSession`；`user message renders plugin blocks via the plugin`；`blocks of a disabled plugin stay as text`。
- [ ] **Step 3:** FAIL → **Step 4:** 实现 → **Step 5:** PASS，全套干净。
- [ ] **Step 6: Commit** `feat: composer banners, skills toggles and plugin reference blocks`

---

### Task 11: 插件工具卡片

**Files:** Modify `src/renderer/src/components/Chat.tsx`；Test `test/renderer/plugin-slots.test.tsx`（加用例）

- 规则：工具项名字形如 `mcp_agyhost_<id>_<tool>` 且 `<id>` 是已启用插件、其 `toolCards[<tool>]` 存在 → 渲染插件卡片（`args` 取 `item.rawInput`，去掉 `toolSummary`；非对象时为 `{}`），所有视图模式都显示；插件未启用或没有对应卡片 → 渲染普通 `ToolRow`，并且**不**被 `isHostTool` 过滤（`isHostTool` 只匹配内置三个：`mcp_agyhost_update_plan`、`mcp_agyhost_wrap_up`、`mcp_agyhost_ask_choices`）。

- [ ] **Step 1: 写失败测试**：`plugin tool cards show in normal view`；`card gets args without toolSummary`；`disabled plugin tool falls back to a tool row`；`built-in host tools stay hidden in normal view`。
- [ ] **Step 2:** FAIL → **Step 3:** 实现 → **Step 4:** PASS，全套干净。
- [ ] **Step 5: Commit** `feat: render plugin tool calls as plugin cards`

---

### Task 12: 文档、泄漏检查、预览页、探针、收尾

**Files:** Create `docs/plugins.md`, `scripts/check-private-leak.mjs`；Modify `src/renderer/src/preview.tsx`, `docs/PROGRESS.md`

- [ ] **Step 1: `docs/plugins.md`**（中文，中性）：插件是什么、怎么写两半（类型在 `src/shared/plugin-api.ts`、`src/main/plugins/types.ts`、`src/renderer/src/plugins/api.ts`）、怎么接入（外部目录放 `registry.main.ts` 导出 `mainPlugins`、`registry.renderer.ts` 导出 `rendererPlugins`，构建前设 `AGY_PRIVATE_PLUGINS=<目录>`）、插槽清单（同设计文档 §4.4，去掉 `slashCommands`）、按会话功能和重新加载、硬约束、插件 id 和标签命名规则。
- [ ] **Step 2: `scripts/check-private-leak.mjs`**：读环境变量 `AGY_PRIVATE_TERMS`（逗号分隔，不在仓库里），在 `git ls-files` 列出的文件里逐个做不区分大小写的子串搜索，命中就打印 `文件:行` 并以 1 退出；变量为空时打印用法并以 2 退出。手动跑一次（在 PowerShell 里设变量，词由用户提供或从外部目录读，不写进仓库），结果应为 0 命中。
- [ ] **Step 3: 预览页** `?page=plugins`：用 `test/fixtures/plugins/fake.renderer.tsx` 挂 `PluginProvider`（`pluginList` 返回 fake 启用），展示标题栏、回复工具条（悬停态用一个强制显示的类）、右键菜单打开态、文件菜单打开态、提示条、技能分组、参考药丸、插件卡片、设置 › 插件；再加 `?page=plugins&empty=1` 看空状态。截图（深色、浅色各一）放 `docs/plugin-shots/`，**交给用户确认样式**再进入下一步。
- [ ] **Step 4: 探针（不耗额度，先告知用户）**：写一个只在本机跑的脚本 `.superpowers/sdd/2026-12-03-plugin-host/probe-reload.mjs`（被 git 忽略），直接起 `agy acp`，`session/new` 带 agyhost（额外工具为空）→ `session/load` 同一会话带一个额外工具，记录新 agyhost 进程收到的 `tools/list` 次数和返回内容；不发 `session/prompt`。结论写进 progress.md 和 `docs/PROGRESS.md`。
- [ ] **Step 5:** 全套 `npx vitest run`、`npm run typecheck`、`npm run lint` 干净；`npx electron-vite build` 在不设 `AGY_PRIVATE_PLUGINS` 时成功。
- [ ] **Step 6:** 更新 `docs/PROGRESS.md`（Done / Current state / Next steps，中性措辞）。
- [ ] **Step 7: Commit** `docs: plugin guide, leak check script and plugin preview page`
- [ ] **Step 8:** 整分支审查（独立审查员），修完再问用户是否合并进 `main`。
