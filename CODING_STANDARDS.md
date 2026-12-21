# Coding Standards

Judgement-based rules for code review. Mechanical rules (formatting, import order, inline `import()` types, unguarded `[\s\S]*?` regexes in `src/main/`, unused i18n keys) are enforced by `npm run check`.

## 1. IPC input validation and session authorization

Validate every `sessionId` and `itemId` arriving in `src/main/index.ts` before accessing stores, files, or services: check format (e.g. UUID) and confirm the session belongs to known, authorized, non-archived state. Reject empty strings explicitly so they never fall through to bulk operations.

## 2. Sanitization and secret masking order

For every external, log, command, URL, or identifier string that can reach the renderer (including dev server URLs and tool call IDs), apply `stripVTControlCharacters()` first, then `maskText()`, and only slice/truncate afterwards so secrets spanning a truncation boundary cannot leak.

## 3. Main-process lifecycle and teardown symmetry

Any main-process service holding watchers, timers, or per-session caches must clear all of them symmetrically across `forgetSession()` (not only persisted data), `doRestart()` / `resetAgent()`, and `dispose()`. Keep panel-watched subscriptions alive across `turn_end` when a UI surface is still actively observing that session.

## 4. Read amplification and in-flight coalescing

Coalesce concurrent `refresh()` scans per session with an in-flight guard and dirty flag. When sibling readers inspect the same session directory or parent transcript, read and parse one bounded snapshot and pass it to both readers instead of scanning twice.

## 5. Persistent JSON store safety

Prefer handling `ENOENT` directly from reads over calling `existsSync()` beforehand when a locked or unreadable file must never be overwritten. Bound file size before synchronous reads, mark the store unreadable if backing up a corrupt file fails, write temp files with PID + random UUID suffixes, and attach `assertJsonStoreContract` from `test/main/json-store-contract.ts` in the store's test file.

## 6. Cross-session renderer state and dual-path parity

Key renderer detail/cache state by `{ sessionId, itemId }` (never `itemId` alone) and guard async responses against session switches so stale data never flashes. When changing Turn Trail or step rendering, update both the live streaming path and the completed folded path together.

## 7. Reuse before duplicating and keep changes minimal

Reuse shared safe-FS, masking, and atomic JSON persistence helpers rather than copying logic into new modules. Omit speculative fields, parameters, and exported helpers that have no production callers.
