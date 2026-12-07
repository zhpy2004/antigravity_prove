# Windows 1.3.0 扩展验收

2026-12-06 · Windows x64 · agy 1.5.25 · Electron 44.11.6

## 交付文件

| 项目 | 核验结果 |
| --- | --- |
| 正式安装包 | `dist/antigravity-desktop-1.3.0-setup.exe`，123,430,729 字节 |
| SHA-256 | `143A5CE018A3448B49905997DD8707FF234423BF85A428EF2FF6F4BD68FE652B` |
| 发行信息 | `latest.yml` 的 SHA-512 与安装包一致，已生成 blockmap。未配置 Authenticode 签名，状态为 `NotSigned` |
| 本机升级 | 正式 NSIS 安装器退出码 0。Windows 卸载注册项为 1.3.0，可执行文件为 1.3.0.0 |
| 旧版保留 | `dist/antigravity-desktop-1.2.0-setup.exe`，升级前与旧安装器缓存核对一致 |

## 安装与运行

1. 使用项目私有插件清单执行 `npm run build:win`。检查 ASAR 根目录只包含构建输出、运行时依赖、资源和应用清单。两个 MCP 入口脚本均在 ASAR 外可读。
2. 从正式 NSIS 安装包提取应用内容。7-Zip 直接识别内嵌归档时提示归档前后还有安装器数据，实际提取完成。对比构建目录、提取内容和升级后的安装目录，全部 77 个文件逐一核对 SHA-256，无差异。
3. 在 Windows 沙箱不可用的情况下，用独立应用 ID、卸载注册项、目录、缓存和快捷方式设置，分别包装原版 1.2.0 和新版 1.3.0 应用文件。隔离安装后核对 76 个旧文件，升级后核对 77 个新文件。运行新版后卸载，确认临时注册项和安装目录均已移除。
4. 经授权运行正式包升级现有安装。直接启动安装目录中的程序，使用临时用户数据目录和独立项目。验证设置三个标签、原生取消与允许启动、诊断确认、系统加密存储、技能发现和 stdio 进程。测试程序只操作与样例名称和地址相符的本机弹窗。
5. 实际模型回合读到预定技能标记并返回工具结果。测试处理器只允许指定样例工具。关闭挂载恢复历史后，在窗口隐藏、失焦时通过托盘右键事件触发菜单中的停止回调，核对 ACP 终态。此步骤覆盖菜单生成与回调，未模拟在 Windows 通知区域内移动鼠标。

```text
packaged turn, approvals, skill, tool [ 'turn_end', 1, true, true ]
cancel result [ 'turn_end', 'cancelled' ]
one call, all isolated servers exited OK
closed cleanly
```

## 兼容性发现

- **停止**。重载后约 15 毫秒发出的取消通知可能先于 agy 回合就绪。复现时再次发送后立即得到取消结果。应用在 350、1,500、4,000 毫秒检查同一会话的同一回合是否仍在等待停止，必要时重发。重载、退出和后续回合均不会延用旧通知。
- **技能与插件**。按 [Google 的市场安装方式](https://antigravity.google/docs/marketplace?tab=cli) 在独立目录安装 Firebase 插件。实测其 13 个技能目录名与声明名不同。修正后 13 个技能全部可读，个人和项目技能仍严格检查。验证插件停用、启用、卸载及本地 Claude 插件导入，清理后隔离清单为空。
- **远程 MCP**。安装后的隔离实例连接 [Microsoft Learn](https://learn.microsoft.com/en-us/training/support/mcp)，在无密钥情况下发现三个工具。诊断仅列举能力，未执行远端工具。带查询参数的资源地址采用临时标识，主进程重新核对原始 URI 后读取，测试覆盖伪造标识和脱敏。
- **授权**。用 [Cloudflare 公开服务](https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/) 验证 401 挑战、元数据发现、授权地址、state、回环回调与 PKCE S256，随后主动模拟拒绝。未登录用户账号或取得第三方令牌。正式 SDK 配合测试授权端覆盖预注册客户端、动态注册、回调、换取令牌、静默重用、两次刷新轮换和清除本地授权。服务方账号撤销需在相应账号下另验。

## 验证命令与结果

```text
npm test -- --maxWorkers=4 --no-color
Test Files  138 passed (138)
Tests       1582 passed (1582)

npm run build:win                         exit 0
tsc -p private-plugins/tsconfig.json --noEmit    exit 0
eslint --ignore-pattern '.superpowers/**' --cache .    exit 0
prettier --check (本轮改动的源文件和测试)    All matched files use Prettier code style!
git diff --check                         exit 0
```

测试日志包含 Vite 对未来配置加载器的预告及 Git 换行符提示。当前构建与测试均已完成。
