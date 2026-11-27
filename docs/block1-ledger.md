# SDD ledger — plan: docs/superpowers/plans/2026-11-27-block1-settings-account-usage-composer.md

Spec: docs/superpowers/specs/2026-11-26-block1-settings-account-usage-composer-design.md (approved 2026-11-27)
Executor: native (executing-plans), branch `block1` cut from `m1` @ 0bde69e

Setup: Ruling: work on a new local branch `block1` in the existing checkout instead of a separate worktree — the dev app (Terminal tab, CDP 9333) and the user's real-machine acceptance run from this checkout; m1 stays untouched — cost if wrong: none beyond a branch switch.

## Pre-flight (producer → consumer)
- T1 AgyCli.run/changelog → T3 HostServices.agyCli/agyChangelog: same names, AgyCliResult union — ok.
- T1 parseUsage/parseCredits/parseConfig/parseSkills → T7, T8, T9: ok.
- T1 groupForModel → T9; parseResetIn → T10: ok.
- T1 reason 'logged-out' → T6 loggedOut state: ok (T6 sets loggedOut when any cli result has it).
- T2 AgentInfo/Tier → T3 HostBroadcast 'agent' / AppSettings.lastTier, T6 account page: ok.
- T2 logout/authenticate → T6 HostServices.logout/authenticate: ok.
- T3 useHost(api) {settings, updateSettings, agent, cli, refreshCli} → T5–T12: ok.
- T4 usageLog(days) + summarizeUsage → T7: ok.
- T4 SessionState.config (current model) → T9 uses the renderer view's configOptions instead (no conflict).
- T11 needs a session title in the main process for 'turn_end' bodies: the manager forwards session_info_update; index tracks titles from those updates — Ruling at T11 if needed.
- T13 Attachment {kind:'file'} → T14 adds file attachments for @ references: ok.
Task 1: Ruling: test/fixtures/agy-cli/*.json had been reformatted by an earlier repo-wide prettier run (multi-line JSON, unlike agy's real single-line output) — restored the raw files from 1953294 and added the directory to .prettierignore; the parser also accepts multi-line JSON — cost if wrong: none.
Task 1: complete (commits 0bde69e..bd1dd86, tests: npx vitest run test/main/agy-cli.test.ts test/shared/agy-cli-data.test.ts →    Duration  296ms (import 64%, transform 22%, tests 9%, worker 6%))
Task 2: complete (commits bd1dd86..f3b1e98, tests: npx vitest run →    Duration  13.82s (tests 56%, environment 30%, import 7%, setup 5%, transform 1%, worker 1%))
Task 3: Ruling: AppSettings, DEFAULT_SETTINGS, normalizeSettings and mergeSettings live in a new src/shared/app-settings.ts (plan listed types.ts) — types.ts holds only types and DEFAULT_SETTINGS is a value — cost if wrong: an import path.
Task 3: Ruling: HostBroadcast is declared in src/shared/ipc-contract.ts next to IPC.host (plan's Interfaces listed it under shared types) — it is the channel's payload type — cost if wrong: none.
Task 3: Ruling: the welcome screen's last-used folder stays in localStorage ('welcome.lastFolder'); only 'ui.lang' and 'welcome.config' move into the settings file — the spec's settings list has no folder entry — cost if wrong: folder not shared across reinstalls.
Task 3: Ruling: unknown values in app-settings.json fall back to defaults per field (normalizeSettings), not for the whole file — a single bad field shouldn't reset every preference — cost if wrong: none.
Task 3: complete (commits f3b1e98..28b389d, tests: npx vitest run →    Duration  13.91s (tests 55%, environment 32%, import 6%, setup 5%, transform 2%, worker 1%))
Task 4: Ruling: UsageEntry is declared in src/shared/usage-summary.ts with summarizeUsage (plan listed it under the Task 4 interfaces without a file) — both sides import it from shared — cost if wrong: none.
Task 4: Ruling: logged `model` is the option's display name, `thought` and `mode` are option values — the usage page groups by the name people recognise, while values are stable for filtering — cost if wrong: a label change in the log.
Task 4: Ruling: a prompt that fails (not "agent exited") is logged with stopReason 'error'; a turn cut by agy exiting is not logged — it never ran to an outcome — cost if wrong: crashed turns missing from the stats.
Task 4: complete (commits 28b389d..0c6188e, tests: npx vitest run →    Duration  15.14s (tests 54%, environment 30%, import 7%, setup 5%, transform 3%, worker 1%))
Task 5: Ruling: picking a session, "New session" or a folder's "+" in the sidebar while settings are open returns to the chat — the sidebar stays visible on the settings page, so its actions must lead somewhere visible — cost if wrong: one extra click.
Task 5: Ruling: the title bar shows "Settings" and hides the transcript-view switch and rail toggle while settings are open — they act on a chat that isn't shown — cost if wrong: none.
Task 5: complete (commits 0c6188e..6635998, tests: npx vitest run →    Duration  13.89s (tests 54%, environment 31%, import 6%, setup 5%, transform 2%, worker 1%))
Task 6: Ruling: the account page reads agy's configured login method through a separate IPC method `authSelected` (reads only security.auth.selectedType from ~/.gemini/settings.json) instead of adding it to `agentInfo` — keeps the agent broadcast unchanged — cost if wrong: one extra call on opening the page.
Task 6: Ruling: when agy is logged out, every login method shows "Use this" (none is marked current) — the configured method isn't usable until signed in again — cost if wrong: none.
Task 6: Ruling: the "Log out" button only appears when agy's initialize declared auth.logout (AgentInfo.canLogout) — never offer an action agy didn't advertise — cost if wrong: none.
Task 6: complete (commits 6635998..1473eae, tests: npx vitest run →    Duration  14.25s (tests 52%, environment 32%, import 7%, setup 5%, transform 2%, worker 1%))
Task 7: Ruling: reset countdowns are computed from the result's fetchedAt, not render time — React's purity lint forbids Date.now() in render, and results refresh at least every 5 minutes while the page is open — cost if wrong: a countdown up to 5 minutes stale.
Task 7: Ruling: the turn-end /usage refresh lives in HostServices.onManagerEvent (index.ts forward() calls it) — testable without Electron — cost if wrong: none.
Task 7: complete (commits 1473eae..fa36b3f, tests: npx vitest run →    Duration  14.21s (tests 51%, environment 34%, import 7%, setup 5%, transform 2%, worker 1%))
Task 8: Ruling: added host IPC method `appInfo()` → { appVersion, agyPath } — the renderer cannot read app.getVersion() or the located agy path itself, and the plan's About page needs both — cost if wrong: none.
Task 8: complete (commits fa36b3f..c43fd0f, tests: npx vitest run →    Duration  14.24s (tests 49%, environment 35%, import 7%, setup 6%, transform 2%, worker 1%))
Task 9: Ruling: QuotaHint.tsx exports two components (QuotaBadge for the composer bar, QuotaBanner above the input) instead of one `QuotaHint` — they render in different places of the composer — cost if wrong: none.
Task 9: Ruling: a group's figure is its tightest bucket (lowest remaining, with that bucket's reset time), via new shared helper groupStatus — a 5-hour limit at 0% blocks the model even if the weekly one has room — cost if wrong: none.
Task 9: complete (commits c43fd0f..25991e7, tests: npx vitest run →    Duration  14.43s (tests 48%, environment 36%, import 7%, setup 6%, transform 2%, worker 1%))
Task 10: Ruling: the absolute reset time is computed in the transcript reducer when the turn_error arrives (stored as notice.resetAt), and the notice shows that local time instead of a live countdown — "Resets in …" is relative to the moment agy answered, and rendering must stay pure — cost if wrong: none.
Task 10: complete (commits 25991e7..f490e11, tests: npx vitest run →    Duration  14.87s (tests 47%, environment 37%, import 7%, setup 6%, transform 2%, worker 1%))
Task 11: Ruling: session titles for "turn finished" notifications are tracked in index.ts from session_info_update events (as the pre-flight foresaw) — the manager doesn't keep titles — cost if wrong: a notification body without a title until agy names the session.
Task 11: Ruling: notification language follows settings.lang, and app.getLocale() when it is 'system' — the main process has no navigator.language — cost if wrong: none.
Task 11: complete (commits f490e11..8a24954, tests: npx vitest run →    Duration  14.57s (tests 47%, environment 37%, import 7%, setup 6%, transform 2%, worker 1%))
Task 12: Ruling: menu state lives in a hook `useSlash` (src/renderer/src/slash.ts) shared by Composer and Welcome; Tab also picks, like Enter — two text boxes need identical keys; Tab-to-complete is the common convention — cost if wrong: Tab no longer moves focus while the menu is open.
Task 12: Ruling: the quota-heavy marker comes from agy's own "(Preview & Quota Heavy)" wording in the command description — agy marks it, the app doesn't guess — cost if wrong: an unmarked heavy command if agy changes the wording.
Task 12: complete (commits 8a24954..3c6d817, tests: npx vitest run →    Duration  14.76s (tests 46%, environment 38%, import 8%, setup 6%, transform 2%, worker 1%))
Task 13: Ruling: AcpClient.prompt takes `string | PromptBlock[]` (plan said blocks) and messages without attachments still go as a plain string — a dozen existing tests and the fake agy's script lookup use the string form — cost if wrong: none.
Task 13: Ruling: missing file *links* are reported too (existsSync), not only images that fail to read — agy would fail to read them later anyway, and saying so up front is clearer — cost if wrong: a file that appears later is dropped from that message.
Task 13: Ruling: `pickFiles` is served in index.ts dispatch next to `pickFolder` (not HostServices) — the native dialog needs the BrowserWindow — cost if wrong: none.
Task 13: Ruling: thumbnails live only in renderer memory (path → data URL); after a restart attachment chips show the file name only — as the plan allowed — cost if wrong: none.
Task 13: complete (commits 3c6d817..b0af473, tests: npx vitest run →              at least ~764ms faster with isolate: false — reuses workers across files instead of one per file)
Task 14: Ruling: an @-picked file is added as a `file` attachment through a new `add()` on useAttachments, and appears in the attachment tray like any other file (removable there) — one list of what goes with the message — cost if wrong: none.
Task 14: Ruling: file search runs `git` from PATH (only agy is restricted to its fixed path) and falls back to a bounded walk when git fails or the folder isn't a repo — cost if wrong: none.
Task 14: complete (commits b0af473..2a20d79, tests: npx vitest run →              at least ~814ms faster with isolate: false — reuses workers across files instead of one per file)
Task 15: Ruling: useHost asks for /usage once on load (agyCli('usage', false), served from the main cache) — found on the preview screenshots: a window loaded after the startup broadcast showed no quota figure in the composer — cost if wrong: one cached IPC call per window load.
Final: fixed agyCli accepts any command — HostServices.agyCli allowlist; test "agyCli refuses anything…" RED→GREEN
Final: fixed login prompt only watched on stdout — stderr watched too; test "a login prompt on stderr…" RED→GREEN
Final: fixed notification may be garbage-collected before click — holdUntilDone; test RED→GREEN
Final: NOT YET FIXED (usage limit) — @ search non-ASCII paths + git started from project folder (file-search.ts); corrupt app-settings.json moved aside at load; agy config page failed-query + Refresh; "Edit in composer" keeps attachments. Failing tests already written: test/main/review-fixes-block1.test.ts, test/renderer/review-fixes-block1.test.tsx (uncommitted).
Final: fixed @ search garbles non-ASCII paths + git started from the project folder — `-C <cwd>`, `-z`, `core.quotePath=false`, spawn cwd = os tmpdir; tests "@ search returns non-ASCII paths readably…", "git is never started from the project folder…" RED→GREEN, suite 352/352
Final: fixed corrupt app-settings.json overwritten by automatic saves — renamed to .corrupt-<ts> at load; test "a corrupt settings file is moved aside at load…" RED→GREEN (old test reworded to the new behavior), suite 352/352
Final: fixed agy config page stuck on "Asking agy…" after a failed query, no Refresh — per-section failure text + Refresh forcing all four; test "agy config page: failed queries say so…" RED→GREEN, suite 352/352
Final: fixed "Edit in composer" drops a queued message's attachments — onEdit passes attachments, composer re-adds them; test "\"Edit in composer\" on a queued message brings its attachments back too" RED→GREEN, suite 352/352
Final: Ruling: notification GC (reviewer: Minor) re-graded Important and fixed (holdUntilDone) — clicking a notification is how the spec's "click to switch to the session" works — cost if wrong: none.
Final: Ruling: renderer-supplied paths/folders for searchFiles / saveAttachment / toPromptBlocks are not validated — the renderer is the app's own sandboxed code; renderer compromise (Markdown rendering) predates this block — cost if wrong: a compromised renderer could read files via image blocks.
Final: Ruling: authSelected reads only security.auth.selectedType of ~/.gemini/settings.json — not on the forbidden list; spec allows it — cost if wrong: none.
Final: Ruling: the preview page and its fake API stay as dev tooling — existed before this block — cost if wrong: none.
Final: Ruling: how agy echoes image/resource_link blocks live was observed on the real machine (user message shown once, chips shown); replay after session/load not yet checked — deferred to the next acceptance — cost if wrong: attachment chips missing in replayed history.
Final: Ruling: whether `authenticate` resolves before or after the browser sign-in finishes is checked in the user-present logout/switch acceptance — needs a real logout — cost if wrong: the logged-out banner clears early.
Final: Ruling: AgyCli kills with child.kill() (no process-tree kill) — `agy -p` exits on its own within seconds and is killed only on timeout/login prompt; acp uses taskkill /T — cost if wrong: a leftover agy process after a timeout.
Final: minor (deferred): attachments are cleared before a send that then fails (text is restored, attachments are not).
Final: minor (deferred): quota figure uses Math.round (0.4% shows red "0%" while the banner stays hidden); groupStatus returns 100% for a group with no buckets.
Final: minor (deferred): AppSettingsStore uses a fixed .tmp name, no EPERM/EBUSY retry, no single-instance lock; GeneralSection doesn't surface save errors.
Final: minor (deferred): after authenticate the renderer keeps stale logged-out cli results; AccountSection reads authSelected only on mount; setAgentInfo clears loggedOut on every agy restart; no busy state while authenticate runs.
Final: minor (deferred): an image-only message whose image is gone sends an empty prompt to agy.
Final: minor (deferred): with imagesAllowed=false an image paste is swallowed; image + text paste drops the text.
Final: minor (deferred): QUOTA_ERROR matched against agent text can false-positive / miss split chunks.
Final: minor (deferred): thumbnail map and userData/attachments never cleaned; UsageLog.read reads every rotated file each call.
Final: minor (deferred): no loading indicator during a forced usage refresh; ConfirmDialog doesn't trap focus; settings tablist has no arrow keys; welcome screen not blocked while logged out.
Task 15: complete (commits 2a20d79..fa57923, tests: npx vitest run →              at least ~1.02s faster with isolate: false — reuses workers across files instead of one per file)
