# SDD ledger — plan: docs/superpowers/plans/2026-11-28-block2-git.md

Spec: docs/superpowers/specs/2026-11-28-block2-git-design.md (approved 2026-11-28). Branch: block2 (cut from main 463883d). Execution: subagent-driven (user choice 2026-11-28).

Ruling: work on branch `block2` in the main checkout, no separate git worktree — same as M1/block 1 (user's established process; plan Task 1 Step 1 says so) — costs nothing if wrong except isolation from the user's own edits.
Ruling: Task 1 Step 1 (cut branch, commit docs) done by controller: commit 31c0013 — trivial bookkeeping.

## Pre-flight scan

| Pair / task | Produces → consumes | Finding |
|---|---|---|
| T1 → T2,T3,T6,T8,T11,T15,T18 | git-types.ts types | consistent names (DiffFile, ReviewComment, WorktreeRecord…) |
| T2 → T3,T4,T15,T16 | runGit/runGitWrite/validateBranch/resolveBase | T16 needs `-c core.hooksPath=<dir>` on checkout; runGitWrite signature has no config arg → Ruling R1 |
| T3 → T4 | changesSummary/computeDiff | ok |
| T4 → T5,T6,T11,T13,T16 | GitService ctor deps grow (worktrees in T4, openExternal in T13) | ok, additive |
| T5 ↔ T6 | useGitChanges shared summary; App calls it | ok |
| T5 ↔ T13 | ChangesCard PR line added in T13 | ok |
| T6 ↔ T13 | AppSettings.diff (T6) and .git (T13) | ok, additive; T16/T17 read settings.git |
| T7 ↔ T9 ↔ T18 | Composer: attach-path event, comments/submit event, disabled state | ok |
| T10 ↔ T12 ↔ T18 | Chat.tsx edits | ok |
| T11 → T12,T13 | findPrUrls etc. in agent-actions.ts; prompts added T12 | ok |
| T14 → T17,T18 | SessionSummary fields, archiveSession, Sidebar | T14 archiveSession has no worktree check until T18; worktreeOf stub until T16 — stated in plan |
| T15 → T16,T18 | WorktreeStore, removeWorktree, deleteBranchIfSafe | T15 "busy" test with an open handle may not block deletion on Windows (libuv opens with FILE_SHARE_DELETE) → Ruling R2 |
| T16 → T17,T18 | repoInfo/createWorktree IPC, WorktreeService | ok |
| T1 self | tests vs code | ok |
| T2 self | ok (git version test added) |
| T3 self | ok |
| T4 self | ok |
| T5 self | ok |
| T6 self | App-level render test exists precedent (account.test.tsx renders <App api>) | ok |
| T7–T13 self | ok |
| T14 self | ok |
| T15 self | see R2 |
| T16 self | see R1 |
| T17, T18, T19 self | ok |

Ruling R1: `runGitWrite` gains optional `o.config?: Record<string, string>` emitted as extra `-c k=v` before the subcommand — needed by spec G7 step 4 (empty hooksPath) — cost if wrong: one signature tweak.
Ruling R2: in T15, if a real open handle does not make removal fail on Windows, the "busy" test may inject the failure (e.g. a `rm` dependency that throws EBUSY/EPERM) — the behavior under test is "busy → record kept, retry later" — cost if wrong: weaker realism of one test.

## Tasks
Task 1: dispatched (BASE 31c0013, implementer sonnet, agent a071c330a92b03364)
Task 1: implementer DONE e104fef; review dispatched (sonnet, a012939108cfad4b2)
Task 1: complete (commits 31c0013..e104fef, review clean; 4 Minor noted for final review: CR split regex, submodule detection loose, extra test gaps, a/ b/ prefix strip)
Task 2: dispatched (BASE e104fef, implementer sonnet)
Task 2: implementer DONE_WITH_CONCERNS d6eea74 (planted git.exe: cwd=repo)
Ruling R3: runGit/runGitWrite/version probe launch git with cwd=os.tmpdir() and args ["-C", <cwd>, "-c", "core.quotepath=false", ...] like file-search.ts — on Windows a git.exe planted in the repo would otherwise run (security, anti-goal) — cost if wrong: brief test assertion order changes. Carry to T11: gh must also not be resolvable from the repo folder (resolve absolute path from PATH, or run from tmpdir with -R/--repo not allowed... decide at T11).
Task 2: resumed implementer for R3
Task 2: implementer DONE e6b5e17 after R3; review dispatched
Task 2: review Needs fixes (4 Important: allowlist bypasses remote -v add / symbolic-ref -qd / --output abbreviations; untrusted-repo code exec via fsmonitor/ext-diff/textconv; err.killed mapped to timeout for maxBuffer/abort; repoState hides real errors as not_repo)
Ruling R4: adopt hardening for finding 2 — add -c core.fsmonitor=false to the base prefix; runGit forces --no-ext-diff --no-textconv for diff/show/log — spec anti-goal: running git must not run repo-controlled code we don't need; cost if wrong: none functional (textconv'd diffs show raw).
Ruling R5: finding 4 — repoState returns not_repo only when stderr says not a git repository / must be run in a work tree / bare; other failures rethrow GitError(failed, stderr) so UI can show them — cost if wrong: an odd error surfaces instead of 'not a repo'.
Task 2: minor (deferred): spawnGit should path.resolve(cwd); gitVersionOk caches transient failures forever; timeout test lacks kill/14999ms asserts; runGitWrite does not validate operands (callers T15/T16 must reject flag-like operands); validateBranch per-component .lock/.; listBranches drops refs ending /HEAD; git resolved from tmpdir first (same as file-search).
Task 2: fix round 1/5 (4 addressed, 0 open; commits e6b5e17..d1b603a)
Task 2: minor (deferred): runGit forced --no-ext-diff/--no-textconv can be undone by a later caller --ext-diff/--textconv (internal callers only)
Task 2: complete (commits e104fef..d1b603a, review clean after 1 round)
Task 3: dispatched (BASE d1b603a, implementer sonnet)
Task 3: implementer DONE 65ca4ac; review dispatched
Task 3: review Approved with 3 Important (compare-override test doesn't prove base change; tracked binary/rename-with-edit untested; slow tests + global 60s timeout)
Task 3: minor (deferred): no total patch size cap (200x1MB); merge commit diffs vs first parent only (document); quotePath untested for quote/tab/newline names; concurrent reads can disagree, status fallback 'M' hides it; count parse failure -> 0; non-UTF-8 text decoded as utf8; _patch lint workaround; unknown scope falls into all
Task 3: fix round 1/5 (3 addressed, 0 open; commits 65ca4ac..a2b672c)
Task 3: minor (deferred): ~1.3 s/test from git spawning; parallel-suite 5 s flake risk lower but nonzero
Task 3: complete (commits d1b603a..a2b672c, review clean after 1 round)
Task 4: dispatched (BASE a2b672c, implementer sonnet)
Task 4: implementer DONE_WITH_CONCERNS 7b68b03 (observations: preview.tsx stubs, symlink not resolved in path check, 30s timeout on one test); review dispatched
Task 4: review Needs fixes (4 Important: __proto__ sessionId pollution; gitSetCompare unvalidated; checked path != shell path; openPath launches executables)
Ruling R6: openPath refuses executable/script types (.exe .com .bat .cmd .ps1 .psm1 .vbs .vbe .js .jse .wsf .wsh .msi .msp .scr .lnk .url .hta .cpl .reg .jar .appref-ms) and reveals them in Explorer instead — spec G4 'open with default program' is for viewing files; launching agent-written executables from a click is not intended — cost if wrong: user must double-click in Explorer.
Task 4: minor (deferred): allowlist seeded by renderer cwd (defense in depth only); assertKnown runs repoState serially before cheap cwd checks; persist mutates before write; setCompare(null) creates empty entry; no tests for UNC/\?\/percent paths, no_git; broadcast unused yet; symlinks/junctions not resolved in path check
Task 4: fix round 1/5 (4 addressed + extras, 1 new open — extension check bypass via trailing dot/space and :stream; commits 7b68b03..fce3e4d)
Ruling R6a: extend R6 list with .pif .msc .chm .application .gadget .inf .sct .ws .wsc .scf; deny-by-shape any basename with trailing dot/space or containing ':' (reveal instead) — cost if wrong: such odd names only revealed
Task 4: minor (deferred): Office macro types not in list; gitBranches/noteSession cwd not string-checked
Task 4: fix round 2/5 (1 addressed, 0 open; commits fce3e4d..e891c86); controller re-ran test/main/git-service.test.ts: 14/14 pass
Task 4: complete (commits a2b672c..e891c86, review clean after 2 rounds)
Task 5: dispatched (BASE e891c86, implementer sonnet)
Task 5: implementer DONE e3d45ca; review dispatched
Task 5: review Needs fixes (2 Important: single-slot summary store not per session; overlapping same-key requests can land out of order)
Task 5: minor (deferred): totals button / status letter a11y labels; SessionRail props optional with no-op defaults; turn-end/focus not debounced (double call at turn end); missing tests no_git, rail order, cwd change; unused view prop in ChangesCard
Task 5: fix round 1/5 (2 addressed, 0 open; commits e3d45ca..2792cfa); controller re-ran changes-card.test.tsx
Task 5: minor (deferred): store/seq maps never pruned; aria-label untested
Task 5: complete (commits e891c86..2792cfa, review clean after 1 round)
Task 6: dispatched (BASE 2792cfa, implementer sonnet)
Task 6: implementer DONE_WITH_CONCERNS d8890fe (observations: settings tests not seen RED; 4 extra optional props; one unreproduced lang-test failure); review dispatched
Task 6: review Needs fixes (3 Important: chat 480px floor not enforced at render; refresh error hidden once a result exists; resizing body class leaks on unmount mid-drag)
Task 6: minor (deferred): poll refetch rebuilds DiffFile objects defeating memo (keep previous result when patch equal); add/del distinguished only by color for SR; endDrag reads drag.w from closure; keyboard arrows write settings each press; scope change shows previous files until answer; mode-only expanded file renders blank; unused diffToggleTip key; key built with literal newline; invalid paneWidth patch resets to 560; scrollIntoView mock not restored; mock same result for every scope; Ctrl+Shift+D arms pane with no session
Task 6: fix round 1/5 (3 addressed + extras, 0 open; commits d8890fe..2b3eeb9)
Task 6: complete (commits 2792cfa..2b3eeb9, review clean after 1 round)
Ruling R7: stage-end smoke steps (T7 Step 5, T10 Step 5, T13 Step 6) are not done by subagents — they can't drive the Electron window and the sandbox redirects AppData; they are folded into Task 19's user-terminal smoke list — cost if wrong: UI bugs found later, at the T19 smoke.
Task 7: dispatched (BASE 2b3eeb9, implementer sonnet)
Task 7: implementer DONE_WITH_CONCERNS 4b598de (observations: menu label lacks path; attach appends at end; hide-ws test split in two); review dispatched
Task 7: review Needs fixes (3 Important: file menu stacking/clipping under sticky bars; clipboard/reveal/open failures swallowed silently; reveal/open/attach enabled on deleted files)
Task 7: minor (deferred): menu outside-click/keys duplicated across ViewMenu/DiffFileMenu/ComparePicker (useMenu hook); no unit tests for splitRows/wordParts edge runs; hide-ws round trip split in two tests; menu stays open on Tab, no Home/End; attach appends at end, no focus; empty split cells no SR hint; wordParts no length cap (wordDiff has 500-char guard)
Task 7: fix round 1/5 (3 addressed, 1 new open — flip-above menu overridden by .diff-menu top:calc(100%+6px); commits 4b598de..78b355d)
Task 7: minor (deferred): portal breaks Tab order (no Tab-to-close); clipboard mock not restored in test; notice timer doesn't restart on repeat; MENU_HEIGHT hard-coded; any scroll closes menu
Task 7: fix round 2/5 (1 addressed + extras, 0 open; commits 78b355d..f853898); controller re-ran diff-view-options+diff-pane: 38/38; styles.css has one !important, not on .diff-menu
Task 7: complete (commits 2b3eeb9..f853898, review clean after 2 rounds)
Stage 1 (Tasks 1-7) complete.
Task 8: dispatched (BASE f853898, implementer sonnet)
Task 8: implementer DONE_WITH_CONCERNS 611284a (mixed del+add selection keeps only new-side lines in code); review dispatched
USER (2026-11-28): stop after Stage 2 (Tasks 8-10) completes; report and wait before Stage 3.
Task 8: review Needs fixes (2 Important: cross-hunk comment always outdated on reanchor; mixed selection drops deleted lines from code)
Ruling R8: lineSelection keeps side/line numbers from on-side lines but code = all selected lines in display order (deletions included); reanchor matches the code as a consecutive run of the file's display-order lines (no consecutive-number requirement, across hunks), start/end from first/last on-side line of the match; nearest within ±20 of original startLine — spec: 'code of the commented lines' — cost if wrong: slightly different reanchor semantics.
Task 8: minor (deferred): parser strict on trailing spaces after tags (fail-safe); CRLF normalisation changes real \r\n in bodies; text after block without separator accepted; rest strips only \n; lineSelection uses object identity; reanchor doesn't refresh kind; 20-line boundary untested
Task 8: fix round 1/5 (2 addressed + extra, 0 open; commits 611284a..2aa81ed)
Task 8: minor (deferred): reanchor matches text only (ignores kind); rest strips leading whitespace-only lines
Task 8: complete (commits f853898..2aa81ed, review clean after 1 round)
Task 9: dispatched (BASE 2aa81ed, implementer sonnet)
Task 9: implementer DONE_WITH_CONCERNS d569c3a (observations: scope switch marks comments outdated, recover on return; agy:open-diff event added); review dispatched
Task 9: review Needs fixes (3 Important: orphaned comments (file not in diff) invisible yet sent; + button display:none unreachable by keyboard; no tests for outdated/recovery, ±20 move, in-flight race, cross-file drag)
Task 9: minor (deferred): reanchor in other scopes can coincidentally 'move' a comment onto a common line (e.g. '}'); skipped files' comments go outdated; editing during in-flight send then id-clear drops edit; focus not returned after save/cancel; Ctrl+Enter no feedback when blocked; empty Ctrl+Enter swallowed
Task 9: fix round 1/5 (3 addressed + extras, 0 open; commits d569c3a..7d83fde)
Task 9: minor (deferred): one focusable + per diff line (long tab order); plural handled by call-site ternaries
Task 9: complete (commits 2aa81ed..7d83fde, review clean after 1 round)
Task 10: dispatched (BASE 7d83fde, implementer sonnet)
Task 10: implementer DONE ff36191; review dispatched
Task 10: review Approved (0 Critical/Important)
Task 10: minor (deferred): single-line regex not exact; (old) marker untested; collapse-again untested; identical 'Show code' labels, no aria-controls; mid-stream raw→cards untested
Task 10: complete (commits 7d83fde..ff36191, review clean)
Stage 2 (Tasks 8-10) complete. Paused per user request; Stage 3 (Task 11) not started.
