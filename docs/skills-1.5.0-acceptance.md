# Windows 技能适配与验收

2026-12-06，本机 agy 1.5.25。使用隔离的桌面端用户目录，不修改原安装的技能、符号链接、授权或全局 MCP 配置。

## 能力范围

在本机逐一读取 18 份内置 SKILL.md，含 2 份同名 swarm。下表区分读取说明、接入功能和实际验收。技能说明可读并不保证外部服务、模型和用户账号支持所有步骤。

| 技能 | 桌面端入口及验收范围 |
| --- | --- |
| agy-customizations、antigravity-guide | 真实 ACP 会话公布了两个原生命令。可从设置页插入，也可从输入框选择。 |
| agent-reach | 共享目录只读，Gemini 符号链接合并展示，保留关联路径搜索。实际运行 /agent-reach，模型读取说明并返回正确的诊断命令。本机 1.6.0 的 doctor 报告 5 个默认渠道未验证、10 个渠道未添加。没有安装渠道或登录第三方账号。 |
| generative_ui | 用户点击后，在不带 Node、预加载接口和同源权限的沙箱中运行本地 HTML。支持独立的 agent-embed 标签和文件预览。交互按钮测试显示 42，测试服务记录到 0 次外部导航或 fetch 请求。网络样式和脚本需要改为内联。 |
| document_deliverables | 通过技能说明和既有文件工具创建文档，保留 Office、PDF 预览。Office 转换依赖本机 LibreOffice。这轮没有重新制作并比对所有格式的文档。 |
| automation | 通过 work_schedule 接入现有定时任务。测试一次性时间和 cron 的互斥校验、拒绝、取消、确认后持久化、默认权限。不继承额外 MCP、补跑或自动编辑权限。未在真实项目启用作业。 |
| conversations | 支持模型按需读说明、同项目列举、联系、重命名、归档等现有操作。清单禁止斜杠调用。官方 ConversationService 的标签、收藏和永久删除不由本机 ACP 会话清单直接提供，未执行真实删除。 |
| swarm 两份、swarm_monitor、swarm_narrator、swarm_pane | 原生命令 /swarm，设置页可按目录选择具体说明。内部角色不提供手动命令。并行面板按当前会话读取 members.json、plan.json、view.json、board.jsonl，测试截断、敏感字段脱敏和目录跳转。未启动消耗大量额度的真实集群，未读取其他会话截图或重建官方远端看板。 |
| run-workflow | ACP 公布原生命令。未替用户实际发起大规模多智能体工作流。 |
| ui-plugin-navigation | 已知的 Swarm 辅助面板链接会打开或收起并行协作页。未接管任意外部 sidecar 服务。 |
| mcp-app-development | 使用官方 ext-apps SDK。真实模型通过隔离 stdio 服务调用 get_ticket，应用完成初始化、接收参数、渲染 TICKET-6043。同服务工具需再次确认，拒绝隐藏工具、跨会话引用和撤权后调用。未实现全部外部网络权限、独立侧栏入口或宿主消息协议。 |
| permissioned-github、plugin、migrate-agent-settings、migrate-workflows | 能指定并加载说明与配套文本，保留现有 GitHub 和插件工具的权限流程。未向真实远端写入，也没有迁移或覆盖用户配置。 |

## 打包版实测

使用独立配置启动 1.5.0 的 Windows x64 打包程序，连接本机 agy。真实对话返回本地 HTML 和 Swarm 快捷入口。点击组件后按钮显示 42，协作入口正确打开面板。首轮发现流式输出时组件会收起，已稳定 Markdown 链接组件并增加连续渲染回归测试，重新打包后实测通过。

技能页共 19 项，包含 1 个共享技能、14 个官方内置技能和 4 个默认折叠的系统内部技能。已验证搜索内部技能时自动展开、共享项只显示两项操作、按文件插入草稿且不会自动发送。输入框能选择 /generative_ui，不会列出 /swarm_monitor。

安装包为未签名的 `antigravity-desktop-1.5.0-setup.exe`，127,907,919 字节。已核对 latest.yml 中的文件名、版本、大小和 SHA-512，确认 blockmap 存在且非空。未运行安装器，本机继续运行 1.4.1。

| Windows 安装包 | SHA-256 |
| --- | --- |
| 1.5.0 | `EBB9ACFDF5D19B7B97430C4C8333B60A4004B2D9F6FC3C1D42C7C60A63EF04BE` |
| 1.4.1 回退包 | `79BC49FD77AE663F8CEB02D43D9B3F8A8D1B45E80B2B32D33E0BBEB186784A28` |

最终验证输出如下。Windows 打包命令包括主进程和渲染进程类型检查，另已对本次改动运行 ESLint 与 Prettier。

```text
Test Files  146 passed (146)
     Tests  1627 passed (1627)
widget click + swarm shortcut passed
slash + hidden checks OK
Draft inserted without submission. UI PASS
SHA512 size blockmap OK 127907919
```

## 复查

- 运行 `npm run typecheck` 和 `npm test -- --maxWorkers=4 --no-color`。建议额外检查 test/main/mcp-apps.test.ts、test/main/mcp-runtime.test.ts、test/main/widget-preview.test.ts、test/main/swarm-overview.test.ts 与 test/renderer/skill-runtime.test.tsx。
- 打开会话，再到设置的技能页。检查 1 个共享技能、14 个官方内置技能和 4 个默认折叠的内部技能。搜索 swarm_monitor 可直接展开系统组。共享技能只显示正文与资源、插入当前草稿两个操作。仅在本机这组技能与 agy 版本不变时核对上述数量。
- 在输入框键入 /generative_ui，选择后应保留待编辑草稿。输入 /swarm_monitor 不应给出命令建议。向模型明确请求交互小组件后，点击预览并操作其中的控件。
