# Architecture Seams

Quick map of high-traffic boundaries and reusable helpers. Read the files directly for exact signatures.

| Area | Entry / Seam | Notes |
| --- | --- | --- |
| IPC contract | `src/shared/ipc-contract.ts`, `src/preload/index.ts`, `src/main/index.ts` | Dispatched by camelCase method names (e.g. `activityList`, `activityClear`), not colon strings. |
| Persistent JSON stores | `src/main/queue.ts`, `test/main/json-store-contract.ts` | Reuse atomic write/backup patterns and verify new stores with `assertJsonStoreContract`. |
| Safe local FS reads | `src/main/swarm-overview.ts`, `src/main/sensitive-paths.ts` | Enforce symlink/junction checks, `nlink === 1`, and `realpath` containment. |
| Secret masking | `src/main/mcp-mask.ts` | Call after `stripVTControlCharacters()` and before slicing. |
| Chat & Turn Trail UI | `src/renderer/src/components/Chat.tsx`, `turn-activity.ts`, `TurnActivity.tsx`, `ToolRow.tsx` | Live and completed folded paths live separately; keep both aligned. |
| Workspace dock & tools | `src/renderer/src/components/WorkspaceTools.tsx`, `dev-dock.ts`, `DevPanels.tsx` | Single shared tab bar hosts terminals, previews, schedules, and auxiliary panes. |
| Visual screenshot tool | `scripts/dev-shot.mjs` | Run against `AGY_DEV_CDP_PORT=9333 npm run dev` to capture dark/light and narrow-width checks. |
| Windows worktree & install | `scripts/worktree.ps1`, `scripts/install-local.ps1` | Safe junction unlink + `MAX_PATH` removal + same-drive private plugin copy; WMI-detached silent install with log-line check. |
| Private-term check | `scripts/check-private-leak.mjs` | Reads comma-separated `AGY_PRIVATE_TERMS`; exits `0` only when tracked files have zero hits. |
