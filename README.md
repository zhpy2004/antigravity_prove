# Antigravity Desktop

**简体中文** | [English](README.en.md)

给官方命令行工具 `agy`（Google Antigravity CLI）用的 Windows 桌面客户端。对话、审批、看代码改动、开终端，都在一个窗口里完成。

> 非官方项目，与 Google 没有关联。使用时需要你自己安装官方 `agy`，并用自己的账号登录。

![工作区：左边是会话，中间是对话和审批，右边是代码差异](docs/images/workspace.webp)

## 功能

- **对话**：流式回复，可以切换普通、思考、详细三种显示方式。回合进行中也能继续发消息，会自动排队。
- **审批**：agy 请求权限时，先显示要做什么，再由你允许或拒绝。哪些操作会问你，取决于权限模式，见[权限模式](#权限模式)。
- **代码改动**：查看差异、切换对比分支，支持用 Git worktree 隔离会话。
- **工作区工具**：终端、网页预览、文件和文档预览、计划、后台任务、并行协作、定时任务，以标签页放在右侧。
- **扩展**：在设置里管理技能、MCP 服务和 agy 插件。
- **用量**：查看额度、模型占比和每日用量。
- **四个主题**：星空、晨曦、简约-深色、简约-浅色，可以跟随系统深浅切换。
- 支持中文和英文界面，可以缩到系统托盘继续运行。

![四个主题](docs/images/themes.webp)

## 使用要求

- Windows x64（macOS 和 Linux 没有测试过）
- 官方 `agy` 1.5.9 或更高版本。应用会自动扫描 `%USERPROFILE%\.gemini\bin\agy.exe`、`%LOCALAPPDATA%\agy\bin\agy.exe` 和 `PATH` 中的 `agy.exe`，忽略低于 1.5.9 的版本，选择语义版本号最高的那一份（同版本优先 `.gemini\bin`）。也可设置环境变量 `AGY_PATH` 指定特定路径（仍需 ≥ 1.5.9，不会回退到其他路径）。

可选：

- Git：查看代码改动和使用 worktree
- [GitHub CLI](https://cli.github.com/)：查看 PR 和 CI 状态
- LibreOffice：预览 Word、Excel、PowerPoint 文件

## 安装

1. 按[官方说明](https://antigravity.google/docs/getting-started/?tab=cli)安装 `agy`。
2. 在 PowerShell 里确认你安装的 `agy` 版本为 1.5.9 或更高（例如检查默认安装位置之一）：

   ```powershell
   & "$env:USERPROFILE\.gemini\bin\agy.exe" --version
   # 或
   & "$env:LOCALAPPDATA\agy\bin\agy.exe" --version
   # 或
   agy --version
   ```

   如需固定使用某一份二进制，可设置环境变量 `AGY_PATH` 指向该 `agy.exe`（仍需满足 1.5.9 或更高版本）。

3. 从 [Releases](https://github.com/zhpy2004/antigravity_prove/releases) 下载 `antigravity-desktop-x.y.z-setup.exe` 并运行。安装包没有代码签名，Windows 可能提示"已保护你的电脑"。先核对发布页上的 SHA-256，一致再点"更多信息 → 仍要运行"。
4. 打开应用，按提示登录，选一个项目文件夹，开始对话。

发消息会消耗你账号的 agy 额度。应用没有自动更新，新版本需要重新下载安装，设置会保留。

## 权限模式

在输入框下方切换，每个会话单独设置。

| 模式 | 什么时候会问你 |
|---|---|
| 默认 | 改文件、跑命令前，按 `agy` 的权限设置询问 |
| 自动接受编辑 | 通常允许修改项目文件夹里的文件，敏感路径仍可能需要审批 |
| 自动 | `agy` 自动判断哪些编辑和命令可以放行。高风险操作也可能因已有授权而不再询问 |
| 计划 | 先仔细做计划，再执行任务 |
| 完全权限 | 自动允许 `agy` 的权限请求，包括删文件和运行任意命令。只建议在你信任、并且用 Git 管理的文件夹里使用 |

应用自带的部分工具（例如更新计划、向你提问）在任何模式下都不需要审批。

选择“本会话内允许”后，桌面端会按工具名记住授权。执行命令时还会匹配命令的第一个词，后面的参数不参与匹配。例如，允许 `git fetch` 后，同一会话里的 `git push` 也可能自动放行。只想批准当前操作时，请选“允许一次”。外部 MCP 工具和识别为涉及敏感路径（如 `.env`）的请求不复用会话授权。

## 常用快捷键

| 快捷键 | 作用 |
|---|---|
| `Ctrl+N` | 新建会话 |
| `Ctrl+K` | 命令面板 |
| `Ctrl+B` | 显示或隐藏侧栏 |
| `Ctrl+O` | 切换对话显示方式 |
| `Ctrl+,` | 设置 |
| `Esc` | 停止当前回合 |

## 隐私

- 应用在本机启动官方 `agy` 并与它通信，登录由 `agy` 完成。应用不读取它的登录凭据文件。
- 你发送的内容由 `agy` 交给 Google 的服务处理，适用它们的条款。
- 会话标签、设置和用量记录保存在本机。
- 连接或检测本地 MCP 服务时，应用可能在工具审批前启动配置的程序。调用远程 MCP 工具时，服务方会收到工具参数。请只启用你信任的服务，详见 [MCP 配置说明](docs/plugins.md)。

## 开发

需要 Node.js 22.13 以上的 22.x 版本，或 24.x。

```powershell
npm ci
npm run dev
```

| 命令 | 作用 |
|---|---|
| `npm run typecheck` | 类型检查 |
| `npm run lint` | 代码检查 |
| `npm test` | 运行测试 |
| `npm run build:win` | 打包 Windows 安装包，输出到 `dist/` |

技术栈：Electron、React、TypeScript。应用通过标准输入输出，用 ACP（Agent Client Protocol）驱动 `agy`。

扩展的详细说明见 [docs/plugins.md](docs/plugins.md)。

## 许可证

本项目使用 [MIT 许可证](LICENSE)。
