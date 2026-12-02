# Antigravity Desktop

Electron + React + TypeScript 桌面应用，通过 stdin/stdout JSON-RPC 合规驱动本机官方 `agy acp`（1.5.9），复刻 Claude Code Desktop 的交互体验。

## 每次开新会话先读

1. `docs/PROGRESS.md`：当前进度、已做的决定、下一步、踩过的坑。**从这里接着做。**
2. `docs/superpowers/plans/2026-11-26-antigravity-desktop-m1.md`：M1 实施计划，包含全局约束和各任务的接口。
3. 规划新功能 / 改 UI 前看 `docs/spec/ecosystem-survey.md`（其他 agy 前端和插件的调研，可借鉴的做法）。
4. 需要背景时再看 `docs/spec/design-spec-v3.md`（设计书）和 `docs/spec/phase1-report.md`（实测结论，和设计书冲突时以它为准）。

## 进度记录约定

- 每完成一个计划任务，或者会话结束前，更新 `docs/PROGRESS.md` 的 "Done so far"、"Current state"、"Next steps" 三节，以及顶部的"最后更新"一行。
- 只写真实状态：哪些命令跑过、结果如何、哪些还没验证。

## 硬约束

- agy 只用 `%USERPROFILE%\.gemini\bin\agy.exe`（≥ 1.5.9），不能走 PATH，PATH 上的是 1.4.2。
- 不读 `~/.gemini/oauth_creds.json`、`~/.gemini/google_accounts.json`。
- 不写 `~/.gemini/config/mcp_config.json`、`~/.gemini/antigravity/mcp_config.json`。
- 任何会消耗 agy 额度的步骤（真机测试、发 prompt），先征得用户同意。
- Rewind 一期不做（用户 2026-11-26 决定）。
- 涉及 UI 前端的设计，必须先出可视化设计稿（预览页截图或 HTML 稿）和用户对齐，通过后再写实现（用户 2026-12-01 要求）。
