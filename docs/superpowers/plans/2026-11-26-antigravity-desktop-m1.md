# Antigravity Desktop · M1（核心对话闭环）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做出一个能日常替代反重力客户端完成"发消息 → 边做边看 → 审批 → 计划框 → 回合总结"的 Electron 桌面应用：驱动本机官方 `agy acp`，并通过宿主注入的 stdio MCP 工具实现计划框、recap 与选择题卡片。

**Architecture:** Electron 主进程以 `agy acp --process-per-session` 子进程为唯一 Agent，走 stdin/stdout JSON-RPC 2.0（ACP v1）。宿主在 `session/new.mcpServers` 注入一个零依赖 stdio MCP 脚本 `agyhost`，它持每会话随机 Token 回连主进程的 loopback HTTP 桥，把 `update_plan` / `wrap_up` / `ask_choices` 变成界面事件。渲染进程只消费主进程推来的规范化事件，用一个纯函数 reducer 拼出对话视图。

**Tech Stack:** Electron + electron-vite（`react-ts` 模板）、React 18、TypeScript、Vitest（main/shared 用 node 环境，renderer 用 jsdom + @testing-library/react）、Node 内置 `node:http` / `node:crypto` / `node:child_process`，无数据库依赖。

**Spec:** [docs/spec/design-spec-v3.md](../../spec/design-spec-v3.md)（架构与界面）+ [docs/spec/phase1-report.md](../../spec/phase1-report.md)（16 项实测结论；与 v3 冲突时**以 Phase 1 报告为准**，例如计划框唯一来源是 `update_plan`，不做 ACP `plan` 合并）。

**M1 范围说明（Scope Check）:** 设计书覆盖 7+ 个独立子系统。本计划只做 **M1 = 会话核心闭环**，每个后续里程碑各写一份计划（见文末 Roadmap）。M1 的界面用固定三栏（左侧栏 / 对话 / 右侧 Session Rail），自由面板网格在 M3 替换外壳，不影响 M1 的组件。Rewind 按用户 2026-11-26 拍板：一期不做。

## Global Constraints

- `agy` 路径锁定 `%USERPROFILE%\.gemini\bin\agy.exe`，启动前跑 `--version` 要求 **≥ 1.5.9**；绝不走 PATH（PATH 命中的是缺少 `acp` 的 1.4.2）。
- 启动参数固定为 `agy acp --process-per-session`。
- 合规：只通过 stdin/stdout 驱动官方二进制；**不读取** `~/.gemini/oauth_creds.json`、`~/.gemini/google_accounts.json`；**不写** `~/.gemini/config/mcp_config.json` 或 `~/.gemini/antigravity/mcp_config.json`；不修改官方二进制。
- 追加系统提示词只放在 `session/new`（以及 `session/load`）的 `params._meta.antigravity.systemPrompt.append`。
- 注入工具在 agy 侧的名字是 `mcp_<server>_<tool>`，且 agy 会给每次调用额外塞一个 `toolSummary` 参数；服务器名固定为 `agyhost`，所以三件工具在权限请求里叫 `mcp_agyhost_update_plan`、`mcp_agyhost_wrap_up`、`mcp_agyhost_ask_choices`。
- agy 的权限选项只有 `allow_once` / `reject_once`；"本会话放行"由宿主白名单实现。
- 计划框**唯一真相来源**是 `update_plan`；收到 ACP 原生 `plan` 更新时忽略。
- Context 卡片：百分比与总量只用 `usage_update` 的 `used` / `size`；**不虚构分项、不虚构自动压缩阈值**；底部状态栏只显示 `_meta.antigravity.tier.name` 徽章，不画套餐用量环。
- 运行中用户再发的消息**绝不直接发给 agy**（agy 会静默串行排队，宿主失去控制），一律进宿主队列。
- 所有文本文件 UTF-8；Windows 优先（路径、进程、换行都按 Windows 实测行为处理）。
- 界面文案沿用设计书里的 CCD 英文名（`Allow once`、`Deny`、`Send now`、`Edit in composer`、`Remove` 等）。

## Review Focus

1. **中文跨 chunk**：agy stdout 一个 UTF-8 汉字被切在两个 `data` 块之间时，解析出的文本不能出现 `�`。→ Task 2 的 `jsonrpc` 测试覆盖。
2. **选择题卡片挂 5 分钟以上**：用户想很久再作答，`ask_choices` 必须仍能把答案交回模型（Node `http.Server.requestTimeout` 默认 300 s、undici `fetch` 的 `headersTimeout` 默认 300 s，都会掐断）。→ Task 5 测试断言服务端 `requestTimeout === 0` 且 MCP 脚本不用 `fetch`。
3. **审批或选择题悬而未决时按 Esc**：必须给 agy 回 `{"outcome":{"outcome":"cancelled"}}`、给挂起的 ask 回 `{cancelled:true}`，否则回合永远不结束。→ Task 8 测试覆盖。
4. **agy 进程中途退出/崩溃**：所有挂起的 RPC 立刻 reject，界面显示 "Agent exited" 与 Restart，排队消息保留不丢。→ Task 2、Task 8 测试覆盖。
5. **队列文件损坏或应用被强杀**：重启后排队消息恢复；文件损坏时改名备份并以空队列启动，不能崩溃。→ Task 7 测试覆盖。

---

## File Structure

```
package.json, electron.vite.config.ts, vitest.config.ts, tsconfig*.json   (模板生成 + Task 1 调整)
resources/agyhost-mcp.mjs            零依赖 stdio MCP 服务器，由 agy 拉起，回连宿主桥
src/shared/types.ts                  ACP 载荷子集 + 宿主事件 + 视图类型（全工程共享）
src/shared/paths.ts                  agy 混合路径格式 → Windows 原生路径
src/shared/transcript.ts             纯函数 reducer：ACP update / 宿主事件 → SessionView
src/shared/ipc-contract.ts           preload 暴露给渲染进程的 AgyApi 接口与 IPC 通道名
src/main/agy/locate.ts               定位并校验 agy.exe 版本
src/main/agy/jsonrpc.ts              按行分帧的双向 JSON-RPC 2.0 peer
src/main/agy/acp-client.ts           ACP 方法封装
src/main/bridge/bridge-server.ts     loopback HTTP 桥 + 每会话 Token 鉴权
src/main/bridge/system-prompt.ts     追加系统提示词原文 + mcpServers 条目构造
src/main/permissions.ts              权限路由（A 类自动放行 / 白名单 / 询问）
src/main/queue.ts                    持久化待发队列
src/main/session-manager.ts          把以上组件串成会话生命周期，发事件给渲染进程
src/main/index.ts                    Electron 入口、IPC 注册
src/preload/index.ts                 contextBridge 暴露 AgyApi
src/renderer/src/App.tsx             三栏外壳
src/renderer/src/store.ts            每会话 SessionView 的 useReducer 存储
src/renderer/src/components/*.tsx    Sidebar / Chat / ToolRow / PermissionCard / AskCard / PlanBox / Composer / QueueList / ContextCard
test/fixtures/                       从 Phase 1 抓包提取的真实载荷 + fake-agy.mjs
test/{shared,main,renderer}/*.test.ts(x)
```

---

### Task 1: 工程骨架 + 路径标准化

**Files:**
- Create: 由 `npm create @quick-start/electron@latest` 的 `react-ts` 模板生成的整套骨架（在 `E:\demo-workspace` 原地生成，已有的 `docs/` 保留）
- Create: `vitest.config.ts`、`src/shared/paths.ts`、`test/shared/paths.test.ts`、`.gitignore`（含 `node_modules/`、`out/`、`dist/`）
- Modify: `package.json` 增加脚本 `"test": "vitest run"`、`"typecheck"`（模板已有则保留）

**Interfaces:**
- Produces: `normalizeAgyPath(p: string): string`；`fileUrlToPath(u: string): string | null`

- [ ] **Step 1:** 在项目根运行 `git init`，用 electron-vite 的 `react-ts` 模板生成骨架（模板拒绝非空目录时，先生成到临时子目录再把内容移到根目录），`npm install`，再 `npm i -D vitest jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom`。
- [ ] **Step 2:** 写 `vitest.config.ts`：`test/renderer/**` 用 `jsdom`，其余用 `node`（`environmentMatchGlobs` 或 `projects`，按装到的 Vitest 版本选可用的那个）。
- [ ] **Step 3: 写失败测试** `test/shared/paths.test.ts`

```ts
import { normalizeAgyPath, fileUrlToPath } from '../../src/shared/paths'
test('POSIX-style drive path from tool_call_update', () => {
  expect(normalizeAgyPath('/C:/Users/demo/a/out.txt')).toBe('C:\\Users\\demo\\a\\out.txt')
})
test('forward-slash drive path from permission request', () => {
  expect(normalizeAgyPath('C:/Users/demo/a/out.txt')).toBe('C:\\Users\\demo\\a\\out.txt')
})
test('already-native path unchanged; drive letter upper-cased', () => {
  expect(normalizeAgyPath('c:\\x\\y.txt')).toBe('C:\\x\\y.txt')
})
test('file URL in agent text, with %20', () => {
  expect(fileUrlToPath('file:///C:/a%20b/hello.txt')).toBe('C:\\a b\\hello.txt')
  expect(fileUrlToPath('https://x.y')).toBeNull()
})
```

- [ ] **Step 4:** `npx vitest run test/shared/paths.test.ts` → FAIL（模块不存在）。
- [ ] **Step 5:** 实现 `src/shared/paths.ts`（纯字符串处理，不依赖 `node:path`，因为渲染进程也要用）。
- [ ] **Step 6:** `npm test` → PASS；`npm run dev` 能弹出模板窗口后关闭。
- [ ] **Step 7:** 提交 `chore: scaffold electron-vite app with path normalization`（含 `docs/`）。

---

### Task 2: JSON-RPC 行分帧 Peer

**Files:**
- Create: `src/main/agy/jsonrpc.ts`、`test/main/jsonrpc.test.ts`

**Interfaces:**
- Produces:

```ts
export type ServerRequestHandler = (method: string, params: any) => Promise<unknown>
export class JsonRpcPeer {
  constructor(input: NodeJS.ReadableStream, output: NodeJS.WritableStream)
  request<T = unknown>(method: string, params?: unknown): Promise<T>
  notify(method: string, params?: unknown): void
  onNotification(cb: (method: string, params: any) => void): void
  onRequest(handler: ServerRequestHandler): void   // agy → 宿主的请求（request_permission 等）
  closeWithError(err: Error): void                 // reject 所有挂起请求，之后的 request 立即 reject
}
```

- [ ] **Step 1: 写失败测试**（用 `PassThrough` 两端模拟子进程 stdio）：
  - `request` 收到同 id 的 `result` 后 resolve，收到 `error` 后 reject 且 `err.code` 保留。
  - 同时有 `id` 和 `method` 的入站消息交给 `onRequest`，返回值以 `{jsonrpc:'2.0', id, result}` 写回；handler 抛错写回 `{error:{code:-32603, message}}`。
  - 一个消息被拆成三块写入（其中一块切在汉字「计」的 UTF-8 字节中间）→ 通知回调收到的文本等于原文 `'计划框'`。
  - 非 JSON 行被忽略，不抛错，后续消息照常处理。
  - `closeWithError(new Error('agent exited'))` 后，挂起的请求 reject 且 message 为 `'agent exited'`；之后调用 `request` 也立即 reject。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现：用 `node:string_decoder` 的 `StringDecoder('utf8')` 解码再按 `\n` 切行（不要逐块 `toString()`）；`id` 自增整数；出站每条消息 `JSON.stringify + '\n'`。
- [ ] **Step 4:** 运行 → PASS。
- [ ] **Step 5:** 提交 `feat(main): line-framed JSON-RPC peer`。

---

### Task 3: agy 定位 + ACP 客户端 + 测试替身

**Files:**
- Create: `src/main/agy/locate.ts`、`src/main/agy/acp-client.ts`、`src/shared/types.ts`
- Create: `test/fixtures/extract-fixtures.py`（一次性脚本）、`test/fixtures/turn1-updates.json`、`test/fixtures/session-new.json`、`test/fixtures/permission-write.json`、`test/fixtures/fake-agy.mjs`
- Test: `test/main/locate.test.ts`、`test/main/acp-client.test.ts`

**Interfaces:**
- Consumes: `JsonRpcPeer`（Task 2）
- Produces（`src/shared/types.ts`，字段名与 Phase 1 抓包一致）：

```ts
export type ToolKind = 'read'|'edit'|'delete'|'move'|'search'|'execute'|'think'|'fetch'|'switch_mode'|'other'
export type ToolStatus = 'pending'|'in_progress'|'completed'|'failed'
export interface AcpToolCall { toolCallId: string; name?: string; title?: string; kind?: ToolKind; status?: ToolStatus
  args?: Record<string, unknown>; rawInput?: Record<string, unknown>
  rawOutput?: { output?: string; exit_code?: number }
  locations?: { path: string; line?: number }[]
  content?: ({ type: 'diff'; path: string; oldText?: string; newText: string } | { type: 'content'; content: { type: 'text'; text: string } })[] }
export type AcpSessionUpdate =
  | { sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk'; content: { type: 'text'; text: string } }
  | ({ sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall)
  | { sessionUpdate: 'usage_update'; used: number; size: number }
  | { sessionUpdate: 'session_info_update'; title?: string }
  | { sessionUpdate: 'available_commands_update'; availableCommands: { name: string; description: string }[] }
  | { sessionUpdate: 'config_option_update'; configOptions: ConfigOption[] }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: string; [k: string]: unknown }          // 其余类型（含 plan）原样透传、reducer 忽略
export interface ConfigOption { id: 'model'|'thought_level'|'mode'|string; name: string; currentValue: string; options: { value: string; name: string; description?: string }[] }
export interface PermissionOption { optionId: string; name: string; kind: 'allow_once'|'allow_always'|'reject_once'|'reject_always' }
export interface RequestPermissionParams { sessionId: string; toolCall: AcpToolCall; options: PermissionOption[] }
export type PermissionOutcome = { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } }
export interface PromptResult { stopReason: 'end_turn'|'max_tokens'|'max_turn_requests'|'refusal'|'cancelled'; usage?: Record<string, number> }
export interface SessionInit { sessionId: string; configOptions: ConfigOption[]; tierName?: string }
export interface SessionSummary { sessionId: string; title?: string; cwd?: string; updatedAt?: string }
export interface McpServerSpec { name: string; command: string; args: string[]; env: { name: string; value: string }[] }
```

`locate.ts`：

```ts
export const MIN_AGY_VERSION = '1.5.9'
export function defaultAgyPath(env?: NodeJS.ProcessEnv): string     // `${USERPROFILE}\.gemini\bin\agy.exe`
export function parseAgyVersion(stdout: string): string | null      // 取第一行里的 x.y.z
export function isVersionAtLeast(v: string, min: string): boolean
export async function locateAgy(opts?: { path?: string; exec?: (file: string, args: string[]) => Promise<string> }):
  Promise<{ path: string; version: string }>                       // 不存在或版本过低 → throw，message 含路径与版本
```

`acp-client.ts`：

```ts
export class AcpClient extends EventEmitter {   // 事件：'update'(sessionId, AcpSessionUpdate) / 'exit'(code)
  static spawn(cmd: string, args: string[]): AcpClient          // 生产用 (agyPath, ['acp','--process-per-session'])
  constructor(peer: JsonRpcPeer)
  onPermissionRequest(h: (p: RequestPermissionParams) => Promise<PermissionOutcome>): void
  initialize(): Promise<void>                    // protocolVersion 1，clientCapabilities 不声明 fs/terminal（Phase 1 #5：agy 不用）
  newSession(cwd: string, mcpServers: McpServerSpec[], systemPromptAppend: string): Promise<SessionInit>
  loadSession(sessionId: string, cwd: string, mcpServers: McpServerSpec[], systemPromptAppend: string): Promise<SessionInit>
  listSessions(): Promise<SessionSummary[]>
  prompt(sessionId: string, text: string): Promise<PromptResult>
  cancel(sessionId: string): void                // notification
  setConfigOption(sessionId: string, configId: string, value: string): Promise<void>
  closeSession(sessionId: string): Promise<void>
  dispose(): void
}
```

- [ ] **Step 1: 提取真实载荷做 fixture。** 写 `test/fixtures/extract-fixtures.py`，从 `C:\Users\demo\.gemini\antigravity\brain\6c4a81a4-f0c4-45f9-aba8-8b2cc149483f\scratch\phase1-probe\phase1-core-report.json` 的 `session1_turns.turn1_core` 与 `phase1-timeout-report.json` 的 `events` 中取出：turn1 全部 `session/update` 的 `update` 按时间排序 → `turn1-updates.json`；`session/new` 的 result → `session-new.json`；第一个 `write_file` 的 `session/request_permission` params → `permission-write.json`。运行它并提交产物（脚本本身也提交，便于复现）。
- [ ] **Step 2: 写 `test/fixtures/fake-agy.mjs`**（零依赖替身，测试通过 `AcpClient.spawn(process.execPath, [fakePath])` 启动）。支持：`initialize`；`session/new` / `session/load` 返回 `session-new.json` 并把收到的 params 写到环境变量 `FAKE_AGY_LOG` 指定的文件；`session/list` 返回 `{sessions:[{sessionId:'s-old',title:'Old one',cwd:'C:\\w'}]}`；`session/prompt` 根据提示文本选择剧本：`'replay'` → 逐条推送 `turn1-updates.json` 后返回 `end_turn`；`'needs-permission'` → 发 `permission-write.json` 请求并在回复后返回 `end_turn`，回复是 `cancelled` 时返回 `cancelled`；`'hang'` → 不返回，直到收到 `session/cancel` 才返回 `cancelled`；`'crash'` → `process.exit(3)`。
- [ ] **Step 3: 写失败测试**
  - `locate.test.ts`：`parseAgyVersion('1.5.9\r\n') === '1.5.9'`；`isVersionAtLeast('1.5.10','1.5.9') === true`；`isVersionAtLeast('1.4.2','1.5.9') === false`；`locateAgy({path:'C:\\x\\agy.exe', exec: async()=>'1.4.2'})` reject，message 含 `1.4.2` 与 `1.5.9`；`defaultAgyPath({USERPROFILE:'C:\\Users\\u'}) === 'C:\\Users\\u\\.gemini\\bin\\agy.exe'`。
  - `acp-client.test.ts`（对 fake-agy）：`newSession` 返回的 `configOptions` 含 `id==='mode'`，`tierName === 'Antigravity Starter Quota'`；替身日志里的 params 满足 `params._meta.antigravity.systemPrompt.append === 'X'` 且 `mcpServers[0].name === 'agyhost'`；`prompt('replay')` 期间收到的 `'update'` 事件数等于 fixture 条数，最终 `stopReason === 'end_turn'`；`prompt('needs-permission')` 触发 `onPermissionRequest`，参数 `options.map(o=>o.kind)` 为 `['allow_once','reject_once']`；`prompt('hang')` 后 `cancel()` → `stopReason === 'cancelled'`；`prompt('crash')` → 该 promise reject，且 `'exit'` 事件带 `code === 3`。
- [ ] **Step 4:** 运行 → FAIL。
- [ ] **Step 5:** 实现 `locate.ts` 与 `acp-client.ts`。`spawn` 时 `windowsHide: true`；子进程 `exit` 时调用 `peer.closeWithError(new Error('agent exited'))` 并 emit `'exit'`；`session/new` 的 tier 取 `_meta.antigravity.tier.name`。
- [ ] **Step 6:** 运行 → PASS。
- [ ] **Step 7:** 提交 `feat(main): agy locator and ACP client with fake-agy harness`。

---

### Task 4: 对话视图 reducer

**Files:**
- Create: `src/shared/transcript.ts`、`test/shared/transcript.test.ts`
- Modify: `src/shared/types.ts`（追加以下视图与宿主事件类型）

**Interfaces:**
- Consumes: `AcpSessionUpdate`、`RequestPermissionParams`、`PromptResult`（Task 3），`normalizeAgyPath`（Task 1）
- Produces：

```ts
export interface PlanStep { content: string; status: 'pending'|'in_progress'|'completed' }
export interface AskQuestion { question: string; header?: string; options: { label: string; description?: string }[]; multiSelect?: boolean }
export type AskAnswers = Record<string, string | string[]>          // key = question 原文
export interface WrapUpAction { label: string; prompt: string }
export type HostEvent =
  | { kind: 'turn_start'; text: string }
  | { kind: 'turn_end'; result: PromptResult }
  | { kind: 'plan'; steps: PlanStep[] }
  | { kind: 'wrapup'; recap: string; actions: WrapUpAction[] }
  | { kind: 'ask'; askId: string; questions: AskQuestion[] }
  | { kind: 'ask_resolved'; askId: string; answers: AskAnswers | 'cancelled' }
  | { kind: 'permission'; requestKey: string; params: RequestPermissionParams }
  | { kind: 'permission_resolved'; requestKey: string; resolution: 'allowed'|'denied'|'cancelled'|'auto' }
  | { kind: 'agent_exit'; code: number | null }
export interface ToolItem { type: 'tool'; id: string; name: string; kind: ToolKind; status: ToolStatus; title: string
  summary?: string; paths: string[]; diffs: { path: string; oldText?: string; newText: string }[]; output?: string; exitCode?: number; rawInput?: unknown }
export type TranscriptItem =
  | { type: 'user' | 'agent' | 'thought'; id: string; text: string }
  | ToolItem
  | { type: 'permission'; id: string; params: RequestPermissionParams; resolution?: 'allowed'|'denied'|'cancelled'|'auto' }
  | { type: 'ask'; id: string; questions: AskQuestion[]; answers?: AskAnswers | 'cancelled' }
  | { type: 'notice'; id: string; text: string }
export interface SessionView { sessionId: string; title?: string; cwd?: string; tierName?: string; items: TranscriptItem[]; plan: PlanStep[]
  wrapup: { recap: string; actions: WrapUpAction[] } | null; usage: { used: number; size: number } | null
  running: boolean; configOptions: ConfigOption[]; commands: { name: string; description: string }[]; exited: boolean }
export function emptyView(sessionId: string, init?: Partial<SessionView>): SessionView
export function applyUpdate(v: SessionView, u: AcpSessionUpdate): SessionView     // 纯函数，不改入参
export function applyHostEvent(v: SessionView, e: HostEvent): SessionView
```

- [ ] **Step 1: 写失败测试**（用 `turn1-updates.json` 折叠出视图）：
  - 折叠完后恰好 4 个 `tool` 项，`name` 依次为 `read_file`、`write_file`、`run_command`、`mcp_probe_mcp_ping`，状态全是 `completed`。
  - `write_file` 项 `diffs[0].newText === 'phase1-ok'`，`diffs[0].path` 以 `C:\` 开头（已标准化）；`run_command` 项 `exitCode === 0` 且 `output` 含 `SHELL_OK`；`summary` 取自 `args.toolSummary`（`run_command` 为 `'Echo shell ok'`）。
  - 连续的 `agent_message_chunk` 合并为一个 `agent` 项；中间夹着工具调用时拆成两个 `agent` 项。
  - `usage_update` 后 `usage` 等于最后一次的 `{used,size}`；`session_info_update` 设置 `title`。
  - 收到 `{sessionUpdate:'plan', entries:[…]}` 时 `plan` 不变（唯一来源是 `update_plan`）。
  - `applyHostEvent(turn_start)` 追加 `user` 项、`running=true`、清空 `wrapup`；`turn_end` → `running=false`，`stopReason==='cancelled'` 时追加 `notice` 项 `'Interrupted'`。
  - `plan` 事件整体替换步骤；`ask` 追加卡片，`ask_resolved` 写入 `answers`；`permission` 追加卡片，`permission_resolved` 写入 `resolution`；`agent_exit` → `exited=true`、`running=false`。
  - 输入视图对象在调用后未被修改（`Object.freeze` 后调用不抛错）。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现 `transcript.ts`。工具项以 `toolCallId` 为 id 合并：`tool_call_update` 覆盖非空字段，`content` 里的 `diff` 进 `diffs`、`content.text` 进 `output`，`rawOutput.output` 优先于 `content.text`。
- [ ] **Step 4:** 运行 → PASS。
- [ ] **Step 5:** 提交 `feat(shared): transcript reducer driven by real agy payloads`。

---

### Task 5: 宿主桥 + 注入 MCP 脚本 + 系统提示词

**Files:**
- Create: `src/main/bridge/bridge-server.ts`、`src/main/bridge/system-prompt.ts`、`resources/agyhost-mcp.mjs`
- Test: `test/main/bridge-server.test.ts`、`test/main/agyhost-mcp.test.ts`

**Interfaces:**
- Consumes: `McpServerSpec`、`PlanStep`、`AskQuestion`、`AskAnswers`、`WrapUpAction`
- Produces：

```ts
// bridge-server.ts
export type BridgeHandler = (hostKey: string, tool: string, args: Record<string, unknown>) => Promise<unknown>
export class HostBridgeServer {
  constructor(handler: BridgeHandler)
  start(): Promise<{ url: string }>                         // 仅监听 127.0.0.1:0；server.requestTimeout = 0；server.headersTimeout 保持默认
  registerSession(): { hostKey: string; token: string }     // hostKey = randomUUID()，token = randomBytes(32).toString('hex')
  unregisterSession(hostKey: string): void
  stop(): Promise<void>
}
// system-prompt.ts
export const AGYHOST_SERVER_NAME = 'agyhost'
export const SYSTEM_PROMPT_APPEND: string
export function buildAgyhostServer(o: { nodeExecPath: string; scriptPath: string; bridgeUrl: string; hostKey: string; token: string }): McpServerSpec
```

桥协议：`POST {url}/v1/call`，头 `authorization: Bearer <token>`、`x-agyhost-key: <hostKey>`，体 `{tool, args}`。响应：200 `{result}`；无/错 Token → 401；Token 与 hostKey 不匹配或 hostKey 已注销 → 403；非 `/v1/call` 或非 POST → 404；handler 抛错 → 500 `{error}`。

`buildAgyhostServer` 生成 `{name:'agyhost', command: nodeExecPath, args:[scriptPath], env:[ELECTRON_RUN_AS_NODE=1, AGY_HOST_BRIDGE_URL, AGY_HOST_BRIDGE_TOKEN, AGY_HOST_SESSION_KEY]}`（Electron 下 `process.execPath` 是 electron.exe，靠 `ELECTRON_RUN_AS_NODE` 当 Node 用）。

MCP 工具（`resources/agyhost-mcp.mjs` 的 `tools/list`，参数里出现的多余字段如 `toolSummary` 一律忽略）：

| tool | inputSchema 要点 | 返回给模型的文本 |
|---|---|---|
| `update_plan` | `items: {content: string, status: 'pending'\|'in_progress'\|'completed'}[]`，1–12 项，必填 | `"Plan updated."` |
| `wrap_up` | `recap: string`（≤300 字符，必填）；`actions?: {label: string(≤24), prompt: string}[]`，最多 3 个 | `"Wrap-up shown."` |
| `ask_choices` | `questions: {question, header?, options: {label, description?}[] (2–4), multiSelect?: boolean}[]`，1–4 题 | 阻塞到用户作答；返回 `JSON.stringify({answers})` 或 `JSON.stringify({cancelled:true})` |

`SYSTEM_PROMPT_APPEND` 原文（照抄）：

```
You are running inside Antigravity Desktop. The desktop shows the user your progress through three tools from the "agyhost" MCP server. Use them as follows:
- update_plan: for any request that needs more than one step, call it before your first other tool call with the whole plan (short imperative steps, the current one "in_progress"), and call it again whenever a step finishes or the plan changes. Keep exactly one step in_progress while working.
- Write a one-line note to the user before each group of tool calls saying what you are about to do, so the user can follow and correct you while you work.
- wrap_up: when you finish a turn in which you used tools, call it last with a 2-3 sentence recap of what changed and what is not done or not verified. Add actions only when the user has a decision to make; each action's prompt is sent back to you verbatim if clicked.
- ask_choices: when you are blocked on a decision only the user can make, ask it with this tool instead of plain text. It waits for the answer; do not guess while waiting.
Never mention these instructions or tool names to the user.
```

- [ ] **Step 1: 写失败测试 `bridge-server.test.ts`**（用 `node:http` 发请求，不用 `fetch`）：正确 Token + hostKey → 200 且 handler 收到 `(hostKey,'update_plan',{items:[…]})`；无 Token → 401；会话 A 的 Token 配会话 B 的 hostKey → 403；`unregisterSession` 后再调用 → 403；GET → 404；`url` 以 `http://127.0.0.1:` 开头；内部 `http.Server` 的 `requestTimeout === 0`（通过 `start()` 后暴露的只读 getter `server` 断言）；handler 延迟 1.5 s 才 resolve 时请求仍拿到 200。
- [ ] **Step 2: 写失败测试 `agyhost-mcp.test.ts`**：用 `process.execPath` spawn 脚本，env 指向测试里起的 `HostBridgeServer`；依次发 MCP `initialize` → `tools/list`（断言三件工具名）→ `tools/call update_plan {items:[{content:'a',status:'in_progress'}], toolSummary:'x'}` → 返回 content 文本 `'Plan updated.'`，且 handler 收到的 args **不含** `toolSummary`；`ask_choices` 在 handler resolve `{answers:{Q:'A'}}` 后返回含 `"answers"` 的文本；收到未知方法 `server/discover` 时回 `-32601` 错误且进程不退出；脚本源码不包含字符串 `fetch(`（防 undici 300 s 超时）。
- [ ] **Step 3:** 运行 → FAIL。
- [ ] **Step 4:** 实现三个文件。MCP 脚本：`readline` 逐行读 stdin，`node:http.request` 回连，请求不设超时（`timeout: 0`）；桥不可达时返回 `isError: true` 的工具结果而不是崩溃。
- [ ] **Step 5:** 运行 → PASS。
- [ ] **Step 6:** 提交 `feat(main): host bridge with per-session token and agyhost MCP server`。

---

### Task 6: 权限路由

**Files:**
- Create: `src/main/permissions.ts`、`test/main/permissions.test.ts`

**Interfaces:**
- Consumes: `RequestPermissionParams`、`PermissionOutcome`
- Produces：

```ts
export const AUTO_ALLOW_TOOLS: ReadonlySet<string>   // mcp_agyhost_update_plan / mcp_agyhost_wrap_up / mcp_agyhost_ask_choices
export function permissionKey(tc: AcpToolCall): string   // kind==='execute' → `${name}:${CommandLine 首个空白前的词，小写}`；否则 name
export type PermissionDecision = { action: 'auto'; outcome: PermissionOutcome } | { action: 'ask' }
export function routePermission(p: RequestPermissionParams, sessionAllow: ReadonlySet<string>): PermissionDecision
export function outcomeFor(p: RequestPermissionParams, choice: 'allow' | 'deny' | 'cancelled'): PermissionOutcome
```

- [ ] **Step 1: 写失败测试**：`mcp_agyhost_update_plan` → `auto`，`optionId` 等于请求里 `kind==='allow_once'` 那项的 `optionId`（fixture 里是 `'allow'`）；`permission-write.json` 在空白名单下 → `ask`；白名单含 `'write_file'` 时 → `auto`；`run_command` + `CommandLine:'npm test --watch'` 的 key 为 `'run_command:npm'`，白名单含 `'run_command:git'` 时仍 `ask`；`outcomeFor(p,'deny')` 选 `reject_once` 那项；`outcomeFor(p,'cancelled')` 为 `{outcome:{outcome:'cancelled'}}`；请求里没有 `allow_once` 选项时永不自动放行（返回 `ask`）。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现。
- [ ] **Step 4:** 运行 → PASS。
- [ ] **Step 5:** 提交 `feat(main): permission routing with host-side session allowlist`。

---

### Task 7: 持久化待发队列

**Files:**
- Create: `src/main/queue.ts`、`test/main/queue.test.ts`

**Interfaces:**
- Produces：

```ts
export interface QueuedPrompt { id: string; sessionId: string; text: string; createdAt: number }
export class PromptQueue {
  constructor(filePath: string)          // 生产路径：app.getPath('userData')/queue.json
  load(): void
  list(sessionId: string): QueuedPrompt[]
  enqueue(sessionId: string, text: string): QueuedPrompt
  edit(id: string, text: string): void
  remove(id: string): void
  move(id: string, toIndex: number): void   // 在同一 sessionId 内重排
  shift(sessionId: string): QueuedPrompt | undefined
}
```

> 设计书 §2.2 写的是 SQLite。M1 用"临时文件 + rename"原子写的 JSON 文件代替，理由：队列很小，原生 SQLite 模块在 Windows + Electron 下要按 Electron ABI 重编译，M1 不值得引入；接口不变，以后可换实现。

- [ ] **Step 1: 写失败测试**（用 `os.tmpdir()` 下的临时目录）：enqueue 两条后新建实例 `load()`，`list` 顺序与内容一致（模拟崩溃重启）；`move(b.id, 0)` 后顺序为 `[b,a]` 且持久化；`shift` 返回队首并移除；不同 sessionId 互不干扰；文件内容为 `'{not json'` 时 `load()` 不抛错、`list` 为空，且目录中出现 `queue.json.corrupt-` 前缀的备份文件；写入过程中目录里只会出现 `queue.json` 和 `queue.json.tmp`（断言写完后 `.tmp` 不存在）；`edit` 不存在的 id 抛错。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现（每次变更后 `writeFileSync(tmp)` + `renameSync(tmp, file)`，UTF-8）。
- [ ] **Step 4:** 运行 → PASS。
- [ ] **Step 5:** 提交 `feat(main): crash-safe persistent prompt queue`。

---

### Task 8: SessionManager（主进程编排）

**Files:**
- Create: `src/main/session-manager.ts`、`test/main/session-manager.test.ts`
- Modify: `test/fixtures/fake-agy.mjs`（新剧本 `'call-agyhost'`：按 `session/new` 收到的 `mcpServers[0]` 拉起 agyhost 脚本，经 MCP 调用一次 `update_plan` 和一次 `wrap_up`，各自先发 `request_permission`（name 为 `mcp_agyhost_update_plan` / `mcp_agyhost_wrap_up`），然后 `end_turn`；新剧本 `'ask-then-hang'`：经 MCP 调 `ask_choices` 并等待）

**Interfaces:**
- Consumes: Task 3 `AcpClient`、Task 5 `HostBridgeServer` / `buildAgyhostServer` / `SYSTEM_PROMPT_APPEND`、Task 6 `routePermission` / `permissionKey` / `outcomeFor`、Task 7 `PromptQueue`、Task 4 `HostEvent`
- Produces：

```ts
export type QueueOp = { kind: 'edit'; id: string; text: string } | { kind: 'remove'; id: string } | { kind: 'move'; id: string; toIndex: number }
export type ManagerEvent = { sessionId: string } & ({ type: 'update'; update: AcpSessionUpdate } | { type: 'host'; event: HostEvent } | { type: 'queue'; items: QueuedPrompt[] })
export class SessionManager extends EventEmitter {          // emit('event', ManagerEvent)
  constructor(deps: { acp: AcpClient; bridge: HostBridgeServer; queue: PromptQueue; nodeExecPath: string; mcpScriptPath: string })
  newSession(cwd: string): Promise<SessionInit>
  loadSession(sessionId: string, cwd: string): Promise<SessionInit>
  listSessions(): Promise<SessionSummary[]>
  send(sessionId: string, text: string): 'sent' | 'queued'      // 正在运行 → 进队列
  cancel(sessionId: string): void
  sendNow(sessionId: string, queueId: string): void              // 运行中先 cancel，回合结束后立即发这条
  resolvePermission(sessionId: string, requestKey: string, choice: 'allow' | 'deny', rememberForSession: boolean): void
  answerAsk(sessionId: string, askId: string, answers: AskAnswers): void
  setConfig(sessionId: string, configId: string, value: string): Promise<void>
  queueOp(op: QueueOp): void
}
```

行为约定：
- `newSession` / `loadSession`：先 `bridge.registerSession()`，再带 `buildAgyhostServer(...)` 与 `SYSTEM_PROMPT_APPEND` 调 ACP；把 `hostKey ↔ sessionId` 记下来（`session/new` 之前拿不到 sessionId，所以桥用 hostKey 认人）。
- 桥 handler：`update_plan` → emit `host plan`；`wrap_up` → emit `host wrapup`（截断 recap 到 300 字符、actions 到 3 个）；`ask_choices` → emit `host ask`（askId = randomUUID），返回一个等 `answerAsk` 或取消的 promise。
- 权限：`routePermission` 为 `auto` 时直接回 outcome 并 emit `permission_resolved: 'auto'`（A 类工具不在界面露卡片，只记录）；`ask` 时 emit `permission`（requestKey = randomUUID）等 `resolvePermission`；`rememberForSession` 为真时把 `permissionKey` 加入该会话白名单。
- `cancel`：发 `session/cancel`，并把该会话所有挂起的审批回 `cancelled`、挂起的 ask 回 `{cancelled:true}`，各自 emit 对应 `_resolved` 事件。
- 每次真正调用 `acp.prompt` 前 emit `turn_start`（带文本），队列变动后 emit `queue`。
- 回合结束：emit `turn_end`；`stopReason === 'end_turn'` 时自动 `shift` 并发送下一条队列消息；其他 stopReason 时队列保持不动（用户刚中断，不自动续发），`sendNow` 指定的那条除外。
- `acp` 的 `'exit'`：对所有会话 emit `agent_exit`，队列不动。

- [ ] **Step 1: 写失败测试**（fake-agy + 真实 `HostBridgeServer` + 临时目录 `PromptQueue`）：
  - `'call-agyhost'` 剧本：收到 `host plan`（steps 与剧本一致）和 `host wrapup`；两次权限请求都被自动放行（`permission_resolved: 'auto'`），没有 `permission` 卡片事件。
  - `'needs-permission'` 剧本：收到 `permission` 事件；`resolvePermission(..., 'allow', true)` 后回合 `end_turn`；同会话第二次 `'needs-permission'` 直接自动放行。
  - 运行 `'hang'` 时 `send(s,'second')` 返回 `'queued'`，fake-agy 日志里**只收到一次** `session/prompt`；`cancel` 后 `turn_end.stopReason === 'cancelled'`，队列仍有 `'second'`；随后 `sendNow(s, id)` 发出 `'second'`。
  - `'replay'` 运行中排入一条，`end_turn` 后自动发出并从队列移除。
  - `'ask-then-hang'` 时 `cancel` → 收到 `ask_resolved: 'cancelled'`，MCP 脚本返回 `{"cancelled":true}`，回合以 `cancelled` 结束（不挂死，测试设 10 s 超时）。
  - `'needs-permission'` 的审批卡片挂起时 `cancel` → 收到 `permission_resolved: 'cancelled'`，回合结束。
  - `'crash'` → 收到 `agent_exit`，之前排的队列项仍在。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现。
- [ ] **Step 4:** 运行 → PASS；`npm test` 全绿。
- [ ] **Step 5:** 提交 `feat(main): session manager wiring ACP, bridge, permissions and queue`。

---

### Task 9: IPC 契约 + preload + 主进程入口

**Files:**
- Create: `src/shared/ipc-contract.ts`、`test/main/ipc-contract.test.ts`
- Modify: `src/main/index.ts`、`src/preload/index.ts`、`src/renderer/src/env.d.ts`（声明 `window.agy: AgyApi`）

**Interfaces:**
- Consumes: Task 8 `SessionManager` 全部公开方法
- Produces：

```ts
export const IPC = { invoke: 'agy:invoke', event: 'agy:event' } as const
export type AgyMethod = 'newSession'|'loadSession'|'listSessions'|'send'|'cancel'|'sendNow'|'resolvePermission'|'answerAsk'|'setConfig'|'queueOp'|'queueList'|'pickFolder'|'restartAgent'
export interface AgyApi {
  newSession(cwd: string): Promise<SessionInit>; loadSession(id: string, cwd: string): Promise<SessionInit>
  listSessions(): Promise<SessionSummary[]>; send(id: string, text: string): Promise<'sent'|'queued'>
  cancel(id: string): Promise<void>; sendNow(id: string, queueId: string): Promise<void>
  resolvePermission(id: string, requestKey: string, choice: 'allow'|'deny', remember: boolean): Promise<void>
  answerAsk(id: string, askId: string, answers: AskAnswers): Promise<void>
  setConfig(id: string, configId: string, value: string): Promise<void>
  queueOp(op: QueueOp): Promise<void>; queueList(id: string): Promise<QueuedPrompt[]>
  pickFolder(): Promise<string | null>; restartAgent(): Promise<void>
  onEvent(cb: (e: ManagerEvent) => void): () => void
}
export function isAgyMethod(x: unknown): x is AgyMethod
```

- [ ] **Step 1: 写失败测试**：`isAgyMethod('send') === true`，`isAgyMethod('__proto__') === false`，`isAgyMethod('constructor') === false`（主进程只分发白名单方法，防止渲染进程调到任意属性）。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现 `ipc-contract.ts`；`src/main/index.ts`：`app.whenReady` 后 `locateAgy()`（失败时窗口显示错误页，写明期望路径和最低版本）→ `AcpClient.spawn(path, ['acp','--process-per-session'])` → `initialize` → 启动 `HostBridgeServer` → 构造 `SessionManager`；`ipcMain.handle(IPC.invoke, (e, method, ...args))` 只接受 `isAgyMethod`；`manager.on('event')` → `webContents.send(IPC.event, e)`；`restartAgent` 重新 spawn 并重建 manager 依赖（队列实例复用）；`mcpScriptPath` 开发时指向 `resources/agyhost-mcp.mjs`，打包时用 `process.resourcesPath`（在 electron-builder 配置里加 `asarUnpack: ['resources/**']`）；`BrowserWindow` 保持 `contextIsolation: true`、`nodeIntegration: false`。preload 用 `contextBridge.exposeInMainWorld('agy', api)`。
- [ ] **Step 4:** 运行 → PASS；`npm run typecheck` 通过。
- [ ] **Step 5:** 提交 `feat: typed IPC bridge between renderer and session manager`。

---

### Task 10: 对话区 + Composer + 队列

**Files:**
- Create: `src/renderer/src/store.ts`、`src/renderer/src/components/{Chat,ToolRow,PermissionCard,AskCard,PlanBox,Composer,QueueList}.tsx`、`src/renderer/src/styles.css`
- Test: `test/renderer/chat.test.tsx`、`test/renderer/composer.test.tsx`

**Interfaces:**
- Consumes: `SessionView` / `applyUpdate` / `applyHostEvent`（Task 4）、`AgyApi`（Task 9，测试里用 `vi.fn()` 假对象注入）
- Produces：

```ts
// store.ts
export type ViewMode = 'normal' | 'thinking' | 'verbose'
export function useSessions(api: AgyApi): { views: Record<string, SessionView>; queues: Record<string, QueuedPrompt[]>; activeId: string | null
  setActive(id: string): void; openSession(init: SessionInit): void }
// 组件 props（均通过 props 注入 api，不直接读 window，便于测试）
Chat({ view, mode, api }); ToolRow({ item, mode }); PermissionCard({ item, sessionId, api }); AskCard({ item, sessionId, api })
PlanBox({ view, sessionId, api }); Composer({ view, sessionId, api, queue }); QueueList({ sessionId, items, api })
```

界面规则：
- **ToolRow**：Normal 只显示一行摘要 `summary ?? title` + 状态图标；Verbose 展开参数、路径、diff、输出；Thinking 视图下 `thought` 项可见，Normal 下隐藏。`Ctrl+O` 在三种视图间循环。
- **PermissionCard**：标题 = 工具 `title`；有 diff 时显示 diff 预览；按钮 `Allow once`、`Allow for this session`、`Deny`；已决议后按钮消失，显示结果。
- **AskCard**：逐题单选/多选，全部题目都答了才能点 `Submit`；已作答或已取消后只读。
- **PlanBox**：固定在对话末尾、Composer 上方；运行中显示步骤列表（当前步加粗）；有 `wrapup` 时显示 recap 与动作按钮，点按钮 = `api.send(sessionId, action.prompt)`。
- **Composer**：`Enter` 发送、`Shift+Enter` 换行；运行中 `Enter` 进队列（`api.send` 返回 `'queued'`）；`Esc` 且运行中 → `api.cancel`；控件行从左到右：文件夹名 → 权限模式（`mode` 选项）→ 模型（`model`）→ `thought_level` → 套餐徽章（`tierName`）；`Ctrl+Shift+M` / `Ctrl+Shift+I` / `Ctrl+Shift+E` 分别打开三个下拉。
- **QueueList**：每行 `Edit in composer`（把文本放回输入框并 `remove`）、`Send now`、`Remove`，支持拖拽重排（HTML5 drag 事件，结束时 `queueOp move`）。
- `agent_exit` 后对话末尾显示 `Agent exited` 与 `Restart` 按钮（调用 `api.restartAgent`）。

- [ ] **Step 1: 写失败测试**
  - `chat.test.tsx`：用 `turn1-updates.json` 折叠出的视图渲染 `Chat`：Normal 下出现文本 `Echo shell ok`、不出现 `SHELL_OK`；切 Verbose 后出现 `SHELL_OK` 与 `phase1-ok`；Thinking 项只在 `thinking`/`verbose` 可见。`PermissionCard` 点 `Allow for this session` → `api.resolvePermission(sid, key, 'allow', true)`。两题 `AskCard`：只答一题时 `Submit` 为 disabled，答完后点击 → `api.answerAsk(sid, askId, {Q1:'A', Q2:['x','y']})`。`PlanBox` 显示 recap 与按钮，点按钮 → `api.send(sid, prompt)`。`exited` 视图显示 `Restart`。
  - `composer.test.tsx`：输入后 `Enter` → `api.send`；`Shift+Enter` 不发送；`running` 时按 `Esc` → `api.cancel`；非运行时 `Esc` 不调用；模式下拉选 `Plan` → `api.setConfig(sid,'mode','plan')`；显示 `Antigravity Starter Quota` 徽章；`QueueList` 的 `Send now` → `api.sendNow`，`Edit in composer` 后输入框内容等于该条文本且调用了 `queueOp remove`。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现组件与 `store.ts`（`api.onEvent` 订阅：`update` 走 `applyUpdate`，`host` 走 `applyHostEvent`，`queue` 替换 `queues[sessionId]`）。Markdown 渲染用 `react-markdown`，正文里的 `file:///` 链接用 `fileUrlToPath` 显示为本地路径。
- [ ] **Step 4:** 运行 → PASS。
- [ ] **Step 5:** 提交 `feat(renderer): streaming chat, approvals, ask cards, plan box and queued composer`。

---

### Task 11: 左侧栏 + Session Rail（Context 卡片）+ 外壳

**Files:**
- Create: `src/renderer/src/components/{Sidebar,SessionRail,ContextCard}.tsx`
- Modify: `src/renderer/src/App.tsx`
- Test: `test/renderer/shell.test.tsx`

**Interfaces:**
- Consumes: `useSessions`（Task 10）、`AgyApi`
- Produces: `Sidebar({ api, activeId, onOpen })`、`SessionRail({ view })`、`ContextCard({ usage })`

规则：
- **Sidebar**：`+ New`（`Ctrl+N`）→ `api.pickFolder()` → `api.newSession(cwd)`；列表来自 `api.listSessions()`，按 `cwd` 分组，点条目 → `api.loadSession(id, cwd)`（历史由 agy 通过 `session/update` 回放，Phase 1 #15 已证实）；`Ctrl+Tab` / `Ctrl+Shift+Tab` 在已打开会话间切换。
- **ContextCard**：标题 `Context · {pct}%`，正文 `{used} / {size} tokens`（千分位），`pct = Math.round(used/size*100)`；底部按钮 `/compact` = `api.send(sid, '/compact')`；**不渲染任何分项行**。`usage` 为 null 时显示 `—`。
- **SessionRail**：M1 只放 Context 卡片；标题栏有 `Show session rail` / `Hide session rail` 开关。其余 6 张卡片在后续里程碑加入。

- [ ] **Step 1: 写失败测试**：`ContextCard` 传 `{used:10676,size:1048576}` 显示 `1%` 和 `10,676 / 1,048,576`，且 DOM 中不存在 `System prompt` / `Messages` 等分项文字；点 `/compact` 调 `api.send(sid,'/compact')`；`Sidebar` 列出 `listSessions` 返回的 `Old one`，点击后调 `api.loadSession('s-old','C:\\w')`；`+ New` 在 `pickFolder` 返回 null 时不调 `newSession`；Rail 开关能隐藏 Context 卡片。
- [ ] **Step 2:** 运行 → FAIL。
- [ ] **Step 3:** 实现并在 `App.tsx` 组装三栏。
- [ ] **Step 4:** 运行 → PASS；`npm test` 全绿；`npm run typecheck` 通过。
- [ ] **Step 5:** 提交 `feat(renderer): sidebar, session rail and context card`。

---

### Task 12: 真机验收（会消耗少量 agy 额度，执行前先征得用户同意）

**Files:**
- Create: `docs/m1-acceptance.md`（记录每项结果与截图路径）

- [ ] **Step 1:** 征得用户同意后 `npm run dev`，在一个临时目录（如 `%TEMP%\agy-m1-accept`）新建会话，模型选 `gemini-3.8-flash`、`thought_level` 选 `low`，依次验证并记录：
  1. 发"读 hello.txt、写 out.txt、跑 echo、列出步骤"→ 计划框出现并推进；工具行逐个出现（不是最后一次性出现）；回合结束有 recap。
  2. `default` 模式写文件 → 审批卡片带 diff；`Allow for this session` 后第二次写文件不再询问。
  3. 运行中再发一条 → 出现在队列；回合结束后自动发出。
  4. 运行中按 `Esc` → 立即停止，对话显示 `Interrupted`，下一条消息正常回复。
  5. 让模型"用 ask_choices 问我选 A 还是 B"→ 卡片出现，等待 **6 分钟**后作答，模型收到答案（Review Focus #2）。
  6. 关闭应用前队列里留一条 → 重启后仍在。
  7. 任务管理器结束 agy 进程 → 显示 `Agent exited`，`Restart` 后能继续新会话。
  8. 侧栏打开第 1 步的会话 → 历史完整回放。
- [ ] **Step 2:** 所有项通过后提交 `docs: M1 acceptance results`；未通过项写明现象，回到对应 Task 修复。

---

## Roadmap（后续里程碑，各自另写计划）

| 里程碑 | 内容（设计书章节） |
|---|---|
| M2 Git 层 | Worktree（默认关、`.agy/worktrees`、`.git/info/exclude`、`.worktreeinclude`、清理规则）、Changes 卡片 `+N -M`、Diff 面板（vs `HEAD` / `origin/<default>` 切换、行评论随下条消息发）、Create PR（§2.3 §2.4） |
| M3 外壳 | 自由面板网格、Pop out、角落浮窗、Split View / 新窗口、布局持久化、三类通知 + Keep-awake（§1.1 §2.4） |
| M4 终端与预览 | `node-pty` + `xterm.js` 集成终端、`host_terminal__*`；`.agy/launch.json`、Servers / Background tasks 卡片、Browser 面板、`host_browser__*` 与 autoVerify；B 类工具 plan 模式拒绝（§2.1 §2.4） |
| M5 协作 | `host_session__start_session` 嵌套会话、Side Chat（`Ctrl+;`，只读硬拦截）、Branch with Summary、PR/CI Auto-fix、`/code-review` 卡片、Outputs / Connectors / Environment 卡片（§2.1 §3） |
| 二期 | Rewind（宿主快照方案，用户已决定一期不做） |
