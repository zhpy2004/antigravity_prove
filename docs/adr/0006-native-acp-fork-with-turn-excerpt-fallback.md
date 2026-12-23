# Use Native ACP `session/fork` at Session Tip While Keeping Text-Excerpt Fallback for Mid-Session Turns

Zero-quota probing of **agy Core** 1.6.3 confirms that `sessionCapabilities.fork` (`session/fork`) natively creates a new session inheriting full server-side conversation history, tool outputs, and prompt cache—accepting `sessionId`, `cwd`, `mcpServers`, and `additionalDirectories`—but only forks from the session's current tip (no historical turn-index parameter) and exposes no file-rewind RPC. Antigravity Desktop therefore routes whole-session and latest-completed-turn forks through native ACP `session/fork`, while deliberately retaining the desktop-owned text-excerpt `SessionForks` path for earlier mid-session turn forks and user-message "edit and fork resend" actions, without mutating Git working-tree files.

## Considered Options

- **Replace `SessionForks` completely with native ACP `session/fork` and drop mid-session turn forking**: Eliminates dual paths, but regresses an existing user workflow (branching or editing-and-resending from an earlier turn in a long conversation).
- **Keep text-excerpt `SessionForks` for every fork and ignore native `session/fork`**: Preserves uniform behavior, but forfeits full server-side context, tool-call outputs, and prompt cache on the most common case (forking from the current tip) and truncates long sessions at `MAX_CONTEXT`.
- **Implement desktop-managed Git working-tree snapshots for destructive file-level "Revert to here"**: Matches OpenCode's file-and-chat undo, but breaches this repository's read-only Git boundary (`run-git.ts`) and risks silently overwriting uncommitted manual edits outside the agent's control.

## Consequences

- Both fork paths coexist intentionally: tip/whole-session forks use native ACP `session/fork` (with optional Git worktree creation), while mid-session turn forks and "edit and fork resend" use the text-excerpt fallback and explicitly label themselves as summary-based forks that leave workspace files untouched.
- Future maintainers must not delete the `SessionForks` excerpt fallback as dead code unless **agy Core** adds native historical-turn fork support to ACP `session/fork`.
- The desktop's read-only Git review boundary remains intact across both session forking and `DiffPane`.
