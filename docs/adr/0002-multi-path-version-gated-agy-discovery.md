# Discover agy Core Across Candidate Paths Using Semver Gating

Antigravity Desktop continues to consume the official **agy Core** without managing its updates, but replaces the single hard-coded `%USERPROFILE%\.gemini\bin\agy.exe` lookup with version-gated multi-path discovery: explicit `AGY_PATH` override first, otherwise scanning `%USERPROFILE%\.gemini\bin\agy.exe`, `%LOCALAPPDATA%\agy\bin\agy.exe`, and `PATH`, rejecting any binary below `MIN_AGY_VERSION`, and selecting the highest semantic version (breaking ties in favor of `%USERPROFILE%\.gemini\bin\agy.exe`).

## Considered Options

- **Keep hard-coding `%USERPROFILE%\.gemini\bin\agy.exe` and banning `PATH`**: Protects against stale `1.4.2` installs on `PATH`, but breaks the app if Google relocates the official auto-updater target directory.
- **Let Antigravity Desktop manage or trigger `agy` upgrades**: Conflicts with the project boundary of driving—never modifying or owning—the official binary.

## Consequences

- Explicitly supersedes the original single-path / no-`PATH` constraint in `CLAUDE.md` once implemented; stale binaries lacking ACP (such as `1.4.2`) remain excluded by the `MIN_AGY_VERSION` gate.
- Runtime upgrade detection can watch all candidate locations with lightweight file `stat` checks and switch seamlessly if a newer **agy Core** appears in any official install path.
