# Populate the Runtime Catalog via a Lightweight ACP Probe

Antigravity Desktop populates its **Runtime Catalog** before any user session exists by running a lightweight, zero-quota ACP probe (`session/new` with no MCP servers, immediately followed by `session/close`), supplemented by writeback from the latest active session. We chose this over CLI text scraping because ACP is the only structured, authoritative source for grouped models, per-dimension `configOptions` (including future unknown options), and account tier.

## Considered Options

- **`agy -p "/model" --output-format json`**: Only returns the single currently active default model, not the full selectable catalog.
- **`agy models` CLI subcommand (added in `agy` 1.6.x)**: Outputs flat `modelId\tDisplay Name (Effort)` lines without permission modes, grouped option IDs, or future `configOptions` dimensions; parsing display names like `Orchestrator (Neon)` vs `Gemini Neon (High)` with regex would reintroduce brittle text coupling.
- **Keep stale `localStorage` cache until the user opens a session**: Leaves newly launched models invisible on the welcome and settings screens until a session is loaded or created.

## Consequences

- Unknown `configOptions` dimensions, modes, models, and effort levels pass through data-driven with zero code updates.
- An empty `session/new` probe may leave a tiny empty conversation entry in `agy`'s CLI data directory, though it consumes zero quota and is excluded from the desktop sidebar (`own-sessions.json`). To keep probe frequency minimal, automatic probing runs only on startup, after an **agy Core** reload, or on returning to the foreground after a 12-hour cooldown without opening a session (plus an explicit manual refresh).
