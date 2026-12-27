# Antigravity Desktop

[简体中文](README.md) | **English**

A Windows desktop client for the official `agy` command-line tool (Google Antigravity CLI). Chat, approve actions, review code changes and use a terminal in one window.

> This is an unofficial project and is not affiliated with Google. You need to install the official `agy` yourself and sign in with your own account.

![The workspace: sessions on the left, chat and approvals in the middle, code changes on the right](docs/images/workspace.en.webp)

## Features

**Chat**

- Streaming replies: frame-batched updates and block-split Markdown keep streaming smooth at 60 fps. Live steps and running items appear directly during a turn, then collapse into a single summary row with scroll-anchor compensation and restrained motion—click to inspect step details. Fenced code blocks show a language badge and one-click Copy button on hover or focus.
- Type `@` anywhere in a prompt for cached fuzzy file mentions across the full workspace scope (synced bidirectionally with attachment chips), and `/` for commands and skills. Drag or paste images, audio files and regular files; media-only messages send without placeholder text, and supported audio files inline when `agy` advertises audio support (falling back to resource links when oversized).
- Steer active turns: `Enter` queues follow-ups while `Ctrl+Enter` interrupts and sends immediately. Queued messages can be edited, reordered or sent at once. Post-turn wakeups pushed by background tasks or subagents appear below a subtle divider and accept direct approvals.
- `agy` can ask you questions on a card, with single choice, multiple choice or your own answer.
- Select some text to reply to it. In long conversations, jump between turns and add bookmarks.
- Switch the model, thinking level, [permission mode](#permission-modes) and extra options—or press `Tab` in an empty composer to cycle safe modes (never entering Full access). A compact context-usage ring sits in the title bar, and fresh wide-screen installs start with the right rail collapsed (existing saved preferences are kept). New models or options from `agy` can be refreshed without waiting for a client release, and `agy` upgrades offer one-click reload and reliable changelog viewing (showing a gentle notice if a patch release has no standalone heading yet).
- If an `agy` session worker exits unexpectedly and returns `Session not found`, the app reloads the session automatically and resends a prompt that had not started executing once.

**Approvals**

- When `agy` asks for permission, you see what it wants to do, then allow or reject it. What it asks about depends on the permission mode.

**Sessions**

- Toggle between **By project** grouping and a flat **Recent** list, filter across titles, paths, branches and labels, spot unsent drafts, and follow 4 session states (running, needs attention with Windows taskbar cues, unread finished, and exited). Loaded sessions show an indicator and a close action to free memory without deleting history.
- Cold-opening an unloaded historical session paints immediately from a read-only local transcript snapshot while attaching via `session/resume` in the background (falling back cleanly to `session/load` with a loading skeleton). Scroll positions, disclosures, and text/attachment drafts persist across switches.
- Manage multi-directory workspace scope (additional directories) from Welcome and active-session menus; once populated, the Session card displays them, and `@` mentions index every attached directory.
- A new session can have its own Git worktree and branch, so it does not touch the code you are working on.
- Whole-session and latest-completed-turn forks use native `agy` `session/fork` (with optional Git worktree creation) to keep full context. Earlier mid-session turns and user-message **Edit and fork resend** use a clearly labeled summary-based fallback without modifying workspace files.

**Code changes**

- View all changes, uncommitted changes or a single commit. Choose the branch to compare with, and a unified or split view with a crisp divider and multi-language syntax highlighting preserving word-diff marks.
- Step through files and hunks with `j`/`k`, track progress with per-session **Viewed** checkboxes, and jump straight from turn change summaries into the Diff pane. Scroll positions, expand states and comment drafts stay intact across tab and session switches.
- Comment on lines in the diff and send the comments to `agy` with your next message.
- Ask `agy` to commit or create a pull request, and see pull request and CI status.

**Tools on the right**

- **Terminal**: PowerShell, CMD and Git Bash. It keeps running when you hide it.
- **Web preview**: start your project's dev server, read the console, pick elements, or mark up a screenshot for `agy`.
- **Files and documents**: preview code, Markdown, images, PDF and Office documents, and edit text files.
- **Activity, plan and background tasks**: a unified Activity card appears in the right rail while tasks or subagents are running; click it to follow live logs, native subagents and parallel workers in the Activity tab. Static rail cards start collapsed and remember your choices.
- **Parallel work**: run several sub-sessions in the same project at once.
- **Scheduled tasks**: run cron or one-time tasks while the app is open; if a task's pinned model is retired, it stops with a clear error instead of silently switching models.
- **Code review**: check the current changes and list the problems found.

**Extensions**

- **Skills**: search, create, import, edit and disable them.
- **MCP servers**: use local programs or remote HTTP servers, sign in to remote servers with OAuth, get clear prompts for missing environment variables, and turn each one on or off per session.
- **agy plugins**: install, enable, disable and uninstall them; plugins awaiting hook review (`needs review`) surface sanitized, copyable CLI review commands.

**Usage and appearance**

- See remaining quota and reset times across all quota groups (instant cached startup, sub-second warm refresh, and live sync when running `/usage` in chat), plus model share, daily usage and an activity heatmap.
- Four themes: Starry night, Dawn, Minimal dark and Minimal light. They can follow the system's light or dark mode.
- Chinese and English interface, system notifications, a system tray icon, and a small pet that shows what is going on.

![The four themes](docs/images/themes.en.webp)

## Requirements

- Windows x64 (macOS and Linux are untested)
- The official `agy` 1.5.9 or later. The app scans `%USERPROFILE%\.gemini\bin\agy.exe`, `%LOCALAPPDATA%\agy\bin\agy.exe`, and `agy.exe` on `PATH`, ignores versions below 1.5.9, and selects the highest semantic version (preferring `.gemini\bin` on ties). You can also pin a specific executable via the `AGY_PATH` environment variable (still requires >= 1.5.9, with no fallback).

Optional:

- Git: to review code changes and use worktrees
- [GitHub CLI](https://cli.github.com/): to see pull requests and CI status
- LibreOffice: to preview Word, Excel and PowerPoint files

## Install

1. Install `agy` by following the [official instructions](https://antigravity.google/docs/getting-started/?tab=cli).
2. In PowerShell, confirm your installed `agy` is version 1.5.9 or later (for example, check one of the default locations):

   ```powershell
   & "$env:USERPROFILE\.gemini\bin\agy.exe" --version
   # or
   & "$env:LOCALAPPDATA\agy\bin\agy.exe" --version
   # or
   agy --version
   ```

   To pin a specific binary, set the `AGY_PATH` environment variable to that `agy.exe` (it must still be version 1.5.9 or later).

3. Download `antigravity-desktop-x.y.z-setup.exe` from [Releases](https://github.com/zhpy2004/antigravity_prove/releases) and run it. The installer is not code-signed, so Windows may say "Windows protected your PC". Compare the SHA-256 with the one on the release page first. If they match, choose **More info → Run anyway**.
4. Follow the setup wizard: choose whether to install for yourself or for all users, then choose the location. The default is usually fine. The app gets its own `antigravity-desktop` folder. Uninstalling deletes that whole folder, so do not keep your own files in it.
5. Open the app, sign in when asked, choose a project folder and start chatting.

Sending messages uses your account's agy quota. The app does not update itself: download and install new versions from Releases. Your settings are kept.

## Permission modes

Switch modes below the message box. Each session has its own setting.

| Mode | When you are asked |
|---|---|
| Default | Before file edits and commands, following your `agy` permission settings |
| Accept edits | Edits inside the project folder usually proceed automatically. Sensitive paths may still require approval |
| Auto | `agy` decides which edits and commands can proceed automatically. Existing permissions can let even risky actions proceed without another prompt |
| Plan | `agy` plans carefully before it carries out a task |
| Full access | Permission requests from `agy` are allowed automatically, including deleting files and running any command. Use it only in folders you trust that are under Git |

Some of the app's own tools, such as updating the plan or asking you a question, never need approval.

**Allow for this session** remembers your approval by tool name. For commands, the app also matches the first word and ignores the remaining arguments. For example, approving `git fetch` may also allow `git push` in the same session. Choose **Allow once** to approve only the current request. The app does not reuse session approvals for external MCP tools or requests it identifies as touching sensitive paths such as `.env`.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+N` | New session |
| `Ctrl+K` | Omni command palette (sessions, models, modes, tools and settings) |
| `Ctrl+B` | Show or hide the sidebar |
| `Ctrl+Shift+D` | Open or close code changes |
| ``Ctrl+` `` | Open or hide the terminal |
| `Ctrl+,` | Settings |
| `Tab` | Cycle safe permission modes in an empty composer (excludes Full access) |
| `Enter` / `Ctrl+Enter` | While running: queue (`Enter`) or interrupt and send now (`Ctrl+Enter`) |
| `Esc` (double) | Cancel the running turn when no overlay is open |
| `Y` / `A` / `N` | Respond to an open permission card outside text inputs (once / session / deny) |
| `j` / `k` | Step through hunks/files in the Diff pane |

## Privacy

- The app starts the official `agy` on your computer and talks to it. `agy` handles sign-in, and the app does not read its credential files.
- `agy` sends what you write to Google's services, under their terms.
- Session labels, settings and usage records are stored on your computer.
- Connecting to or testing a local MCP server can start the configured program before any tool approval. When you call a remote MCP tool, the server receives the tool arguments. Enable only servers you trust. See [MCP setup](docs/plugins.md).

## Development

You need Node.js 22.13 or later in the 22.x line, or 24.x.

```powershell
npm ci
npm run dev
```

| Command | What it does |
|---|---|
| `npm run typecheck` | Check types |
| `npm run lint` | Lint the code |
| `npm test` | Run the tests |
| `npm run check` | Run typecheck, lint and tests |
| `npm run check:agy-contract` | Zero-quota contract check against local `agy` CLI/ACP |
| `npm run build:win` | Build the Windows installer into `dist/` |

Built with Electron, React and TypeScript. The app drives `agy` over standard input and output with ACP (Agent Client Protocol).

For more about extensions, see [docs/plugins.md](docs/plugins.md) (in Chinese).

## License

This project is released under the [MIT License](LICENSE).
