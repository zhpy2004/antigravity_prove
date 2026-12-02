# Antigravity 生态调研：GitHub 上可参考的项目

> 调研时间：2026-12（星数、更新时间是调研当时的快照）。
> **只读了各项目的 README / 介绍页，没有读源码，也没有运行任何一个。** 下面凡是写"做了某功能"，都是项目自己的说法，不是我们验证过的结论。
> 用途：后续做 UI 和功能规划时的参考库。和 `phase1-report.md`（实测结论）冲突时，以实测为准。

## 1. 怎么用这份文档

- 规划任何新功能或改版前，先在第 4 节找有没有现成做法，再决定要不要借鉴。
- **涉及 UI 前端的设计，一律先出可视化设计稿（预览页截图或 HTML 稿）和用户对齐，通过后再写实现。** 用户对当前 UI 不满意，且还没有系统用过各功能，不能靠"我觉得合理"推进。
- 借鉴只借思路和交互，不拷代码（见第 6 节许可风险）。

## 2. 同类竞品：驱动 `agy acp` 的前端

这是最该参考的一类，因为它们和我们面对同一个协议、同样的限制。

| 项目 | 形态 | 值得看的点 |
|---|---|---|
| [Rinyin/agy-mobile](https://github.com/Rinyin/agy-mobile)（含 `agy-desktop`） | Tauri v2 + React + Go bridge + Android | **和我们最像**。Windows 桌面端：流式 Markdown、可折叠 Thoughts、工具调用卡片、Plan、Swarm 子会话钻取、`/` 补全、`@` 文件引用、图片/文件附件、行级 Diff、只读文件树、Git 面板、内置 ConPTY 终端、配额/Credits 查看器、MCP/Plugins/Agents 管理弹窗、托盘驻留。架构上多了一层 Go bridge（SQLite 事件流，支持断线补发） |
| [liansishen/oh-my-agy](https://github.com/liansishen/oh-my-agy) | 终端前端（Tern 协议，Bun 单文件） | 多阶段 Todo HUD；思考档位按模型真实能力显示（4 档 / 3 档 / 禁用）；全屏 Git Diff/Commit（Split / Inline / 目录树 / Stage / Amend）；`elicitation` 问答卡片（单选 / 多选 + Other，键盘全可达）；Swarm 看板；压缩（compaction）前历史折叠；底栏显示 tok/s 和缓存命中率；`/resume` 带对话预览 |
| [Kagura-0001/lucid](https://github.com/Kagura-0001/lucid) | 零依赖 TUI，已进官方 ACP clients 目录 | 只读工具步骤归并成一行 `• Explored`，旧回合折叠成一行摘要；Swarm/子代理 dock（状态、进度、耗时）；`!cmd` 直接跑本地 shell；后台会话 |
| [chenmobeili-hash/agy-coopanion](https://github.com/chenmobeili-hash/agy-coopanion) | Electron 桌宠 | 把 thinking / working / talking / waiting / happy / error 映射成动画。只是有趣的点子，优先级低 |

oh-my-agy 记录的 `agy acp` 能力边界（与我们的 Phase 1 实测基本吻合，可当交叉验证）：

- 不支持运行中 steer 注入，只能等回合结束或取消后再发；
- `--fork` 不可用，会退化成加载原会话；
- `/usage` 只有会话级 token / 缓存统计，不是账户配额周期面板（配额要另想办法，见第 4 节"用量"）。

## 3. 增强 Antigravity 自身的插件

入口：[biTQ-m/awesome-antigravity-plugins](https://github.com/biTQ-m/awesome-antigravity-plugins)（收录 190+ 个，带权限分级，分类很全）。它们多数是 Antigravity 桌面端的侧栏插件，不能直接用，但 UI 和功能思路可以参考。

**Claude 风格 UI**（和我们目标一致）：Anti-Claude（步骤叙述、TodoWrite 进度卡）、agy-claude-style、AGY Powertools（紧凑排版、阶段汇报、会话分支）。

**用量 / 上下文 / 缓存面板**：

- [Swarm Cost Monitor](https://github.com/Mekathun/antigravity-swarm-cost-monitor)：按 Swarm / Worker / 模型拆分成本；当前会话上下文构成（系统提示+工具定义 / 工具输出 / 助手回复 / 思考 / 用户消息）；逐轮增长图；5h 配额弧形仪表。
- [ag-usage](https://github.com/crsxmilitaru/ag-usage)：配额仪表板、重置时间线、使用热力图、状态栏项，布局可自定义。
- AGY Lens（缓存观测）、AGY Vitals、AGY Powerline（状态栏，22 套主题）、Antigravity Pulse（步骤卡 + 卡死检测）等。
- Qufu Antigravity Monitor：用 `agy -p "/usage"` 取配额，不耗 token。

**会话健康**：[agy-dart](https://github.com/zou172866/Antigravity-agy-dart)（298★）——缓存预热与到期提醒、卡死会话救援、后台静默耗配额预警、`/compact` 后恢复现场、大输出只传关键行。

**会话工具**：消息书签、项目固定面板、行内编辑器、文档预览（PDF/Office）。

## 4. 对我们的借鉴建议

状态栏含义：**未排期**＝只是候选，没有和用户对齐过，也没有任何实现。

| # | 主题 | 参考 | 说明 | 状态 |
|---|---|---|---|---|
| 1 | 用量 / 配额视图 | Qufu Monitor、ag-usage、agy-desktop | 用 `agy -p "/usage"` 取配额，不碰凭证、不耗 token；仪表 + 重置倒计时。是目前最大的缺口 | 未排期 |
| 2 | 工具步骤折叠 | lucid | 只读步骤归并成 `Explored`，旧回合折叠成一行 | 未排期 |
| 3 | Todo / Plan HUD | oh-my-agy | 多阶段进度，完成后自动收起。我们已有计划框，可对照看差距 | 未排期 |
| 4 | `elicitation` 问答卡片 | oh-my-agy | 已验证 `agy acp` 能完整支持，需核对我们现有选择题卡是否覆盖多选 + Other + 键盘 | 未排期 |
| 5 | 上下文构成面板 | Swarm Cost Monitor | 把 Context 卡从"一根进度条"升级成"构成 + 增长趋势" | 未排期 |
| 6 | 思考档位按模型能力显示 | oh-my-agy | 不同模型实际支持的档位不同（4 档 / 3 档 / 禁用），避免给出无效选项 | 未排期 |
| 7 | Swarm / 子代理钻取 | agy-desktop、lucid | 子会话状态、进度、耗时，可点进查看 | 未排期 |
| 8 | 卡死 / 额度耗尽预警 | agy-dart、Pulse | 卡死检测、静默耗额度预警 | 未排期 |
| 9 | `/` 命令与 `@` 文件补全 | agy-desktop、oh-my-agy | 输入框补全 | 未排期 |
| 10 | 内置终端、文件树 | agy-desktop | 体量大，Rewind 之外的范围需用户决定 | 未排期 |

## 5. 不建议参考

- [lbjlaq/Antigravity-Manager](https://github.com/lbjlaq/Antigravity-Manager)（34k★）、[Draculabo/AntigravityManager](https://github.com/Draculabo/AntigravityManager)：账号切换、本地 API 反代。要接触 OAuth 凭证，和我们"不读 `oauth_creds.json`、不反代"的硬约束冲突，也有 ToS 风险。

## 6. 风险与注意事项

- **读取 `~/.gemini/antigravity/brain/transcript.jsonl`**：多数监控插件靠它取数。它不在我们硬约束的禁止清单里，但在 `~/.gemini` 下；若要借鉴，先和用户确认边界。
- **许可**：agy-coopanion 是 AGPL-3.0，其余多为 MIT；一律不拷代码。
- **协议限制不变**：运行中不能 steer、没有 Rewind 接口、`fork` 不可用（见 `phase1-report.md`），任何借鉴来的功能都要先核对这些限制。
- 这些项目大多发布时间短、星数低，成熟度参差；星数高的反而是第 5 节不建议参考的那类。

## 7. 后续（待用户决定）

1. 先和用户对齐"当前 UI 哪里不满意"（具体到页面 / 组件），产出设计稿后再动手。
2. 用户还没系统用过现有功能，可先用 agy-desktop / oh-my-agy 的功能清单对照做一次"功能合理性走查"。
3. 若要深入，下一步读 agy-desktop 和 oh-my-agy 的源码，核对协议细节（尤其 `elicitation`、Swarm 事件、配额获取）。
