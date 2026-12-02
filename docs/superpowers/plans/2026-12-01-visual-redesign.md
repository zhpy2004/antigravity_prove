# 视觉改版（黑曜石紫）第 1–3 段 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把界面换成"黑曜石紫"（深色静态星空 + 玻璃 + 紫色强调），补上用量圆环、欢迎页用量概览、设置页用量重做、上下文构成卡片和小宠物；功能行为不变。

**Architecture:** 皮肤以 `styles.css` 的设计变量为主，少数组件补样式，不重写组件。数字一律有来源：额度来自 agy 官方 `/usage`（已有 `AgyCli`），回合统计来自应用自己的 `usage-log.jsonl`（本计划给它加 token 和 `cwd` 字段），额度趋势来自新增的 `usage-snapshots.jsonl`，上下文总量来自 `usage_update`、各类占比由纯函数估算并标明"估算"。统计、估算、宠物状态都是 `src/shared/` 或 `src/renderer/src/` 下的纯函数，先写测试。

**Tech Stack:** Electron 44 + React 19 + TypeScript，Vitest 5（node / jsdom 两个项目），Testing Library。不新增 npm 依赖（图表用手写 SVG）。

**Spec:** `docs/superpowers/specs/2026-12-01-visual-redesign-design.md`（用户 2026-12-01 批准，含"12-01 审阅修改"）。设计稿：`docs/spec/ui-mockup-direction-a.html`（视觉以它为准，数字是示意）。

**范围：** 设计文档 §9 的第 1–3 段。第 4 段（后台任务、子代理卡片和探针 P1）按批准的排期放到第 3、4 块之后，**另写计划**，本计划不建 `TasksCard` / `AgentsCard`，也不加只给它们用的 `bot`、`list` 图标。

## Global Constraints

- 硬约束：agy 只用 `%USERPROFILE%\.gemini\bin\agy.exe`；不读 `~/.gemini/oauth_creds.json`、`~/.gemini/google_accounts.json`；不写两个 `mcp_config.json`；上下文估算只用应用内存里的对话内容，**不读 agy 的 `brain/` 目录**；用量只用官方 `/usage` 和 `PromptResponse.usage`。
- 本计划不需要发 prompt。真机验收（Task 16）里任何会耗 agy 额度的步骤先问用户。
- 不改任何功能行为、快捷键、IPC 已有方法的语义、已有数据格式；只新增：`UsageEntry` 的可选字段、`usage-snapshots.jsonl`、IPC 方法 `usageSnapshots`、设置项 `appearance`。
- 每个数字都要有来源；没有来源就隐藏或显示"—"，**不显示假数**。
- 深色变量（照抄设计文档 §4.1）：`--bg #0a0818`、`--sidebar rgba(10,8,26,.55)`、`--surface rgba(255,255,255,.035)`、`--surface-2 rgba(255,255,255,.06)`、`--border rgba(165,150,255,.14)`、`--text #ebe8fa`、`--muted #9490b3`、`--accent #9a86ff`、按钮底色 `#7357ff`、`--ok #3ecf8e`、`--danger #ff6b6b`、`--warn #f5b94b`、`--glow rgba(115,87,255,.48)`、`--blur 14px`；圆角卡片 12px、输入框 16px、药丸全圆。
- 浅色变量（§4.2）：背景渐变 `#f9f8fe → #eeebfb`；`--text #1c1840`；`--muted #6c6890`（**手算在 `#eeebfb` 上约 4.45:1，不达标**，Task 1 的对比度测试会逼它加深，建议 `#635f87`，约 5.1:1）；`--border rgba(80,60,160,.15)`；`--accent #5a44f0`。
- 对比度：正文 ≥ 4.5:1；大字、图标、次要文字（`--faint`）、状态色 ≥ 3:1。由 Task 1 的测试实测，不靠肉眼。
- 星空：仅深色、静态、**不做任何动画**；约 260 颗星（半径 0.45–1.5px，透明度 0.25–0.8，白色为主夹少量淡紫、淡蓝）+ 约 10 颗四角星；固定随机种子；铺满窗口的内联 SVG，坐标用百分比；CSS 遮罩：水平中间约 42% 降到约 40% 亮度，纵向上 100% → 底部约 20%。浅色不显示。
- `backdrop-filter` 只用在侧栏、右栏、卡片、输入框这几层，不套在滚动内容的每一行上。
- 颜色语义：热力图、进度条、圆环用强调色（紫）；绿色只表示成功或"增加"，红色只表示失败或"删除"（及配额用尽 / ≥90%）。
- 系统"减少动态效果"：`styles.css` 已有全局 `animation: none !important`，新增动画（只有宠物浮动）自动受它约束，不要绕过。
- 所有新增界面文字进 `src/renderer/src/i18n.ts`，中英文齐全（`zh` 字典的类型会逼你补齐）。
- 所有新增可点击元素可用键盘操作，焦点环用强调色；圆环有含组名和百分比的 `aria-label`。
- 每个任务 TDD（纯样式任务以既有测试全绿 + 预览页截图为准）；任务结束跑 `npx vitest run`、`npm run typecheck`、`npm run lint` 全部干净再提交。
- 写源文件用编辑工具，不用 Bash heredoc（会吞反斜杠、弄乱中文）。
- 截图：用户终端里 `$env:AGY_DEV_CDP_PORT = '9333'; npm run dev` 启动（Claude 可用 Terminal 面板工具），再 `node scripts/dev-shot.mjs <out.png> --url http://localhost:5173/preview.html[?view=…] --width 1440 --height 900 [--scheme light] --restore`。截图放 `docs/redesign-shots/`。
- 每个任务完成后更新 `docs/PROGRESS.md`。

## Review Focus

1. **只有每周限额的套餐（真实账号现状：Gemini 组只有 `weekly`）**：圆环、浮层、欢迎页和设置页的限额只列 agy 给的窗口，不出现空的"5 小时"行；窗口没开始（`resetAt` 为 null）时不显示重置时间。→ Task 8 测试 `weekly-only group lists one window and no reset time when not started`。
2. **升级前的旧日志（没有 token、没有 `cwd`）和全新安装（没有日志）**：大号数字退回回合数，缓存命中率、tok/s、项目文件夹数显示"—"，卡片注明"自 <日期> 起统计"或"发出第一条消息后开始统计"，不出现 `NaN`、`Infinity`、`0%` 冒充的数。→ Task 7 测试 `old entries without tokens or cwd give nulls, not zeros`、`no entries`。
3. **跨午夜、跨月、夏令时的本地日期**：热力图、连续天数、每日柱条按本地日期分组，同一天的回合不会被拆到两格。→ Task 7 测试 `groups by local day across midnight and month end`。
4. **`/compact` 之后、桌面端只回放标题的会话、`usage` 还没到**：上下文卡片各类之和不超过已用量、残差不为负、百分比合计 100；没有对话内容时只显示"已用 / 未使用"两段；`usage` 为 null 时显示"—"不崩。→ Task 12 测试 `estimate above used is scaled down and residual is 0`、`no conversation content gives no breakdown`、`percentages always sum to 100`。
5. **窄窗口（900px 宽、右栏和 Diff 面板都开）和浅色主题**：输入框里圆环和宠物不挤掉模型药丸（第 2 块验收已发现过药丸被裁），宽度 < 560px 时宠物隐藏；浅色下没有遗留暖灰橙。→ Task 3 测试 `no leftover warm palette`；Task 16 的截图和真机第 3 项检查 900px 宽画面；Task 15 用容器查询隐藏宠物。

---

## File Structure

共享（`src/shared/`）
- `usage-summary.ts`（改）：`UsageEntry` 加可选 `inputTokens`、`outputTokens`、`cachedReadTokens`、`thoughtTokens`、`totalTokens`、`cwd`。
- `usage-stats.ts`（新）：回合统计（热力图、连续天数、模型占比、每日回合、缓存命中率、tok/s）。
- `usage-snapshot.ts`（新）：`UsageSnapshot` 类型、从 `parseUsage` 结果生成快照、按窗口生成趋势序列。
- `context-estimate.ts`（新）：token 估算与上下文构成。
- `app-settings.ts`（改）：`appearance: { starfield; pet }`。
- `ipc-contract.ts`（改）：`usageSnapshots(days)`。

主进程（`src/main/`）
- `session-manager.ts`（改）：`logTurn` 记 token 和 `cwd`。
- `usage-snapshots.ts`（新）：`UsageSnapshots`，追加（至多每 30 分钟一行）和读取 `userData/usage-snapshots.jsonl`。
- `host-services.ts`（改）：拿到成功的 `/usage` 时记快照；`usageSnapshots(days)`。
- `index.ts`（改）：创建 `UsageSnapshots` 并注入。
- `preload/index.ts`（改）：暴露 `usageSnapshots`。

渲染（`src/renderer/src/`）
- `styles.css`（改）：变量、舞台、星空遮罩、玻璃、各组件补样式。
- `starfield.ts`（新）：`makeStars`，固定种子生成星点。
- `components/Starfield.tsx`（新）。
- `components/Icon.tsx`（改）：新增 `more`、`gauge`、`alert`、`lock`、`info`、`user`、`activity`。
- `components/Sidebar.tsx`、`components/diff/DiffFileMenu.tsx`（改）：`⋯` 换图标。
- `settings/SettingsPage.tsx`（改）：导航加图标。
- `components/QuotaHint.tsx`（改）：`QuotaBadge` → `QuotaRing`（圆环 + 浮层）。
- `components/charts.tsx`（新）：`Heatmap`、`DailyBars`、`TrendChart`、`RangeToggle` 四个小 SVG 组件。
- `components/UsageOverview.tsx`（新）：欢迎页用量概览卡片。
- `components/Welcome.tsx`（改）：布局改为卡片居中、输入框沉底。
- `settings/UsageSection.tsx`（改）：按 §6.3 重做。
- `settings/GeneralSection.tsx`（改）：星空、小宠物开关。
- `components/ContextCard.tsx`（改）：构成明细 + 未使用空间。
- `components/SessionRail.tsx`（改）：顺序 上下文 → 改动 → 文件 → 会话。
- `pet.ts`（新）：宠物状态判断和像素帧。
- `components/Pet.tsx`（新）。
- `components/Composer.tsx`（改）：圆环、宠物。
- `App.tsx`（改）：挂星空；"查看全部"跳到设置·用量。
- `preview.tsx`（改）：新数据的假数据、`?page=settings&section=usage`。
- `i18n.ts`（改）。

测试
- `test/renderer/theme-contrast.test.ts`（新，node 环境读 CSS）、`test/renderer/starfield.test.tsx`（新）、`test/renderer/icons.test.tsx`（新）、`test/shared/usage-stats.test.ts`（新）、`test/shared/usage-snapshot.test.ts`（新）、`test/main/usage-snapshots.test.ts`（新）、`test/shared/context-estimate.test.ts`（新）、`test/renderer/pet.test.tsx`（新）、`test/renderer/usage-overview.test.tsx`（新）；改 `test/main/usage-tracking.test.ts`、`test/main/app-settings.test.ts`、`test/main/ipc-contract.test.ts`、`test/renderer/quota-hint.test.tsx`、`test/renderer/usage.test.tsx`、`test/renderer/composer-rail.test.tsx`、`test/renderer/helpers.ts`（假 api 加 `usageSnapshots`）。

---

## 第 1 段：皮肤

### Task 1: 设计变量（深 / 浅）与对比度测试

**Files:**
- Modify: `src/renderer/src/styles.css:1-52`（`:root` 和浅色媒体查询；顶部注释改成新风格说明）
- Test: `test/renderer/theme-contrast.test.ts`（新）

**Interfaces:**
- Produces: CSS 变量（后续任务只用变量名，不写字面颜色）：沿用全部旧名（`--bg --sidebar --surface --surface-2 --hover --border --border-strong --text --muted --faint --accent --accent-text --accent-soft --danger --ok --warn --plan --diff-add --diff-del --shadow`），新增 `--accent-strong`（按钮底色，深 `#7357ff` / 浅 `#5a44f0`）、`--bg-2`（舞台渐变另一端，深色取舞台底部深紫、浅 `#eeebfb`）、`--glow`、`--blur`、`--radius`（12px）、`--radius-lg`（16px）。

- [ ] **Step 1: 写失败测试** `test/renderer/theme-contrast.test.ts`：读 `src/renderer/src/styles.css`，取第一个 `:root { … }` 作深色，`@media (prefers-color-scheme: light) { :root { … } }` 里的作浅色覆盖（浅色未写的变量继承深色）；解析 `--name: value;`；只对 `#rrggbb` / `#rgb` 值算 WCAG 相对亮度和对比度。

```ts
const DARK_PAIRS: [fg: string, bg: string, min: number][] = [
  ['--text', '--bg', 4.5], ['--muted', '--bg', 4.5], ['--accent', '--bg', 4.5],
  ['--faint', '--bg', 3], ['--ok', '--bg', 3], ['--danger', '--bg', 3], ['--warn', '--bg', 3],
  ['--accent-text', '--accent-strong', 4.5]
]
const LIGHT_PAIRS = [...DARK_PAIRS, ...DARK_PAIRS.filter(([, b]) => b === '--bg').map(([f, , m]) => [f, '--bg-2', m])]
test('dark tokens match the spec', () => {
  expect(dark['--bg']).toBe('#0a0818'); expect(dark['--accent']).toBe('#9a86ff')
  expect(dark['--accent-strong']).toBe('#7357ff'); expect(dark['--text']).toBe('#ebe8fa')
  expect(dark['--ok']).toBe('#3ecf8e'); expect(dark['--danger']).toBe('#ff6b6b'); expect(dark['--warn']).toBe('#f5b94b')
  expect(dark['--blur']).toBe('14px')
})
test('light tokens match the spec', () => {
  expect(light['--bg']).toBe('#f9f8fe'); expect(light['--bg-2']).toBe('#eeebfb')
  expect(light['--accent']).toBe('#5a44f0'); expect(light['--text']).toBe('#1c1840')
})
test.each(DARK_PAIRS)('dark %s on %s ≥ %d:1', (f, b, min) => expect(contrast(dark[f], dark[b])).toBeGreaterThanOrEqual(min))
test.each(LIGHT_PAIRS)('light %s on %s ≥ %d:1', (f, b, min) => expect(contrast(light[f], light[b])).toBeGreaterThanOrEqual(min))
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/renderer/theme-contrast.test.ts`，期望 token 断言失败（现在是 `#262624`、`#d97757`）。
- [ ] **Step 3: 改 `styles.css` 的两组变量**：值照 Global Constraints；`--accent-soft` 用强调色 12–14% 透明；`--diff-add` / `--diff-del` 用新 `--ok` / `--danger` 的 14% 透明；`--plan` 保留蓝色（Plan 模式药丸）；`--faint` 自定，深色建议 `#757095`（约 4.2:1）；浅色 `--muted` 按测试结果加深。`--accent-text` 保持 `#ffffff`。
- [ ] **Step 4: 跑测试确认通过**，再跑全量 `npx vitest run`（既有测试不该受影响）。
- [ ] **Step 5: 提交** `style: obsidian-violet design tokens with contrast tests`。

### Task 2: 舞台、静态星空和"背景星空"开关

**Files:**
- Create: `src/renderer/src/starfield.ts`、`src/renderer/src/components/Starfield.tsx`
- Modify: `src/shared/app-settings.ts`（`appearance`）、`src/renderer/src/settings/GeneralSection.tsx`、`src/renderer/src/App.tsx`、`src/renderer/src/styles.css`、`src/renderer/src/i18n.ts`
- Test: `test/renderer/starfield.test.tsx`（新）、`test/main/app-settings.test.ts`

**Interfaces:**
- Produces: `interface Star { x: number; y: number; r: number; opacity: number; color: string; sparkle: boolean }`（x、y 为 0–100 的百分比）；`makeStars(seed: number, count?: number, sparkles?: number): Star[]`（默认 260、10）；`<Starfield />`（无 props，固定种子 `20261201`）。
- Produces: `AppSettings.appearance: { starfield: boolean; pet: boolean }`，默认 `{ starfield: true, pet: true }`；`mergeSettings` 对 `appearance` 做浅合并；`SettingsPatch` 允许只传其中一个键。（`pet` 在本任务只进类型和默认值，开关和使用在 Task 14。）

- [ ] **Step 1: 写失败测试**

```ts
test('makeStars is deterministic and within the spec ranges', () => {
  const a = makeStars(7), b = makeStars(7)
  expect(a).toEqual(b)
  expect(a.filter((s) => !s.sparkle)).toHaveLength(260)
  expect(a.filter((s) => s.sparkle)).toHaveLength(10)
  for (const s of a.filter((s) => !s.sparkle)) {
    expect(s.r).toBeGreaterThanOrEqual(0.45); expect(s.r).toBeLessThanOrEqual(1.5)
    expect(s.opacity).toBeGreaterThanOrEqual(0.25); expect(s.opacity).toBeLessThanOrEqual(0.8)
    expect(s.x).toBeGreaterThanOrEqual(0); expect(s.x).toBeLessThanOrEqual(100)
  }
  expect(makeStars(8)).not.toEqual(a)
})
test('the starfield is static and hidden from assistive tech', () => {
  const { container } = render(<Starfield />)
  const svg = container.querySelector('svg.starfield')!
  expect(svg.getAttribute('aria-hidden')).toBe('true')
  expect(container.querySelectorAll('animate, animateTransform')).toHaveLength(0)
})
test('the starfield switch hides it', async () => { /* 用 test/renderer/helpers 渲染 App，settings.appearance.starfield=false 时没有 svg.starfield；GeneralSection 里勾选框 label 为 t('starfield') */ })
```

  `app-settings.test.ts` 加：`normalizeSettings({})` 的 `appearance` 为 `{ starfield: true, pet: true }`；`appearance: { starfield: 'x' }` 回退默认；`mergeSettings(base, { appearance: { starfield: false } })` 保留 `pet`。

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/renderer/starfield.test.tsx test/main/app-settings.test.ts`。
- [ ] **Step 3: 实现**。`makeStars` 用 mulberry32 之类的小 PRNG；颜色约 80% `#ffffff`，其余在淡紫 `#cfc4ff`、淡蓝 `#bcd4ff` 间取。`Starfield` 渲染 `<svg class="starfield" aria-hidden="true" focusable="false">`，普通星为 `<circle cx="x%" cy="y%">`，四角星用嵌套 `<svg x="x%" y="y%" overflow="visible">` 里的一条 path。`App` 在 `settings.appearance.starfield` 为真时把 `<Starfield />` 放在 `.app` 最底层。CSS：`.starfield { position: fixed; inset: 0; z-index: 0; pointer-events: none; mask-image: 水平和纵向两个线性渐变, mask-composite: intersect }`（中间 29%–71% 降到 0.4，纵向 1 → 0.2）；`@media (prefers-color-scheme: light) { .starfield { display: none } }`。`.app` 背景改成舞台三层渐变（底部椭圆 `--glow`、左上淡紫、纵向 `--bg` → `--bg-2`）；浅色用 `--bg` → `--bg-2` 纵向渐变。GeneralSection 新增"外观"小标题和"背景星空"勾选框（浅色下附说明"浅色主题不显示"）。i18n 键：`appearance`、`starfield`、`starfieldLightNote`。
- [ ] **Step 4: 跑测试确认通过** + 全量。
- [ ] **Step 5: 提交** `feat: static starfield stage with a settings switch`。

### Task 3: 组件玻璃样式与强调色

纯样式任务，不改 TSX 结构（Sidebar 选中项如需加类名可以加）。照设计稿 `ui-mockup-direction-a.html` 调。

**Files:**
- Modify: `src/renderer/src/styles.css`
- Test: `test/renderer/theme-contrast.test.ts`（加一条）

- [ ] **Step 1: 写失败测试**

```ts
test('no leftover warm palette or stray fallbacks', () => {
  for (const s of ['#d97757', '217, 119, 87', '#262624', '#30302e', '#1f1e1d', '#3b82f6']) expect(css).not.toContain(s)
  // accent as a background must use --accent-strong (white text on --accent fails contrast)
  expect(css).not.toMatch(/background:\s*var\(--accent\)\s*;/)
})
```

- [ ] **Step 2: 跑测试确认失败**（现有 4 处 `background: var(--accent)`、`#3b82f6` 兜底值）。
- [ ] **Step 3: 改样式**：
  - 4 处按钮 / 发送键底色改 `var(--accent-strong)`；`var(--accent, #3b82f6)`、`var(--bg, #fff)` 去掉兜底值；主按钮加 `box-shadow: 0 0 16px` 的紫光。
  - 玻璃：`.sidebar`、`.rail`、`.rail-card`、`.composer`、`.perm-card`/`.ask-card`/`.plan-box`（以现有类名为准）用半透明底 + `backdrop-filter: blur(var(--blur))` + `1px solid var(--border)`；`.composer` 圆角 `var(--radius-lg)` 加向下阴影；卡片 `var(--radius)`。滚动列表的行（工具行、侧栏会话行）**不加** `backdrop-filter`，只用 `--surface`。
  - `.main`、`.chat`、`.dock` 背景透明，让舞台透出来。
  - 侧栏选中项：`--surface-2` 底 + `1px` 强调色描边。
  - 计划框进度条：强调色渐变 + 轻微发光；上下文 / 额度进度条同理（≥70% 黄、≥90% 红规则不动）。
  - 焦点环：`:focus-visible { outline: 2px solid var(--accent) }`（已有的就改色）。
- [ ] **Step 4: 跑测试确认通过** + 全量 + typecheck + lint。
- [ ] **Step 5: 预览页截图自查**（running、`?view=idle`、`?view=welcome`，深浅各一张），存 `docs/redesign-shots/stage1-*.png`，和设计稿对比，修明显偏差。
- [ ] **Step 6: 提交** `style: glass surfaces and violet accents across components`。

### Task 4: 图标统一

**Files:**
- Modify: `src/renderer/src/components/Icon.tsx`、`src/renderer/src/components/Sidebar.tsx:543`、`src/renderer/src/components/diff/DiffFileMenu.tsx:147`、`src/renderer/src/settings/SettingsPage.tsx:14-80`
- Test: `test/renderer/icons.test.tsx`（新）

**Interfaces:**
- Produces: `IconName` 新增 `more`、`gauge`、`alert`、`lock`、`info`、`user`、`activity`（lucide 风格路径，24 栅格；`more` 为三个点：用 `M5 12h.01M12 12h.01M19 12h.01`，描边圆角端点即成圆点）。后续任务用 `gauge`（圆环浮层"查看全部"可不用）、`alert`（配额横幅）、`activity`（用量概览标题）。

- [ ] **Step 1: 写失败测试**

```tsx
test.each(['more', 'gauge', 'alert', 'lock', 'info', 'user', 'activity'] as IconName[])('icon %s renders a path', (n) => {
  const { container } = render(<Icon name={n} />)
  expect(container.querySelector('path')!.getAttribute('d')).toBeTruthy()
})
test('no glyph icons left: the session ⋯ and diff file ⋯ buttons draw an svg', () => {
  // 渲染 Sidebar（一条会话，悬停按钮）和 DiffFileMenu；按钮 textContent 不含 '⋯'，内含 svg.icon
})
test('settings nav items carry icons', () => {
  // SettingsPage 的 5 个 tab 各有一个 svg.icon：general→gear, account→user, usage→gauge, agy→lock, about→info
})
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/renderer/icons.test.tsx`。
- [ ] **Step 3: 实现**：加路径；两处 `⋯` 换 `<Icon name="more" />`（按钮保留原有 `aria-label`）；`SECTIONS` 每项加 `icon: IconName`。再 `grep` 一遍 `src/renderer/src` 里的 `'⋯' '×' '✓' '▸' '▾'` 字符图标，有就一并换，没有就不动。
- [ ] **Step 4: 跑测试确认通过** + 全量。
- [ ] **Step 5: 提交** `feat: unified line icons, no glyph icons left`。

### Task 5: 第 1 段截图对齐（检查点）

- [ ] **Step 1**：用户终端启动开发模式（见 Global Constraints），按对话中 / 回合结束 / 欢迎页 / 设置·通用 四个画面 × 深浅两套截图，加一张深色 900×800，存 `docs/redesign-shots/stage1-*.png`。
- [ ] **Step 2**：把截图给用户看，逐条记下意见，改完再截。**用户说通过才进入第 2 段**。
- [ ] **Step 3**：更新 `docs/PROGRESS.md`，提交 `docs: stage 1 skin screenshots approved`。

---

## 第 2 段：用量与上下文

### Task 6: 回合日志记 token 和 `cwd`

**Files:**
- Modify: `src/shared/usage-summary.ts:2-17`、`src/main/session-manager.ts:543-570`
- Test: `test/main/usage-tracking.test.ts`

**Interfaces:**
- Produces: `UsageEntry` 新增可选 `inputTokens?`、`outputTokens?`、`cachedReadTokens?`、`thoughtTokens?`、`totalTokens?`（number）和 `cwd?`（string，`normalizeCwd` 后的原生路径）。
- `logTurn(s, stopReason, quotaError = false, usage?: Record<string, number>)`；`endTurn` 传 `result.usage`。字段名照 Phase 1 实测原样取（`inputTokens` / `outputTokens` / `cachedReadTokens` / `thoughtTokens` / `totalTokens`），只收有限数字，缺的不写。

- [ ] **Step 1: 写失败测试**（沿用该文件现有的假 agy / 假 usageLog 写法）

```ts
test('a finished turn logs agy token usage and the session folder', async () => {
  // fake prompt resolves { stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 300, cachedReadTokens: 800, thoughtTokens: 50, totalTokens: 1550, bogus: NaN } }
  expect(entries[0]).toMatchObject({ inputTokens: 1200, outputTokens: 300, cachedReadTokens: 800, thoughtTokens: 50, totalTokens: 1550, cwd: normalizeCwd(CWD) })
  expect(entries[0]).not.toHaveProperty('bogus')
})
test('a turn without usage (error, or agy sent none) logs no token fields', async () => {
  expect(entries[0].inputTokens).toBeUndefined(); expect(entries[0].cwd).toBe(normalizeCwd(CWD))
})
```

- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/main/usage-tracking.test.ts`。
- [ ] **Step 3: 实现**。
- [ ] **Step 4: 跑测试确认通过** + 全量。
- [ ] **Step 5: 提交** `feat: usage log records token usage and folder per turn`。

### Task 7: 回合统计函数

**Files:**
- Create: `src/shared/usage-stats.ts`
- Test: `test/shared/usage-stats.test.ts`

**Interfaces:**
- Consumes: `UsageEntry`（Task 6）。
- Produces:

```ts
export type RangeDays = 7 | 30 | 365
export interface HeatCell { day: string; turns: number; level: 0 | 1 | 2 | 3 | 4 }   // day = 本地 YYYY-MM-DD
export interface UsageStats {
  heat: (HeatCell | null)[][]      // 列 = 周（周一开头），每列 7 格；范围外和未来的格为 null
  activeDays: number; spanDays: number; longestStreak: number; sessions: number
  turns: number; toolCalls: number
  folders: number | null           // 不同 cwd 个数；没有任何带 cwd 的记录为 null
  tokens: number | null            // Σ totalTokens；没有任何带 totalTokens 的记录为 null
  tokensSince: number | null       // 最早一条带 token 记录的 at
  cacheHitRate: number | null      // Σ cachedReadTokens ÷ Σ inputTokens（只算两者都有的记录）；分母 0 为 null
  tokPerSec: number | null         // Σ outputTokens ÷ Σ(durationMs/1000)（只算有 outputTokens 的记录）；分母 0 为 null
  models: { model: string; turns: number; share: number }[]   // 按回合数降序，share 0..1
}
export function computeUsageStats(entries: UsageEntry[], now: number, range: RangeDays): UsageStats
export function dailyTurns(entries: UsageEntry[], now: number, days: number): { day: string; turns: number; quotaError: boolean }[]  // 旧→新，长度 = days，含 0 回合的日子
export function localDay(at: number): string
```

  规则：范围是"今天往前 `range` 个本地日（含今天）"；`range = 365`（"全部"）时 `spanDays` = 从最早一条记录到今天的天数（≤ 365，无记录为 0），其他情况 `spanDays = range`。`level` = 0（0 回合）否则 `clamp(ceil(4 × turns ÷ 范围内单日最大回合), 1, 4)`。`longestStreak` = 范围内连续有回合的本地日最长串。`sessions` = 不同 `sessionId` 个数。

- [ ] **Step 1: 写失败测试**：`counts turns, tools, sessions and folders in range`；`heat levels scale to the busiest day`；`longest streak counts consecutive local days`；`groups by local day across midnight and month end`（用 `new Date(2026, 10, 30, 23, 59)` 和 `new Date(2026, 11, 1, 0, 1)` 构造）；`cache hit rate and tok/s use only entries that have the fields`（例：两条 `inputTokens 1000/cached 600` 和 `1000/200` → 0.4；`outputTokens 300, durationMs 3000` 和 `100, 1000` → 100）；`old entries without tokens or cwd give nulls, not zeros`；`no entries`（全 0，`folders/tokens/cacheHitRate/tokPerSec` 为 null，`spanDays` 365 档为 0）；`dailyTurns fills empty days and flags quota errors`；`'all' range spans from the first entry, capped at 365`。
- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/shared/usage-stats.test.ts`。
- [ ] **Step 3: 实现**。`usage-summary.ts` 里的 `localDay` 挪到这里并导出，`usage-summary.ts` 改为从这里引用（`summarizeUsage` 在 Task 11 之后若无人引用就删掉，连同它的测试）。
- [ ] **Step 4: 跑测试确认通过** + 全量。
- [ ] **Step 5: 提交** `feat: usage stats for heatmap, streaks, cache rate and tok/s`。

### Task 8: 输入框用量圆环和限额浮层

**Files:**
- Modify: `src/renderer/src/components/QuotaHint.tsx`（`QuotaBadge` → `QuotaRing`；`QuotaBanner` 前加 `alert` 图标）、`src/renderer/src/components/Composer.tsx:421`、`src/renderer/src/App.tsx`（传 `onOpenUsage`）、`src/renderer/src/i18n.ts`、`src/renderer/src/styles.css`
- Test: `test/renderer/quota-hint.test.tsx`（改写第一条、加新条）

**Interfaces:**
- Produces: `ringStatus(usage: AgyCliResult | undefined, modelName: string | undefined): { group: string; used: number; buckets: UsageBucket[] } | null` —— 组找不到或组里没有窗口时为 null；`used = 1 − groupStatus(group).remaining`。
- Produces: `<QuotaRing usage modelName fallback onOpenUsage />`：null 时退回现在的 `tier-badge`（显示 `fallback`）；否则一个按钮（`aria-label = t('quotaRingLabel', { group, pct })`，`aria-haspopup="dialog"`，`aria-expanded`），里面 16px SVG 圆环按已用比例描弧，剩余 0 时整圈红色（类名 `empty`）。点开浮层（`role="dialog"`，标题 `t('quotaPopTitle', { group })` = "套餐使用限额 · {group}"）：每个窗口一行——名称（`window === '5h'` → `t('window5h')`，`'weekly'` → `t('windowWeekly')`，其他用 `bucket.name`）、`resetAt` 不为 null 时 `formatUntil(Date.parse(resetAt) − usage.fetchedAt, t)`、已用百分比和进度条；右上"查看全部"按钮调 `onOpenUsage`。Esc 和点外部关闭，焦点回到圆环。
- App：`onOpenUsage = () => { setSection('usage'); setPage('settings') }`，传给 `Composer`（新 prop `onOpenUsage?: () => void`）和 Task 9 的 `UsageOverview`。

- [ ] **Step 1: 写失败测试**（fixture 用 `test/fixtures/agy-cli/usage.json` 的真实样本）：
  - `the ring shows the used share of the current model's tightest window`：Claude Sonnet 4.6 组两窗都是 100% 剩余 → `aria-label` 含 `0%`；改一份 fixture 让 5h 剩 0.3、weekly 剩 0.8 → `70%`。
  - `weekly-only group lists one window and no reset time when not started`：Gemini 组（只有 weekly）点开浮层只有一行"每周 / Weekly"；Claude 组 `resetAt` 为 null 的两行都没有"重置"文字。
  - `at 0% the ring is fully red and the banner stays`（改写原第 2 条：圆环类名含 `empty`，横幅照旧）。
  - `unknown model or no /usage yet falls back to the plan name`（原 72、88 行两条合并改写）。
  - `the popover opens with Enter, closes with Esc and returns focus; "View all" calls onOpenUsage`。
  - 原 `in Chinese` 改为断言中文浮层标题"套餐使用限额 · Gemini Models"。
- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/renderer/quota-hint.test.tsx`。
- [ ] **Step 3: 实现**。i18n 键：`quotaRingLabel`（"{group} 已用 {pct}%"）、`quotaPopTitle`、`window5h`（"5 小时"）、`windowWeekly`（"每周"）、`viewAll`（"查看全部"）、`usedPct`（"已用 {pct}%"）。原 `quotaLeft` 若无人用就删。
- [ ] **Step 4: 跑测试确认通过** + 全量（`composer.test.tsx` 若断言了 `quota-badge` 文本，同步改）。
- [ ] **Step 5: 提交** `feat: composer quota ring with a per-window limits popover`。

### Task 9: 图表小组件与欢迎页"用量概览"

**Files:**
- Create: `src/renderer/src/components/charts.tsx`、`src/renderer/src/components/UsageOverview.tsx`
- Modify: `src/renderer/src/components/Welcome.tsx`（布局）、`src/renderer/src/App.tsx`（传 `onOpenUsage`）、`src/renderer/src/preview.tsx`（`usageLog` 返回约 60 天的假记录，近 10 天带 token 和 cwd）、`src/renderer/src/i18n.ts`、`src/renderer/src/styles.css`
- Test: `test/renderer/usage-overview.test.tsx`（新）、`test/renderer/welcome.test.tsx`（如布局断言受影响则同步）

**Interfaces:**
- Consumes: `computeUsageStats`、`RangeDays`、`HeatCell`（Task 7）；`ringStatus`（Task 8）。
- Produces（`charts.tsx`）：
  - `<Heatmap heat={UsageStats['heat']} label={string} />`：SVG，每格 `<rect>` 带 `<title>`（"{day} · {turns} 回合"），`data-level`，颜色用强调色按 level 0–4 的五档透明度。
  - `<RangeToggle value={RangeDays} onChange={(r: RangeDays) => void} />`：三个按钮 7 天 / 30 天 / 全部，`aria-pressed`。
  - `<DailyBars days={ReturnType<typeof dailyTurns>} />`：每天一根柱，`quotaError` 的柱类名 `error`（红），`<title>` 同上。
  - `<TrendChart series={{ label: string; points: { at: number; remaining: number }[] }[]} from={number} to={number} />`：折线 + 渐变填充，y 轴 0–100% 剩余（Task 11 用）。
- Produces: `<UsageOverview api usage modelName onOpenUsage />`。

  内容照设计文档 §6.2：标题（`activity` 图标 + "用量概览"）和右上 `RangeToggle`（默认 30）；左：`Heatmap`、大号数字（`tokens !== null` → `formatTokens(tokens)` + "近 N 天 tokens"，否则回合数 + "近 N 天回合"）、小字"活跃 {activeDays} / {spanDays} 天 · 最长连续 {longestStreak} 天 · 共 {sessions} 个会话"；右：限额（`ringStatus` 的全部窗口，规则同 Task 8，没有就整块不显示）、模型占比（前 4 个 + 其他）；底部一行：回合数、工具调用、项目文件夹、缓存命中率、平均 tok/s，null 显示"—"；`tokensSince` 不为 null 时注"自 {date} 起统计 token"；`turns === 0` 时显示 `t('overviewEmpty')`（"发出第一条消息后开始统计"）。切换范围时重新 `api.usageLog(range)`。

  `formatTokens`：< 1000 原样，< 1e6 `12.3K`，否则 `4.56M`（放 `UsageOverview.tsx` 里导出，测试覆盖）。

  Welcome 布局：`UsageOverview` 在中间（最宽约 760px），最近项目按钮移到卡片下面，输入框区（含 worktree 行）贴底。欢迎页模型名用现有给 `QuotaBanner` 算的那个。Welcome 新增 prop `onOpenUsage?: () => void`，App 传 Task 8 的同一个回调。

- [ ] **Step 1: 写失败测试**：
  - `shows tokens when the log has them, otherwise turns`。
  - `the footer shows dashes for figures without a source`（旧记录：缓存命中率、tok/s、项目文件夹都是"—"）。
  - `switching the range reloads the log for that many days`（假 api 的 `usageLog` 先 30 后 7、365）。
  - `limits list only the windows agy reports for the selected model's group`（Gemini → 一行"每周"）。
  - `no turns yet shows the empty hint`。
  - `formatTokens`：`999 → '999'`、`12_345 → '12.3K'`、`4_560_000 → '4.56M'`。
  - `heatmap cells carry their day and turn count`（`<title>` 文本）。
- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/renderer/usage-overview.test.tsx`。
- [ ] **Step 3: 实现**（i18n 键：`usageOverview`、`range7`、`range30`、`rangeAll`、`tokensInDays`、`turnsInDays`、`activeLine`、`colToolCalls`、`colFolders`、`cacheHitRate`、`tokPerSec`、`tokensSince`、`overviewEmpty`、`modelShare`、`limits`、`otherModels`）。
- [ ] **Step 4: 跑测试确认通过** + 全量。
- [ ] **Step 5: 提交** `feat: usage overview card on the welcome screen`。

### Task 10: 额度快照记录

**Files:**
- Create: `src/shared/usage-snapshot.ts`、`src/main/usage-snapshots.ts`
- Modify: `src/main/host-services.ts`（`agyCli` 成功拿到 `usage` 时记一次；新方法 `usageSnapshots(days)`，加进 `HOST_METHODS`）、`src/main/index.ts`、`src/shared/ipc-contract.ts`、`src/preload/index.ts`、`test/renderer/helpers.ts`
- Test: `test/shared/usage-snapshot.test.ts`、`test/main/usage-snapshots.test.ts`、`test/main/host-services.test.ts`、`test/main/ipc-contract.test.ts`

**Interfaces:**
- Produces（shared）：

```ts
export interface UsageSnapshot { at: number; buckets: { group: string; window: string; remaining: number }[] }
export function snapshotFromUsage(data: unknown, at: number): UsageSnapshot | null   // parseUsage 失败或没有窗口 → null
export function trendSeries(snaps: UsageSnapshot[], group: string): { label: string; points: { at: number; remaining: number }[] }[]  // 每个 window 一条线，按时间升序
```

- Produces（main）：`class UsageSnapshots { constructor(file: string, o?: { minGapMs?: number }); record(s: UsageSnapshot): boolean; read(sinceMs: number): UsageSnapshot[] }`。`minGapMs` 默认 30 分钟；距上一条不足就不写并返回 false（上一条时间在第一次 `record` 时从文件最后一行读，之后记在内存）；写法照 `UsageLog`（`appendFileSync`，坏行跳过）。文件 `userData/usage-snapshots.jsonl`，不做轮转（约 10 KB / 天）。
- IPC：`usageSnapshots(days: number): Promise<UsageSnapshot[]>`。

- [ ] **Step 1: 写失败测试**：
  - shared：`snapshotFromUsage turns the real /usage sample into three buckets`（fixture → Gemini weekly 0、Claude weekly 1、Claude 5h 1）；`unparseable data gives null`；`trendSeries gives one line per window, oldest first`。
  - main：`records at most once per 30 minutes, also across restarts`（同一文件新建第二个实例，20 分钟后 `record` 返回 false，31 分钟后 true）；`read skips torn lines and filters by time`。
  - host-services：`a successful /usage answer is snapshotted; a failed one is not`。
  - ipc-contract：方法表含 `usageSnapshots`。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现**；写快照失败（磁盘问题）只吞掉，不影响 `/usage` 结果。
- [ ] **Step 4: 跑测试确认通过** + 全量 + typecheck。
- [ ] **Step 5: 提交** `feat: local quota snapshots for the usage trend`。

### Task 11: 设置页"用量"重做

**Files:**
- Modify: `src/renderer/src/settings/UsageSection.tsx`、`src/renderer/src/preview.tsx`（`usageSnapshots` 假数据；支持 `?page=settings&section=usage` 直接打开设置页）、`src/renderer/src/i18n.ts`、`src/renderer/src/styles.css`
- Test: `test/renderer/usage.test.tsx`

**Interfaces:**
- Consumes: `Heatmap`、`RangeToggle`、`DailyBars`、`TrendChart`（Task 9）；`computeUsageStats`、`dailyTurns`（Task 7）；`trendSeries`、`api.usageSnapshots`（Task 10）。

  页面自上而下：
  1. **限额**：每组一个区块，组内每个窗口一张卡（名称、已用进度条、重置时间或"未开始"、剩余百分比、agy 的说明文字）；组内只有一个窗口时卡片通栏（类名 `single`）。取不到 `/usage` 时沿用现有错误提示（未登录、API key、原文输出），下面的统计照常显示。
  2. **近 7 天趋势**：每组一张 `TrendChart`（`api.usageSnapshots(7)` + `trendSeries`）；某组点数 < 2 时显示 `t('trendCollecting')`（"数据积累中"）。
  3. **使用热力图**：`RangeToggle` + `Heatmap`，同 Task 9。
  4. **近 28 天每日回合数**：`DailyBars`（`dailyTurns(entries, now, 28)`）。
  5. **按模型**：近 7 天各模型回合占比（`computeUsageStats(entries, now, 7).models`）。
  页面打开时 `api.usageLog(365)` 取一次，各部分在前端按范围切分；刷新按钮同时刷新 `/usage`、日志和快照；5 分钟自动刷新 `/usage` 的现有行为保留。

- [ ] **Step 1: 改写 / 新增测试**：保留原 2、3、4 条（打开时查询、5 分钟刷新、API key / 原文）；原 1 条改为 `one block per group, one card per window; a single window spans the row`；原 5、6 条改为 `daily bars mark quota-error days in red`、`no turns recorded yet`；新增 `trend shows "collecting" with fewer than 2 snapshots, a chart otherwise`、`by-model shares cover the last 7 days`、`stats still render when /usage fails`。
- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/renderer/usage.test.tsx`。
- [ ] **Step 3: 实现**。完成后 `summarizeUsage` 若已无引用，删掉它和 `test/shared/usage-summary.test.ts` 里对应的测试（`UsageEntry` 类型留在 `usage-summary.ts`）。
- [ ] **Step 4: 跑测试确认通过** + 全量 + typecheck + lint。
- [ ] **Step 5: 提交** `feat: redesigned usage settings with trend, heatmap and daily bars`。

### Task 12: 上下文构成卡片与右栏顺序

**Files:**
- Create: `src/shared/context-estimate.ts`
- Modify: `src/renderer/src/components/ContextCard.tsx`、`src/renderer/src/components/SessionRail.tsx`、`src/renderer/src/i18n.ts`、`src/renderer/src/styles.css`
- Test: `test/shared/context-estimate.test.ts`（新）、`test/renderer/composer-rail.test.tsx`

**Interfaces:**
- Produces:

```ts
export type ContextPart = 'user' | 'agent' | 'tools' | 'host' | 'system' | 'used' | 'unused'
export interface ContextBreakdown {
  size: number; used: number
  estimated: boolean                                        // false = 没有对话内容，只有 used + unused 两段
  parts: { part: ContextPart; tokens: number; pct: number }[]  // pct 为整数，合计 100；顺序 user, agent, tools, host, system, unused
}
export function estimateTokens(text: string): number       // ceil(ASCII 字符 ÷ 4 + 非 ASCII 字符 ÷ 1.5)
export function contextBreakdown(items: TranscriptItem[], usage: { used: number; size: number }): ContextBreakdown
```

  归类：`user` = user 项 `text` + 附件文件名；`agent` = agent 项 `text`；**thought 项不计**；`tools` = 名字不以 `mcp_agyhost_` 开头的 tool 项的 `title`、`JSON.stringify(rawInput)`、`output`、各 diff 的 `oldText` + `newText`；`host` = `mcp_agyhost_` 开头的 tool 项（同样字段）+ ask 项的问题、选项和回答文本；`system`（"系统提示、工具定义及其他"）= `used − (user + agent + tools + host)`；若估算和 > `used`，四类按比例缩小到和为 `used`，`system = 0`；`unused = max(0, size − used)`。**没有任何 user / agent / tool 内容时**：`estimated = false`，`parts` 只有 `used`（= `used`）和 `unused` 两段。百分比用最大余数法取整，保证合计 100（`size` 为 0 时全部 0）。

- `ContextCard`：标题 `t('contextPct', { pct })`（已用占比）；分段条代表整个窗口：各类色块（色点颜色：user 紫、agent 淡紫、tools 蓝、host 黄、system 灰）+ 斜纹"未使用"段；≥70% / ≥90% 时整段已用部分加 `warn` / `danger` 类（现有规则）；每类一行：色点、名称、token 数、百分比；下方"已用 / 总量"和 `/compact`；底部小字 `t('contextNote')`（"总量与未使用空间为准确值，各类占比为估算值"），`estimated` 为 false 时不显示这行小字。`usage` 为 null 时显示"—"和 `/compact`。
- `SessionRail` 顺序改为：`ContextCard` → `ChangesCard` → `FilesCard` → `SessionCard`。

- [ ] **Step 1: 写失败测试**：
  - `estimateTokens`：`'abcd' → 1`、`'你好吗' → 2`、`'' → 0`。
  - `splits used tokens into user, agent, tools and host; the rest is system`。
  - `thoughts are not counted`。
  - `estimate above used is scaled down and residual is 0`。
  - `no conversation content gives no breakdown`（只有 notice / 空 → `estimated: false`，两段）。
  - `percentages always sum to 100`（多组随机数，含 `size` 很大、`used` 很小）。
  - `composer-rail.test.tsx`：`the context card lists each part with tokens and percent, plus unused space`；`the rail order is context, changes, files, session`；`usage not reported yet shows a dash`。
- [ ] **Step 2: 跑测试确认失败**。
- [ ] **Step 3: 实现**（i18n 键：`ctxUser`、`ctxAgent`、`ctxTools`、`ctxHost`、`ctxSystem`、`ctxUsed`、`ctxUnused`、`contextNote`）。估算用 `useMemo` 依 `view.items` 和 `view.usage` 计算。删掉 `ContextCard` 顶部"不编造明细"的注释，换成说明哪些是准确值、哪些是估算。
- [ ] **Step 4: 跑测试确认通过** + 全量。
- [ ] **Step 5: 提交** `feat: context card shows an estimated breakdown and unused space`。

### Task 13: 第 2 段截图对齐（检查点）

- [ ] **Step 1**：截图：欢迎页（有数据 / 空数据各一）、对话中（圆环 + 浮层打开、上下文卡片）、设置·用量，深浅两套；另截一张"只有每周限额"的浮层（preview 选 Gemini 模型）。存 `docs/redesign-shots/stage2-*.png`。
- [ ] **Step 2**：给用户看，按意见改，**用户说通过才进入第 3 段**。
- [ ] **Step 3**：更新 `docs/PROGRESS.md`，提交。

---

## 第 3 段：小宠物

### Task 14: 先出"等待""出错"形象稿（检查点）

**Files:**
- Create: `docs/spec/pet-states.html`（静态 HTML：五个状态并排，深浅两套背景，每个都带气泡；像素网格照设计稿 `ui-mockup-direction-a.html` 第 212 / 276 / 300 行的三个 SVG，11 × 10 格、每格 4px）

- [ ] **Step 1**：照搬待机、工作、完成三帧；新画"等待"（眼睛的瞳孔格移到眼睛上沿 + 气泡"等你确认"）、"出错"（两只眼画成 × 形 + 气泡"出错了"）。
- [ ] **Step 2**：在预览窗格给用户看。**用户确认后才做 Task 15**；按意见改到通过。
- [ ] **Step 3**：提交 `docs: pet waiting and error poses`。

### Task 15: 小宠物组件、状态映射和开关

**Files:**
- Create: `src/renderer/src/pet.ts`、`src/renderer/src/components/Pet.tsx`
- Modify: `src/renderer/src/components/Composer.tsx`、`src/renderer/src/settings/GeneralSection.tsx`、`src/renderer/src/App.tsx`（把 `settings.appearance.pet` 传给 Composer）、`src/renderer/src/i18n.ts`、`src/renderer/src/styles.css`、`src/renderer/src/preview.tsx`（`?pet=idle|work|wait|error|done` 强制状态，方便截图）
- Test: `test/renderer/pet.test.tsx`（新）

**Interfaces:**
- Produces（`pet.ts`）：

```ts
export type PetMood = 'idle' | 'work' | 'wait' | 'error' | 'done'
export function lastTurnOutcome(items: TranscriptItem[]): 'ok' | 'error' | 'interrupted' | null
  // 看最后一个 user 项之后的 notice：以 "Error:" 开头 → error；"Interrupted" → interrupted；没有 user 项 → null；否则 ok
export function hasPending(items: TranscriptItem[]): boolean
  // 有 permission 项无 resolution，或 ask 项无 answers（含 deferred）
export function petMood(i: { running: boolean; pending: boolean; outcome: ReturnType<typeof lastTurnOutcome>; quotaEmpty: boolean; endedAt: number | null; now: number }): PetMood
  // 优先级：pending → wait；running → work；outcome==='error' 或 quotaEmpty → error；outcome==='ok' 且 now − endedAt < 4000 → done；否则 idle
export const PET_FRAMES: Record<PetMood, string[]>   // 每帧 10 行 × 11 字符；图例 '.' 空、'a' 强调色、'd' 暗强调色、'e' 深色眼、'w' 白、'c' 腮红、't' 天线尖
```

  颜色：`a` = `var(--accent)`，`d` = `color-mix(in srgb, var(--accent) 55%, #000)`，`e` = `#0b1020`，`w` = `#fff`，`c` = `#ff8fb1`，`t` = `#f5b94b`（设计稿的 `--c5`、`--c4`）。帧内容取自 Task 14 确认的稿。
- `<Pet mood={PetMood} />`：44 × 40 SVG（`shape-rendering="crispEdges"`），外层 `aria-hidden="true"`、`pointer-events: none`，`mood !== 'idle'` 时有气泡（i18n：`petWork` "处理中…"、`petWait` "等你确认"、`petError` "出错了"、`petDone` "搞定啦"）。
- Composer：`settings.appearance.pet` 为真时在输入框上沿右侧渲染 `<Pet />`；`endedAt` 由 Composer 记录 `view.running` 从 true 变 false 的时刻（`useRef`），并用一个 4 秒定时器触发重渲染回到 idle；`quotaEmpty` = `ringStatus(...)` 不为 null 且 `used === 1`。
- CSS：`.composer { container-type: inline-size }`，`@container (max-width: 559px) { .pet { display: none } }`；浮动动画 2.4 秒（全局"减少动态效果"规则会停掉它）。
- GeneralSection "外观"下加"小宠物"勾选框（`t('pet')`）。

- [ ] **Step 1: 写失败测试**：
  - `lastTurnOutcome`：报错 notice → error；"Interrupted" → interrupted；正常 → ok；空 → null；**上一回合报错、新回合正常结束 → ok**（只看最后一个 user 项之后）。
  - `hasPending`：未决审批 / 未答提问 / deferred 提问为 true；都已处理为 false。
  - `petMood` 优先级表（`test.each`）：pending+running → wait；running → work；error → error；quotaEmpty → error；ok 且 3999ms → done；ok 且 4000ms → idle；interrupted → idle。
  - `every frame is 10 rows of 11 known symbols`。
  - `the pet is decorative and follows the switch`（`aria-hidden`；`appearance.pet = false` 时不渲染）。
  - `shows "done" for 4 seconds after a turn ends`（`vi.useFakeTimers()`，running true → false，断言气泡"搞定啦"，推进 4000ms 后消失）。
- [ ] **Step 2: 跑测试确认失败**：`npx vitest run test/renderer/pet.test.tsx`。
- [ ] **Step 3: 实现**。
- [ ] **Step 4: 跑测试确认通过** + 全量 + typecheck + lint。
- [ ] **Step 5: 提交** `feat: composer pet with mood from session state`。

### Task 16: 第 3 段截图、真机验收和收尾

- [ ] **Step 1**：截图五个宠物状态（`preview.html?pet=…`）+ 对话页 900 × 800（宠物在 / 不挤药丸）+ 输入框 < 560px（宠物隐藏），深浅两套。存 `docs/redesign-shots/stage3-*.png`，给用户看，按意见改。
- [ ] **Step 2：真机验收**（用户终端启动；不发 prompt 就不耗额度，需要发的先问用户），结果写进新文件 `docs/redesign-acceptance.md`：
  1. 设置里关 / 开星空、小宠物，立即生效，重启后保持。
  2. Windows "动画效果"关闭（`prefers-reduced-motion`）时宠物不浮动。
  3. 窗口缩到 900px 宽、右栏和 Diff 面板都开：布局不破，模型药丸不被裁。
  4. 真实账号（Gemini 组只有每周限额）：圆环、浮层、欢迎页、设置页限额都只显示每周，没有空的 5 小时行。
  5. 审批、提问、队列、Diff、Create PR、worktree 行为与改版前一致（抽查，可借用第 2 块验收清单不耗额度的几项）。
  6. （耗额度，先问用户）发一条消息：宠物 工作 → 完成 → 待机；回合结束后欢迎页 / 设置页出现带 token 的记录，缓存命中率、tok/s 有数。
- [ ] **Step 3**：全量 `npx vitest run`、`npm run typecheck`、`npm run lint`，把输出摘要写进 `docs/PROGRESS.md`（Done so far / Current state / Next steps 和"最后更新"）。
- [ ] **Step 4**：提交 `docs: visual redesign stages 1-3 acceptance`。

---

## 执行备注

- 第 4 段（后台任务、子代理、探针 P1、`bot` / `list` 图标）不在本计划。第 3、4 块完成后另写计划。
- 设计文档 §4.4 列的 `palette` 图标在第 1–3 段没有用处，不加（YAGNI）；`activity` 用在用量概览标题。
- 设计文档 §5 里 `TitleBar`、`Chat`、`ToolRow`、`PermissionCard`、`AskCard`、`PlanBox` 只换样式，归在 Task 3。
- 偏离计划的决定照惯例记成 `Ruling:` 行，写在执行记录 `docs/redesign-ledger.md`。
- Task 5、13、14 是和用户对齐的检查点，不能由子代理代答"通过"。
