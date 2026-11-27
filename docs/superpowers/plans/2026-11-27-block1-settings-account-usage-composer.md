# 第 1 块：设置、账户、用量、输入框升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在本应用里完成看额度、看账户、改偏好、带图 / 带文件 / 斜杠命令 / `@` 引用发消息，日常不再需要打开反重力桌面端。

**Architecture:** 主进程新增几个"宿主服务"（只读 agy 命令、应用设置、用量日志、文件搜索、附件），通过新的 IPC 方法和一条新的广播通道（`agy:host`）给渲染进程用；渲染进程新增整页设置视图和输入框的菜单 / 附件。agy 只通过两条官方路径交互：ACP（会话、`logout`、`authenticate`、内容块）和 `agy -p "/<cmd>" --output-format json`（只读、不耗额度）。

**Tech Stack:** Electron 44 + React 19 + TypeScript，Vitest 5（node / jsdom 两个项目），Testing Library。不新增 npm 依赖。

**Spec:** `docs/superpowers/specs/2026-11-26-block1-settings-account-usage-composer-design.md`（已批准）。真实样本：`test/fixtures/agy-cli/`。

## Global Constraints

- agy 只用 `%USERPROFILE%\.gemini\bin\agy.exe`（≥ 1.5.9），不走 PATH（复用 `src/main/agy/locate.ts` 给出的路径）。
- 不读 `~/.gemini/oauth_creds.json`、`~/.gemini/google_accounts.json`；不写 `~/.gemini/config/mcp_config.json`、`~/.gemini/antigravity/mcp_config.json`；本块不写 agy 的任何配置文件（`/config` 只读）。
- 只读命令：`spawn(agyPath, ['-p', '/' + cmd, '--output-format', 'json'], { cwd: agyHome, windowsHide: true })`，参数数组，**绝不经过 shell**。超时 30 秒；同时最多 4 个；同一命令在跑时复用同一个 Promise；缓存 `usage`、`credits` 60 秒，`config`、`permissions`、`hooks`、`skills` 10 分钟。实测每条约 8 秒。
- 退出码 2 = 当前登录方式没有账户额度（API key）。
- `reset_time` 为 `1970-01-01T00:00:00Z` 表示未开始计时。
- ACP `logout` **不校验参数，调用即真退出**（2026-11-27 事故）：只在用户确认后调用，测试里只对 fake agy 调。
- agy 对每次 MCP 工具调用有 3 分钟上限（与本块无关，勿引入新的长时间 MCP 调用）。
- 所有界面文字进 `src/renderer/src/i18n.ts` 双语字典（`zh` 必须齐全，测试会查占位符）。
- 不显示 agy 没给的数字（额度百分比只来自 `/usage`，不估算 token 费用）。
- 每个任务 TDD；完成后更新 `docs/PROGRESS.md`。
- 写源文件用编辑工具，不用 Bash heredoc（会吞反斜杠）；Windows 上 Python `open(..., 'w')` 要加 `newline=''`，否则写出 CRLF。

## Review Focus

1. **agy 输出不是预期的 JSON**（升级改格式、前面混入 "Authentication required…" 等文字、进程被杀）：不崩，显示原始文本或"查询失败"，并能重试。→ Task 1 测试 `unparsed output falls back to text`、`a login prompt is reported as logged out`。
2. **agy 未登录**（被 `logout`、凭据过期）：只读命令会打印登录网址并等 60 秒——必须识别为"未登录"、立刻杀掉进程，不能挂 30 秒也不能把网址当数据。→ Task 1 同上测试。
3. **模型名和额度组对不上**（新模型、名字带括号档位）：不显示额度提示，绝不猜。→ Task 9 测试 `unknown model shows no quota hint`。
4. **附件文件在发送前被删 / 移走**（排队中的图片）：这条消息照样发出文字部分，并在对话里提示哪个附件缺失。→ Task 13 测试 `a missing attachment is skipped with a notice`。
5. **设置文件损坏或被别的实例同时写**：读坏文件回退默认值且不覆盖原文件；写用 tmp + rename。→ Task 3 测试 `a corrupt settings file is kept and defaults are used`。

---

## File Structure

主进程（`src/main/`）
- `agy/agy-cli.ts`（新）：只读命令运行器 `AgyCli`（spawn、超时、并发、缓存、去重、识别未登录 / 退出码 2）。
- `agy/acp-client.ts`（改）：`initialize()` 返回 `AgentInfo`；`toInit` 带回完整 tier；新增 `logout()`、`authenticate(methodId)`；`prompt(sessionId, blocks)` 改收内容块。
- `app-settings.ts`（新）：`AppSettingsStore`（`userData/app-settings.json`）。
- `usage-log.ts`（新）：`UsageLog`（`userData/usage-log.jsonl`，追加、读取近 N 天、超过 5 MB 按月切分）。
- `file-search.ts`（新）：`searchFiles(cwd, query, limit)`。
- `attachments.ts`（新）：`saveAttachment(dir, name, mimeType, base64)`、`toPromptBlocks(text, attachments)`。
- `host-services.ts`（新）：`HostServices`，把上面这些挂成 IPC 方法；发 `agy:host` 广播。
- `session-manager.ts`（改）：每回合统计写用量日志；`send` 支持附件；回合结束通知宿主（刷新 `/usage`、系统通知）。
- `index.ts`（改）：创建 `HostServices`、分派新 IPC 方法、启动后预取、主题、通知。

共享（`src/shared/`）
- `agy-cli-data.ts`（新）：只读命令结果的类型和解析（`parseUsage`、`parseCredits`、`parseConfig`、`parseSkills`、`groupForModel`、`parseResetIn`）。
- `usage-summary.ts`（新）：`summarizeUsage(entries, now)`。
- `types.ts`、`ipc-contract.ts`（改）：新类型、新方法、`agy:host` 广播。

渲染（`src/renderer/src/`）
- `settings/`（新目录）：`SettingsPage.tsx`（外壳 + 导航）、`GeneralSection.tsx`、`AccountSection.tsx`、`UsageSection.tsx`、`AgyConfigSection.tsx`、`AboutSection.tsx`。
- `host-store.ts`（新）：`useHost(api)`——订阅 `agy:host`，持有设置、agent 信息、只读命令结果。
- `components/QuotaHint.tsx`（新）、`components/SlashMenu.tsx`（新）、`components/MentionMenu.tsx`（新）、`components/AttachmentTray.tsx`（新）。
- `Composer.tsx`、`Welcome.tsx`、`Chat.tsx`、`App.tsx`、`Sidebar.tsx`、`TitleBar.tsx`、`I18nProvider.tsx`、`i18n.ts`、`styles.css`（改）。

---

### Task 1: 只读 agy 命令运行器与解析

**Files:**
- Create: `src/main/agy/agy-cli.ts`, `src/shared/agy-cli-data.ts`
- Test: `test/main/agy-cli.test.ts`, `test/shared/agy-cli-data.test.ts`

**Interfaces:**
- Produces (shared):
  ```ts
  export type AgyCliCommand = 'usage' | 'credits' | 'config' | 'permissions' | 'hooks' | 'skills'
  export type AgyCliResult =
    | { ok: true; command: AgyCliCommand; data: unknown; text: string; fetchedAt: number }
    | { ok: false; command: AgyCliCommand; reason: 'logged-out' | 'no-account-quota' | 'timeout' | 'failed' | 'unparsed'; text: string; fetchedAt: number }
  export interface UsageBucket { id: string; name: string; window: string; remaining: number; resetAt: string | null; description?: string }
  export interface UsageGroup { name: string; models: string[]; description?: string; buckets: UsageBucket[] }
  export function parseUsage(data: unknown): { description?: string; groups: UsageGroup[] } | null
  export function parseCredits(data: unknown): { remaining: number; upgradeUri?: string } | null
  export function parseConfig(data: unknown): Record<string, unknown> | null
  export function parseSkills(text: string): { name: string; description: string }[]
  export function groupForModel(groups: UsageGroup[], modelName: string | undefined): UsageGroup | undefined
  export function parseResetIn(message: string, now: number): number | null // epoch ms
  ```
- Produces (main): `class AgyCli { constructor(o: { agyPath: string; cwd: string; spawn?: typeof spawn; now?: () => number }); run(cmd: AgyCliCommand, o?: { force?: boolean }): Promise<AgyCliResult>; changelog(): Promise<string> }`

- [ ] **Step 1: Write failing parser tests** (`test/shared/agy-cli-data.test.ts`, read fixtures with `readFileSync`)
  - `parseUsage(fixture usage.json .command.data)`：2 组；第 1 组 `name: 'Gemini Models'`、`models: ['Gemini 4 Hydrogen', 'Gemini 3.8 Flash']`、桶 `{ id: 'gemini-weekly', window: 'weekly', remaining: 0, resetAt: '2026-12-03T10:47:47Z' }`；第 2 组 `models: ['Claude Sonnet 4.6', 'Claude Opus 4.6', 'GPT-OSS 120B']`，两个桶 `remaining: 1`、`resetAt: null`（1970）。
  - `parseUsage({})` → `null`；`parseCredits(credits.json data)` → `{ remaining: 0, upgradeUri: 'https://antigravity.google/g1-upgrade' }`；`parseConfig(config.json data).toolPermission === 'request-review'`。
  - `parseSkills(skills.json .response)`：第一项 `name: 'agent-reach'`，说明非空；空串 → `[]`。
  - `groupForModel(groups, 'Claude Sonnet 4.6 (Thinking)')` → 第 2 组；`'Gemini 3.8 Flash'` → 第 1 组；`'GPT-OSS 120B (Medium)'` → 第 2 组；`'Unknown Model'` → `undefined`；`undefined` → `undefined`。
  - `parseResetIn('… Resets in 147h10m53s.', 0)` → `(147*3600+10*60+53)*1000`；`parseResetIn('no reset here', 0)` → `null`。
- [ ] **Step 2: Run** `npx vitest run test/shared/agy-cli-data.test.ts` → FAIL（module not found）。
- [ ] **Step 3: Implement `src/shared/agy-cli-data.ts`.** 组的模型名取 `description` 里 `Models within this group:` 之后按逗号拆、trim；`groupForModel` 去掉模型名末尾的 ` (…)` 再做全等比较（大小写不敏感）。`parseSkills` 按 `\n\n` 分块，每块第一个 `\t` 前是名字。
- [ ] **Step 4: Write failing runner tests** (`test/main/agy-cli.test.ts`)，注入假 `spawn`（返回一个 `EventEmitter` 带 `stdout`/`stderr` 流和 `kill()`，按测试脚本输出）：
  - `passes args as an array, never a shell`：断言 spawn 收到 `(agyPath, ['-p', '/usage', '--output-format', 'json'], { cwd, windowsHide: true })` 且没有 `shell: true`。
  - `parses the last JSON line`：stdout 为 fixture 内容 → `ok: true`，`data` 等于 fixture `.command.data`。
  - `caches for 60 s and dedupes in-flight calls`：同时两次 `run('usage')` 只 spawn 一次；`now` 前进 59 秒再调不 spawn，61 秒再调 spawn；`{ force: true }` 总是 spawn。
  - `config is cached for 10 minutes`。
  - `at most 4 at a time`：6 个不同命令并发时，同时活着的假进程 ≤ 4。
  - `times out after 30 s and kills the process`（假定时器）→ `reason: 'timeout'`，`kill` 被调用。
  - `exit code 2 means no account quota` → `reason: 'no-account-quota'`。
  - `a login prompt is reported as logged out`：stdout 出现 `Authentication required` → 立即 `kill`，`reason: 'logged-out'`，`text` 不含 `accounts.google.com`。
  - `unparsed output falls back to text`：stdout `hello` 退出码 0 → `reason: 'unparsed'`，`text: 'hello'`。
- [ ] **Step 5: Run** → FAIL。
- [ ] **Step 6: Implement `AgyCli` in `src/main/agy/agy-cli.ts`** 满足上述行为（Global Constraints 的数值）。`changelog()` 运行 `[agyPath, ['changelog']]`，缓存 10 分钟，返回 stdout。
- [ ] **Step 7: Run** `npx vitest run test/main/agy-cli.test.ts test/shared/agy-cli-data.test.ts` → PASS。
- [ ] **Step 8: Commit** `feat(main): read-only agy command runner and parsers`

### Task 2: agent 信息、完整 tier、账户 ACP 调用

**Files:**
- Modify: `src/main/agy/acp-client.ts`, `src/shared/types.ts`, `test/fixtures/fake-agy.mjs`
- Test: `test/main/acp-client.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface AgentInfo { name?: string; version?: string; authMethods: { id: string; name: string; description?: string }[]; promptCapabilities: { image: boolean; embeddedContext: boolean }; canLogout: boolean }
  export interface Tier { name: string; id?: string; upgradeUri?: string }
  // SessionInit gains: tier?: Tier   (tierName stays, = tier.name)
  // AcpClient: initialize(): Promise<AgentInfo>; logout(): Promise<void>; authenticate(methodId: string): Promise<void>
  ```
- [ ] **Step 1: Failing tests**：fake agy 的 `initialize` 改为返回 `test/fixtures/agy-cli/initialize.json` 里的字段（去掉 `_note`、`sessionNewMeta`），`session/new` 的 `_meta` 带完整 tier；fake 记录 `logout` / `authenticate` 调用到日志。断言 `initialize()` → `authMethods.length === 4`、`promptCapabilities.image === true`、`canLogout === true`、`version === '1.5.9'`；`newSession` → `tier` 等于 `{ name: 'Antigravity Starter Quota', id: 'g1-plus-tier', upgradeUri: 'https://antigravity.google/g1-upgrade' }`；`logout()` 发出 `logout`（params `{}`）；`authenticate('oauth-personal')` 发出 `authenticate` `{ methodId: 'oauth-personal' }`。
- [ ] **Step 2: Run** `npx vitest run test/main/acp-client.test.ts` → FAIL。
- [ ] **Step 3: Implement.** 缺字段时给安全默认（`authMethods: []`、`image: false`、`canLogout: false`）。
- [ ] **Step 4: Run** → PASS；全量 `npx vitest run` 也 PASS（`initialize` 返回值变了，`index.ts` 先忽略它）。
- [ ] **Step 5: Commit** `feat(main): capture agent info and full tier; logout/authenticate calls`

### Task 3: 应用设置存储 + 宿主服务 IPC 骨架

**Files:**
- Create: `src/main/app-settings.ts`, `src/main/host-services.ts`, `src/renderer/src/host-store.ts`
- Modify: `src/shared/types.ts`, `src/shared/ipc-contract.ts`, `src/preload/index.ts`, `src/main/index.ts`, `src/renderer/src/I18nProvider.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/components/Welcome.tsx`, `src/renderer/src/components/TitleBar.tsx`, `src/renderer/src/preview.tsx`, `test/renderer/helpers.ts`
- Test: `test/main/app-settings.test.ts`, `test/main/host-services.test.ts`, `test/renderer/host-store.test.tsx`

**Interfaces:**
- Produces (shared):
  ```ts
  export interface AppSettings {
    lang: 'system' | 'zh' | 'en'
    theme: 'system' | 'light' | 'dark'
    defaultView: 'normal' | 'thinking' | 'verbose'
    newSession: { model?: string; thought_level?: string; mode?: string }
    notifications: { permission: boolean; ask: boolean; turnEnd: boolean }
    lastTier?: Tier & { seenAt: number }
    lastCommands?: { name: string; description: string }[]
  }
  export const DEFAULT_SETTINGS: AppSettings // lang 'system', theme 'system', defaultView 'normal', newSession {}, notifications all true
  export type HostBroadcast =
    | { type: 'settings'; settings: AppSettings }
    | { type: 'cli'; result: AgyCliResult }
    | { type: 'agent'; info: AgentInfo | null; loggedOut: boolean }
    | { type: 'activate'; sessionId: string } // notification clicked
  // IPC: IPC.host = 'agy:host'; AgyApi gains:
  //   getSettings(): Promise<AppSettings>; updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  //   agentInfo(): Promise<{ info: AgentInfo | null; loggedOut: boolean }>
  //   agyCli(cmd: AgyCliCommand, force?: boolean): Promise<AgyCliResult>; agyChangelog(): Promise<string>
  //   onHost(cb: (e: HostBroadcast) => void): () => void
  ```
- Produces (main): `class AppSettingsStore { constructor(file: string); get(): AppSettings; patch(p: Partial<AppSettings>): AppSettings }`（`newSession`、`notifications` 按字段合并）；`class HostServices`（构造注入 settings / cli / acp getter / broadcast 函数），方法名与 `AgyApi` 新增方法同名。
- Produces (renderer): `useHost(api): { settings: AppSettings; updateSettings(p): Promise<void>; agent: { info: AgentInfo | null; loggedOut: boolean }; cli: Partial<Record<AgyCliCommand, AgyCliResult>>; refreshCli(cmd, force?): Promise<void> }`

- [ ] **Step 1: Failing tests**
  - `app-settings.test.ts`：缺文件 → `DEFAULT_SETTINGS`；`patch({ notifications: { ask: false } })` 只改 ask；重开实例读到同样值；**`a corrupt settings file is kept and defaults are used`**（写入 `{oops`，`get()` 为默认，文件内容仍是 `{oops` 直到第一次 `patch`）。
  - `host-services.test.ts`：`updateSettings` 写盘并广播 `{ type: 'settings' }`；`agyCli('usage')` 调 `AgyCli.run` 并广播 `{ type: 'cli' }`。
  - `ipc-contract.test.ts`：新方法名都在白名单里。
  - `host-store.test.tsx`：`useHost` 首次拉 `getSettings`/`agentInfo`；收到 `{ type: 'settings' }` 广播后更新；**迁移**：localStorage 有 `ui.lang='zh'` 和 `welcome.config` 而主进程设置为默认时，调用一次 `updateSettings({ lang: 'zh', newSession: {...} })` 并删掉这两个旧键。
  - 现有测试：`fakeApi()` 补齐新方法（`getSettings` 返回 `DEFAULT_SETTINGS` 等）。
- [ ] **Step 2: Run** → FAIL。
- [ ] **Step 3: Implement** store（tmp + rename 写）、`HostServices`、preload（`onHost` 订阅 `agy:host`）、`index.ts` 分派：方法属于 `HostServices` 的直接调用（不等 `agentReady`，`agentInfo` 除外），其余照旧走 manager。启动后：`initialize()` 的 `AgentInfo` 存进 `HostServices`；在后台 `run('usage')`、`run('credits')`（不 await）。
- [ ] **Step 4: Wire 偏好到界面**：`I18nProvider` 的初始语言来自 `settings.lang`（`'system'` 时按系统），标题栏中/EN 按钮改为 `updateSettings({ lang })`；`App` 初始对话视图 = `settings.defaultView`；`Welcome` 的模型 / 思考 / 模式选择读写 `settings.newSession`（替代 `welcome.config`）；主题：`index.ts` 在设置变化时 `nativeTheme.themeSource = settings.theme`（已有的 `nativeTheme.on('updated')` 会刷新标题栏按钮颜色）。为这四项各加一条 renderer 测试（例：`settings.defaultView='verbose'` 时工具行默认展开）。
- [ ] **Step 5: Run** `npx vitest run` → 全部 PASS；`npm run typecheck`、`npm run lint` 干净。
- [ ] **Step 6: Commit** `feat: app settings store and host services over IPC`

### Task 4: 用量日志

**Files:**
- Create: `src/main/usage-log.ts`, `src/shared/usage-summary.ts`
- Modify: `src/main/session-manager.ts`, `src/main/host-services.ts`, `src/shared/ipc-contract.ts`, `src/preload/index.ts`
- Test: `test/main/usage-log.test.ts`, `test/main/session-manager.test.ts`, `test/shared/usage-summary.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface UsageEntry { at: number; sessionId: string; model?: string; thought?: string; mode?: string; durationMs: number; stopReason: string; contextUsed?: number; toolCalls: number; quotaError: boolean }
  // UsageLog: constructor(file: string, o?: { maxBytes?: number /* default 5_000_000 */ }); append(e: UsageEntry): void; read(sinceMs: number): UsageEntry[]
  // SessionManagerDeps gains: usageLog?: { append(e: UsageEntry): void }
  // summarizeUsage(entries, now): { days: { day: string; turns: number; durationMs: number; quotaErrors: number }[]; models: { model: string; turns: number; durationMs: number }[] }
  // AgyApi gains: usageLog(days: number): Promise<UsageEntry[]>
  ```
- [ ] **Step 1: Failing tests**
  - `usage-log.test.ts`：追加两条后 `read(0)` 得两条；坏行被跳过；超过 `maxBytes` 时旧文件被改名为 `usage-log-YYYY-MM.jsonl`（月份取文件里第一条的 `at`），新文件从空开始；`read` 也读切分出的文件（只读 `sinceMs` 之后的）。
  - `session-manager.test.ts`：跑一次 fake `replay` 回合后 `usageLog.append` 收到一条：`stopReason: 'end_turn'`、`toolCalls` 等于该回合 `tool_call` 更新数（turn1 fixture：4）、`contextUsed` 等于最后一次 `usage_update.used`、`model` 等于会话当前模型名（用 `set_config_option` 返回 / init 的 `configOptions` 跟踪；Task 9 也用它）；被取消的回合 `stopReason: 'cancelled'`；`turn_error` 文本含 `quota` 或 `RESOURCE_EXHAUSTED` 时 `quotaError: true`。
  - `usage-summary.test.ts`：按本地日期分组（用固定 `now` 和 `TZ` 无关的输入：比较 `toLocaleDateString('sv')` 结果）、按模型汇总。
- [ ] **Step 2: Run** → FAIL。
- [ ] **Step 3: Implement.** `SessionState` 加 `turnStartedAt`、`turnToolCalls`、`contextUsed`、`config: ConfigOption[]`；`onUpdate` 里累计；`endTurn` 和错误分支各写一条（写失败只吞掉，不影响回合）。
- [ ] **Step 4: Run** → PASS；全量 PASS。
- [ ] **Step 5: Commit** `feat(main): per-turn usage log`

### Task 5: 设置页外壳 + 通用

**Files:**
- Create: `src/renderer/src/settings/SettingsPage.tsx`, `src/renderer/src/settings/GeneralSection.tsx`
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/components/Sidebar.tsx`, `src/renderer/src/i18n.ts`, `src/renderer/src/styles.css`
- Test: `test/renderer/settings.test.tsx`

**Interfaces:**
- Consumes: `useHost(api)`（Task 3）。
- Produces: `SettingsPage({ api, host, section, onSection, onClose })`；`App` 状态 `page: 'chat' | 'settings'`，`settingsSection: 'general' | 'account' | 'usage' | 'agy' | 'about'`。

- [ ] **Step 1: Failing tests**：侧栏底部按钮 `Settings`（中文"设置"）打开设置页，聊天区和右栏不显示、侧栏仍在；`Ctrl+,` 也能打开；`Esc` 和"返回"回到原会话（`activeId` 不变）；左侧导航 5 项，点"账户"切换内容；通用页 4 个下拉（语言、主题、默认对话视图、新会话默认的模型 / 思考 / 模式）和 3 个开关（通知：需要审批 / 提问 / 回合结束），改动调用 `updateSettings` 对应字段。模型选项来自缓存的 `agy.configOptions`；没有缓存时那一行显示"打开任意会话后可选"。
- [ ] **Step 2: Run** → FAIL。
- [ ] **Step 3: Implement**（沿用现有 CCD 风格 token；导航用 `role="tablist"` / `tab`）。
- [ ] **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat(renderer): settings page with general preferences`

### Task 6: 账户

**Files:**
- Create: `src/renderer/src/settings/AccountSection.tsx`
- Modify: `src/main/host-services.ts`, `src/main/session-manager.ts`, `src/shared/ipc-contract.ts`, `src/preload/index.ts`, `src/renderer/src/App.tsx`, `src/renderer/src/i18n.ts`
- Test: `test/renderer/account.test.tsx`, `test/main/host-services.test.ts`

**Interfaces:**
- Produces: `AgyApi.logout(): Promise<void>`、`AgyApi.authenticate(methodId: string): Promise<void>`、`AgyApi.openExternal(url: string): Promise<void>`（主进程只放行 `https:`）；`HostServices` 在 `newSession`/`loadSession` 拿到 tier 时 `patch({ lastTier: { ...tier, seenAt } })`（manager 通过 deps 回调 `onTier(tier)` 通知）。
- [ ] **Step 1: Failing tests**
  - 账户页显示：登录方式列表（4 项，当前项标"当前"——当前值来自 `~/.gemini/settings.json` 的 `security.auth.selectedType`，主进程只读这一键，读不到就不标）；套餐名 + "升级"按钮（调 `openExternal(upgradeUri)`）+ 获取时间；AI 积分（来自 `cli.credits`）；"agy 不提供账户邮箱"说明。
  - 没有 `lastTier` 时显示"打开任意会话后显示"。
  - "退出登录"：先弹确认框，文案含"本机所有使用 agy 的地方"；取消不调用；确认后调 `logout`，随后广播 `{ type: 'agent', loggedOut: true }`。
  - "切换登录方式"：每个方法一个按钮，同样先确认，确认后调 `authenticate(id)`。
  - `loggedOut` 时 `App` 顶部出现横幅"agy 未登录"+"登录"（打开账户页）；Composer 发送按钮禁用并提示同一句。
  - 主进程：`logout()` 只在 `HostServices.logout` 里调用；之后 `agentInfo()` 返回 `loggedOut: true`；`authenticate` 成功后 `loggedOut: false`。只读命令返回 `reason: 'logged-out'` 时也置 `loggedOut: true`。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat: account page (plan, credits, log out / switch login with confirmation)`
- 真机验证留到验收（会真的退出登录，必须用户在场同意）。

### Task 7: 用量页

**Files:**
- Create: `src/renderer/src/settings/UsageSection.tsx`
- Modify: `src/main/index.ts`（回合结束刷新）、`src/renderer/src/i18n.ts`、`src/renderer/src/styles.css`
- Test: `test/renderer/usage.test.tsx`, `test/main/host-services.test.ts`

**Interfaces:**
- Consumes: `parseUsage`、`parseCredits`（Task 1），`summarizeUsage`、`usageLog(days)`（Task 4），`useHost().cli` / `refreshCli`（Task 3）。
- [ ] **Step 1: Failing tests**（用 fixture 结果喂 `cli.usage`）：显示 agy 的整体说明；每组一张卡片、每桶一条进度条，Gemini 周额度显示"0%"和"X 天 X 小时后重置（本地时间 …）"，Claude 组桶显示"100%"和"未使用"；有 `description` 的桶显示其文字；"刷新"按钮调 `refreshCli('usage', true)`；加载中显示"正在向 agy 查询…（约 8 秒）"；`reason: 'no-account-quota'` 显示 AI Studio 提示；`reason: 'unparsed'` 显示原始文本；下半部分本应用统计：近 7 天按天、按模型的回合数和总耗时、额度错误次数（无记录时"还没有记录"）。页面打开期间每 5 分钟刷新（假定时器）。
  - 主进程：每个回合结束（manager 的 `turn_end` 事件）触发 `cli.run('usage', { force: true })` 并广播结果。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat(renderer): usage page with quota buckets and local stats`

### Task 8: agy 配置（只读）与关于

**Files:**
- Create: `src/renderer/src/settings/AgyConfigSection.tsx`, `src/renderer/src/settings/AboutSection.tsx`
- Modify: `src/renderer/src/i18n.ts`, `src/main/index.ts`（应用版本给 `HostServices`）
- Test: `test/renderer/agy-config.test.tsx`

- [ ] **Step 1: Failing tests**：打开页面时并行调 `refreshCli('config'|'permissions'|'hooks'|'skills')`；`/config` 中这些键有中文名和一句说明：`agentMode`、`toolPermission`、`artifactReviewPolicy`、`notifications`、`useG1Credits`、`enableTerminalSandbox`、`allowNonWorkspaceAccess`、`trustedWorkspaces`、`queuedMessages`、`showThinking`，其余键按原名列出；值只读（没有任何输入控件）；页面顶部说明"这里只显示 agy 自己的设置；修改请用 agy 命令行的 `/config`"；权限作用域、钩子（空时"没有钩子"）、技能（名 + 说明）各一块。关于页：应用版本、agy 名称和版本（`agentInfo`）、agy 路径、"查看 agy 更新日志"展开后显示 `agyChangelog()` 文本（滚动区，最多 2000 行）。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat(renderer): read-only agy config and about pages`

### Task 9: 输入框额度提示与 0% 横幅

**Files:**
- Create: `src/renderer/src/components/QuotaHint.tsx`
- Modify: `src/renderer/src/components/Composer.tsx`, `src/renderer/src/components/Welcome.tsx`, `src/renderer/src/i18n.ts`, `src/renderer/src/styles.css`
- Test: `test/renderer/quota-hint.test.tsx`

**Interfaces:**
- Consumes: `groupForModel`、`parseUsage`（Task 1）。
- Produces: `QuotaHint({ usage, modelName, models, onPickModel })` —— 底栏小字 + 0% 时的横幅。
- [ ] **Step 1: Failing tests**：当前模型 "Claude Sonnet 4.6 (Thinking)" 时底栏显示该组最低剩余"100%"（替代原套餐名位置，套餐名移到 title 提示里）；当前模型为 Gemini 且组内最低为 0 时底栏变红，输入框上方横幅"这个模型的额度已用完，6 天 2 小时后重置"，并为**剩余 > 0 的组里每个模型**各给一个按钮（名字取会话 `configOptions` 里的显示名），点击调 `api.setConfig(sessionId, 'model', value)`；不拦截发送；**`unknown model shows no quota hint`**；没有 `cli.usage` 结果时不显示。欢迎页同样（按钮改的是 `settings.newSession.model`）。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat(renderer): quota hint and zero-quota banner`

### Task 10: 额度报错里补本地重置时间

**Files:**
- Modify: `src/renderer/src/components/Chat.tsx`（`noticeText`）、`src/renderer/src/i18n.ts`
- Test: `test/renderer/i18n.test.tsx`（或新建 `test/renderer/quota-error.test.tsx`）

- [ ] **Step 1: Failing test**：notice `Error: … Individual quota reached … Resets in 147h10m53s.` 渲染为原文 + "（约 6 天 3 小时后重置，本地时间 12月3日 18:47）"一类文字（用固定 `now` 断言包含"重置"和由 `parseResetIn` 算出的本地时间字符串）；不含 `Resets in` 的错误不变。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat(renderer): show local reset time on quota errors`

### Task 11: 系统通知

**Files:**
- Modify: `src/main/index.ts`（或新建 `src/main/notify.ts`）、`src/renderer/src/store.ts`、`src/renderer/src/App.tsx`
- Test: `test/main/notify.test.ts`

**Interfaces:**
- Produces: `shouldNotify(e: ManagerEvent, s: AppSettings, o: { focused: boolean; lang: 'zh' | 'en'; title?: string }): { title: string; body: string } | null`（纯函数，放 `src/main/notify.ts`；主进程不能引用渲染进程的 `i18n.ts`（它依赖 React），这三条标题在 `notify.ts` 里自带中英两份；`lang` 由 `settings.lang` 决定，`'system'` 时看 `app.getLocale()`）；点击通知 → `mainWindow.show(); focus()` + 广播 `{ type: 'activate', sessionId }`，渲染进程据此 `setActive`。
- [ ] **Step 1: Failing tests**：窗口有焦点 → `null`；无焦点时 host `permission` → 标题 zh "需要你的审批" / en "Approval needed"，正文为 `toolCall.args.CommandLine`，没有就取第一个 `locations` 的文件名，再没有就 `toolCall.title`；`ask` → "Agent 在等你回答" / "Antigravity is asking you" + 第一个问题文字；`turn_end`（`stopReason !== 'cancelled'`）→ "回合完成" / "Turn finished" + `o.title`；对应开关关掉时为 `null`。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement**（Electron `Notification`）。 **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat(main): system notifications for approvals, questions and finished turns`

### Task 12: 斜杠命令菜单

**Files:**
- Create: `src/renderer/src/components/SlashMenu.tsx`
- Modify: `src/renderer/src/components/Composer.tsx`, `src/renderer/src/components/Welcome.tsx`, `src/renderer/src/App.tsx`（会话收到命令列表时写 `settings.lastCommands`）、`src/renderer/src/i18n.ts`, `src/renderer/src/styles.css`
- Test: `test/renderer/slash-menu.test.tsx`

**Interfaces:**
- Produces: `SlashMenu({ commands, query, onPick, onClose })`；Composer 在输入框内容以 `/` 开头且光标在第一个空格前时显示。
- [ ] **Step 1: Failing tests**：输入 `/` 列出 `view.commands`（名 + 说明）；输入 `/sch` 只剩 `schedule`；↑↓ 移动、Enter 选中后输入框变为 `/schedule `（Enter 不发送）；Esc 关菜单且**不触发中断**（`preventDefault` + `stopPropagation`，同 PillMenu）；说明里含 "Quota Heavy" 的命令带"耗额度"标记；欢迎页在没有会话时用 `settings.lastCommands`，为空则不弹；收到 `available_commands_update` 后 `lastCommands` 被更新。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat(renderer): slash command menu`

### Task 13: 附件（图片、文件）

**Files:**
- Create: `src/main/attachments.ts`, `src/renderer/src/components/AttachmentTray.tsx`
- Modify: `src/main/agy/acp-client.ts`（`prompt` 收内容块）、`src/main/session-manager.ts`（`send(sessionId, text, attachments?)`、队列带附件、回合开始事件带附件）、`src/main/queue.ts`、`src/shared/types.ts`（`Attachment`、`QueuedPrompt.attachments?`、`turn_start.attachments?`、user 项 `attachments?`）、`src/shared/transcript.ts`、`src/shared/ipc-contract.ts`、`src/preload/index.ts`（`pathForFile(file: File): string` 用 `webUtils.getPathForFile`，不走 IPC）、`src/main/host-services.ts`（`saveAttachment`）、`src/renderer/src/components/Composer.tsx`、`Welcome.tsx`、`Chat.tsx`、`QueueList.tsx`、`i18n.ts`、`styles.css`、`test/fixtures/fake-agy.mjs`（记录 prompt 块）
- Test: `test/main/attachments.test.ts`, `test/main/session-manager.test.ts`, `test/renderer/attachments.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export type Attachment =
    | { kind: 'image'; path: string; name: string; mimeType: string }
    | { kind: 'file'; path: string; name: string }
  export type PromptBlock =
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
    | { type: 'resource_link'; uri: string; name: string }
  // attachments.ts: saveAttachment(dir, name, mimeType, base64): Attachment; toPromptBlocks(text, attachments, read?: (p) => Buffer): { blocks: PromptBlock[]; missing: string[] }
  // AcpClient.prompt(sessionId: string, blocks: PromptBlock[]): Promise<PromptResult>
  // AgyApi.send(id, text, attachments?: Attachment[]); AgyApi.saveAttachment(name, mimeType, base64): Promise<Attachment>
  // AgyApi.pickFiles(): Promise<string[]>  (dialog.showOpenDialog, multiSelections; [] when cancelled)
  // HostEvent gains { kind: 'notice'; text: string } → reducer appends a notice item, running unchanged
  ```
- [ ] **Step 1: Failing tests**
  - `attachments.test.ts`：`saveAttachment` 写到 `<dir>/<uuid>.png` 并返回 `kind: 'image'`；`toPromptBlocks('看图', [image, file])` → 文本块 + `image` 块（base64、mimeType）+ `resource_link`（`uri` 为 `pathToFileURL(path).href`）；文字为空时不出文本块；**`a missing attachment is skipped with a notice`**：读文件抛错时该附件进 `missing`，其余照发。
  - `session-manager.test.ts`：带附件的 `send` 发给 fake agy 的 `prompt` 块与上面一致；运行中带附件的消息进队列，`queue.json` 只存路径（不含 base64），回合结束后按同样的块发出；`turn_start` 事件带 `attachments`；有 `missing` 时发 host 事件 `{ kind: 'notice', text: 'Attachment not found: <name>' }`（渲染时按语言翻译，像 `Interrupted` 那样在 `noticeText` 里映射），回合照常进行（`running` 不变）。
  - `attachments.test.tsx`：粘贴图片 → 调 `saveAttachment` → 输入框上方出现缩略图卡片（可删除）；拖入文件 → 用 `pathForFile` 得到路径加为 `file` 附件；回形针按钮 → `pickFiles`（新 IPC，`dialog.showOpenDialog` 多选）；只有附件没有文字也能发送；对话里该用户消息下方显示附件卡片（图片缩略图用 `file://` 不行时显示文件名——缩略图用发送前的 dataURL 存在渲染进程内存里即可，重启后只显示文件名）；`promptCapabilities.image === false` 时不接受图片粘贴。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** 回显去重仍只比较文字。 **Step 4: Run** → PASS；全量 PASS。
- [ ] **Step 5: Commit** `feat: image and file attachments`

### Task 14: `@` 引用文件

**Files:**
- Create: `src/main/file-search.ts`, `src/renderer/src/components/MentionMenu.tsx`
- Modify: `src/main/host-services.ts`, `src/shared/ipc-contract.ts`, `src/preload/index.ts`, `src/renderer/src/components/Composer.tsx`, `Welcome.tsx`, `i18n.ts`
- Test: `test/main/file-search.test.ts`, `test/renderer/mention-menu.test.tsx`

**Interfaces:**
- Produces: `searchFiles(cwd: string, query: string, limit = 50, run?: (cmd, args, cwd) => Promise<string | null>): Promise<string[]>`（相对路径，`/` 分隔）；`AgyApi.searchFiles(cwd, query): Promise<string[]>`。
- [ ] **Step 1: Failing tests**
  - `file-search.test.ts`（临时目录）：是 git 仓库时用 `git ls-files --cached --others --exclude-standard`（`.gitignore` 里的文件不出现）；不是仓库时遍历目录，跳过 `.git`、`node_modules`、`out`、`dist`、`build`，最多看 20000 个条目；匹配不区分大小写；文件名命中的排在只有目录名命中的前面；最多 `limit` 条；`git` 不可用时回退遍历。
  - `mention-menu.test.tsx`：输入 `@par` 调 `searchFiles(cwd, 'par')`（防抖 150 ms），列出结果；选中后输入框中的 `@par` 换成 `@src/parser.ts `，并加一个 `file` 附件（绝对路径 = cwd + 相对路径）；Esc 关闭不中断；欢迎页未选文件夹时 `@` 不弹。
- [ ] **Step 2: Run** → FAIL。 **Step 3: Implement.** **Step 4: Run** → PASS。
- [ ] **Step 5: Commit** `feat: @ file references in the composer`

### Task 15: 收尾与真机验收

- [ ] **Step 1:** `npx vitest run`、`npm run typecheck`、`npm run lint` 全部干净。
- [ ] **Step 2:** 预览页截图（中 / 英、深 / 浅）：设置页 5 个分区、输入框额度提示和 0% 横幅、斜杠菜单、附件卡片。
- [ ] **Step 3: 真机验收（需用户在场同意；用 Claude 组额度）**：用量页数字与 `agy -p "/usage"` 一致；粘贴一张图片让模型描述；拖一个文件让模型读；`@` 引用一个文件；斜杠 `/compact`；系统通知（窗口切到后台时触发审批）。**退出登录 / 切换登录方式**只在用户明确同意后做一次，并由用户自己完成重新登录。记录到 `docs/block1-acceptance.md`。
- [ ] **Step 4:** 更新 `docs/PROGRESS.md`，提交 `docs: block 1 acceptance`。
