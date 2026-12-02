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
USER (2026-11-28): continue and finish everything remaining (Stages 3-4, Task 19, final review).
Ruling R9: gh is always launched with cwd=os.tmpdir() (planted gh.exe, same reason as R3); repo-scoped gh calls pass -R <owner>/<repo> derived from git remote via runGit; gh auth status needs no repo — cost if wrong: gh calls need the remote parsed first.
Task 11: dispatched (BASE 6017504, implementer sonnet)
Task 11: implementer DONE c8001d8; review dispatched
Task 11: review Approved-with-follow-ups (3 Important: session/load replay binds old PRs to current branch; 500-char tail loses tag in big chunk + never cleared; tool path binds every URL in output)
Ruling R10: GitService ignores manager events for a session while its session/load is in flight (index.ts marks begin/end around loadSession); replayed history never binds — existing PRs still found via gh lookup in gitPr — cost if wrong: a PR created in a turn that is only seen via replay isn't auto-bound (gh lookup covers it when gh works).
Task 11: minor (deferred): no owner/repo check of bound URL vs remote (forks legit; gh overwrites); isGhPrCreate misses pwsh -c / gh -R / gh.exe forms; parseGithubRemote ssh port and remote order; test gaps (20 cap, tail cap, cache, fork -R); cached rejection 60s; sync exec throw reported as not installed; textTail/cwds/caches not cleaned; gh resolved from tmpdir first
Task 11: fix round 1/5 (3 addressed, 0 open; commits c8001d8..db1b4de); re-review caveat on concurrent same-session loads: not real — SessionManager.loadSession dedupes in-flight loads (same promise), so both index.ts endLoad calls settle together
Task 11: minor (deferred): late replay notifications after load response would slip past (assumption); 200ms negative waits in tests; one unidentified full-suite flake (did not reproduce)
Task 11: complete (commits 6017504..db1b4de, review clean after 1 round)
Task 12: dispatched (BASE db1b4de, implementer sonnet)
Task 12: implementer DONE_WITH_CONCERNS 147eab1 (unidentified 1-test flake again); review dispatched
Flake hunt: controller ran full suite 3x at 147eab1: 588/588 each — not reproduced; keep watching.
Task 12: review Needs fixes (3 Important: on-base branch step after commit step; target block unfenced/no data-only + quote instruction; existing-PR check not before gh pr create)
Task 12: minor (deferred): no-remote 'same name' lacks a name; PrCard accessible name lacks separator, PR # not i18n; AgentText duplicates prCreatedTags validation, tag inside code fence becomes card; chip branch drops attachments; detached HEAD no instruction
Task 12: fix round 1/5 (2 addressed + test fixes, 1 open — on-base order test missing (code fixed); commits 147eab1..3efcffb)
Task 12: fix round 2/5 (1 addressed + extra test, 0 open; commits 3efcffb..0d3d629)
Task 12: complete (commits db1b4de..0d3d629, review clean after 2 rounds)
Task 13: dispatched (BASE 0d3d629, implementer sonnet)
Task 13: implementer DONE b613d6e (concerns: impl before tests; account.test fake onHost changed to fan out; focus refetch extra); review dispatched
Task 13: review Needs fixes (3 Important: double-click sends PR/commit prompt twice; keyboard trap on disabled Draft item; gitPr rejection leaves buttons dead silently). account.test onHost fan-out change judged legitimate (preload supports multiple subscribers).
Task 13: minor (deferred): stale note never cleared; usePr runs for every session + focus refetch -> gh lookups (gate on pane/rail); openCompare returns 'opened' if openExternal missing; @{u} may be origin/main not origin/<branch>; base==branch not rejected; dirty stale mid-turn; tests missing DRAFT label, baseOnOrigin false, 'main' fallback
Task 13: fix round 1/5 (3 addressed + extras, 0 open; commits b613d6e..0753768)
Task 13: minor (deferred): in-flight lock per PrButton instance not per session (check keying); prStatusFailed only when no prior state; send hang keeps lock
Task 13: complete (commits 0d3d629..0753768, review clean after 1 round)
Stage 3 (Tasks 11-13) complete.
Task 14: dispatched (BASE 0753768, implementer sonnet)
Task 14: implementer DONE_WITH_CONCERNS 33d104d (observations: force/dirty left to T18; isLoaded unused yet; '⋯' label generic); review dispatched
Task 14: review Needs fixes (2 Important: ArchivedSessions mutates map before save (mismatch on write failure); double re-list per action (explicit refresh + broadcast))
Task 14: minor (deferred): no viewport clamping for menu, Tab doesn't close, no aria-expanded; archived count follows search filter; fully-archived folder loses its header/+ button; untested archived ordering + annotate removed/failed statuses; focus side effect inside setMenu updater
Task 14: fix round 1/5 (2 addressed + extras, 0 open; commits 33d104d..371575b)
Task 14: carry to T17: Sidebar loaded flag can stay false when a sessions broadcast races the initial list (refresh never sets loaded) -> fix in T17 (touches Sidebar)
Task 14: complete (commits 0753768..371575b, review clean after 1 round)
Task 15: dispatched (BASE 371575b, implementer sonnet; reviewer opus — destructive-path task)
Task 15: implementer DONE_WITH_CONCERNS 08e54b9 (slug/store tests not seen RED; link-parent deny; no-remote repos keep all branches); review dispatched (opus)
Task 15: review (opus) Needs fixes (3 Important: nested/main-checkout guard disabled when worktree list fails + no explicit repoRoot-inside-path / path-inside-main-checkout / drive-root checks; TOCTOU dir->junction swap mid-walk not re-checked; tests don't isolate unpushed/checked-out/repo-root rules)
Ruling R11: deleteBranchIfSafe keeps the branch unless every commit is reachable from a remote ref OR another local branch: git rev-list refs/heads/<b> --not --exclude=refs/heads/<b> --branches --remotes is empty (git branch -d remains as second guard) — spec intent 'no unpushed commits' = 'nothing would be lost'; avoids branches piling up in repos without remotes — cost if wrong: a branch whose commits live only on another local branch gets deleted (commits still reachable).
Ruling R12: replace the parent realpath check with lstat of each path component from the allowed root (inclusive) down to dirname(path); refuse if any is a link; links above the allowed root are fine — fixes subst/mapped drives — cost if wrong: none (still refuses junctioned roots).
Task 15: minor (deferred): removed returned even if re-list fails; locked worktree -> busy forever; partial delete then busy; byCwd first match not most specific and matches removed records; all() returns live objects; corrupt file replaced on next put (no .bak); branch -d failures all map to kept; slug doesn't validate rand()
Task 15: fix round 1/5 (3 addressed + R11 + R12 + extras, 0 open; commits 08e54b9..93674e3); reviewer re-ran safe-remove tests 29/29
Task 15: minor (deferred, final review should weigh): use lstat({bigint:true}) for ino comparison (NTFS ids > 2^53); swap window narrowed not closed (no unlinkat in Node); unlinkFile chmod retry follows links (non-link files only); nested/repo-root checks lexical — compare realpath-normalized paths for listed checks; listing-failure test assumes %TEMP% not inside a repo; concurrent delete reports busy
Task 15: complete (commits 371575b..93674e3, review clean after 1 round)
Task 16: dispatched (BASE 93674e3, implementer sonnet)
Task 16: implementer DONE 1a4f25e (notes: 60s timeout in file; worktreeOf catalog wiring left untouched — plan T14 says T16 wires it); review dispatched (opus)
Task 16: review (opus) Needs fixes (5 Important: failed/cancelled create leaks branch when HEAD lacks start commit (branch -d refuses, result ignored); Stop ignored during include copy; worktreeOf not wired (plan T14->T16); cancel tests never kill a running git; containment/ref helpers duplicated from safe-remove/repo-info)
Ruling R13: cleanup of a just-created branch uses compare-and-delete: new write op 'ref-delete' = git update-ref -d refs/heads/<b> <startSha> (deletes only if the branch still points at the start commit, i.e. nothing new on it); only after the worktree registration is gone; result reported — cost if wrong: none lost (atomic CAS).
Ruling R14: annotateSessions needs removed records too: WorktreeStore.byCwd(cwd, { includeRemoved: true }) for the catalog; default stays excluding removed — needed for the 'worktree 已清理' row state (spec G7/G9).
Task 16: minor (deferred): collision-check/add race may clean a dir this run didn't create (inside allowedRoot); custom root shared by same-named repos; hooksPath override only on checkout (not worktree add/branch ops); include listing walks node_modules (60s timeout fails whole create); copyFile follows a last-component swap; attachWorktreeSession accepts any status; renderer can't match broadcast id before create resolves
Task 16: fix round 1/5 (5 addressed + extras, 0 open; commits 1a4f25e..f7acb76)
Task 16: minor (deferred): refExists error mislabeled as 'moved on'; branch outcome not reported when removeWorktree busy/nested; service-cancel test timing (20ms) may not hit mid-git; no unit test for runGit signal; name-check vs add race (per-repo lock exists per commonDir); ref-delete could add --no-deref
Task 16: complete (commits 93674e3..f7acb76, review clean after 1 round)
Task 17: dispatched (BASE f7acb76, implementer sonnet; carries T14 Sidebar loaded-flag fix)
Task 17: implementer DONE_WITH_CONCERNS 8aa8792 (switch in a row above composer, not in a folder menu; stop disabled until first broadcast; rail infers worktree from commonDir and shows compare base as source); review dispatched
Task 17: review Needs fixes (4 Important: rail worktree badge/source branch inferred from commonDir + compare base; orphan worktree when newSession/attach fails; worktree id taken from first broadcast (wrong window/other create); settings patches via cast + stale snapshot, rejections ignored)
Ruling R15: accept Worktree switch + source picker as a row above the welcome composer (no folder menu exists; pill opens OS picker) — record in PROGRESS as a deviation from spec G7 wording — cost if wrong: small UI move later.
Ruling R16: createWorktree accepts a renderer-generated requestId (validated /^[A-Za-z0-9-]{8,64}$/), used as the record id and in every broadcast; Stop enabled immediately — cost if wrong: one extra param.
Ruling R17: if createWorktree succeeded but newSession/attach fails, Welcome keeps {id,cwd} and the next send with the same folder+source reuses that worktree (no new create); abandoned never-attached ready records are cleaned by T18 GC (rule: ready, no sessionId, createdAt older than 24h, clean) — cost if wrong: a leftover worktree until GC.
Task 17: minor (deferred): branchPrefix saved per keystroke without validation (store normalizes), local prefix state never resyncs; localPrefs shadows settings; Stop after create resolved continues; truncated note barely visible; worktree-stop focus-visible style
Task 17: fix round 1/5 (4 addressed + extras, 0 open; commits 8aa8792..d93effb)
Task 17: minor (deferred, FINAL REVIEW TRIAGE — borderline Important): App 'rows' only fed by mounted Sidebar -> with sidebar collapsed the rail misses worktree badge/source branch; attach-failure notice lives in Welcome (unmounts, invisible); earlyCancels cap 64 without TTL; toggling switch off orphans madeRef; no folder-change reuse test; validPrefix vs normalizer rule duplication
Task 17: complete (commits f7acb76..d93effb, review clean after 1 round)
Task 18: dispatched (BASE d93effb, implementer sonnet; reviewer opus)
Task 18: implementer DONE_WITH_CONCERNS e8bf546 (renderer RED after the fact; custom-root change strands old worktrees; archiveCheck null on status failure -> archive proceeds); review dispatched (opus)
Task 18: review (opus) Needs fixes (1 Critical: R17 abandoned rule ignores open state/lastOpenedAt and catches live sessions whose attach failed; 6 Important: broken .git file -> status of main checkout reads clean; untracked dirs collapsed in fingerprint; status.showUntrackedFiles=no hides files; open/unarchive state not re-read before removing; partial delete busy -> retry never succeeds; no tests for status-failure keep / nested keep / R17 open)
Ruling R18: touch(cwd, sessionId) fills a missing sessionId on the matching record (newSession/loadSession know the id); R17 abandoned rule additionally requires no loaded session whose cwd is inside rec.path and uses max(createdAt,lastOpenedAt) older than 24h.
Ruling R19: every status read used for archive/GC verifies rev-parse --show-toplevel equals the worktree path (pathKey); mismatch/failure -> keep (GC) / dirty-unknown (archive -> treat as dirty with files=-1 message 'cannot read changes'); status calls use --untracked-files=all (overrides user config).
Ruling R20: re-read record + archivedAt + isOpen immediately before patching to removing; loadSession for a session whose worktree record is removing is refused with a clear error; unarchive while removing is refused with a clear error.
Ruling R21: once removal is approved and started, a busy result keeps status 'removing' with removeStartedAt; later runs continue removal of 'removing' records WITHOUT the dirty check (approval already given) but still refuse if the session is open or no longer archived (then status -> 'ready' only if the folder is intact? -> leave removing and surface nothing; final review to weigh).
Ruling R22: store allowedRoot on the record at creation (createWorktree) and use it for removal; fall back to the current-setting roots for old records.
Task 18: minor (deferred): fingerprint ignores file contents (plan-mandated); null-check archive silent; stuck removing when unarchived; half-created (no-checkout) worktrees never collected; detached-HEAD commits lost; isOpen false during manager restart; two copies of archivedAt; main-process send not gated for removed worktrees; English plural in dialog
Task 18: fix round 1/5 (7 addressed, 1 new open — busy before any deletion counted as 'removal begun' (skips re-check; permanent lockout); +minor unchecked record allowedRoot; commits e8bf546..8f22ec8)
Ruling R23 (amends R20/R21): removeStartedAt is set only once file deletion actually began (flag from a removeTree wrapper); a pre-delete busy restores the previous status. Load/unarchive are refused only while a removal is actively running (in-memory set). A 'removing' record not actively running: if removeStartedAt unset -> treated as its previous status; if set (folder partly deleted) -> loadSession allowed in the cleaned-up read-only state, GC finishes removal even if unarchived (approval given and folder already broken) but still skips if open. Record allowedRoot accepted only if pathKey(dirname(rec.path)) == pathKey(allowedRoot) and it equals <repoRoot>/.agy/worktrees or ends with basename(repoRoot); else settings-derived roots. runGit clears GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_COMMON_DIR, GIT_OBJECT_DIRECTORY from the env.
Task 18: minor (deferred): newSession not refused while removing / not tracked until acp resolves; custom root via junction/subst/8.3 never collected (false mismatch keeps)
Task 18: fix round 2/5 (3 addressed, 1 new open — no sessions broadcast after a removal begins but doesn't finish -> stale row, enabled composer in half-deleted folder; commits 8f22ec8..0618744)
Task 18: minor (deferred): previous status not stored on record (restart restores 'ready' even for creating leftovers); gh.ts and file-search.ts still pass inherited GIT_DIR; round-1-build records with pre-delete removeStartedAt (dev only)
Task 18: fix round 3/5 (1 addressed + refinement, 0 open; commits 0618744..c34fd64); controller full suite 780/780 at c34fd64
Task 18: minor (deferred): chmod retry outside counting seam; crash between mark and first deletion treated as begun (ms window); resumed-mark restore untested; restore-patch write failure masks EBUSY
Task 18: complete (commits d93effb..c34fd64, review clean after 3 rounds)
Stage 4 (Tasks 14-18) complete.
Task 19: acceptance checklist committed 51362c8; smoke (Step 2) deferred to user-run acceptance per R7 (no terminal tools to launch the window); PROGRESS update after final review
FINAL REVIEW (opus): With fixes — 0 Critical; 4 Important: unknown base diffs vs empty tree (spec: HEAD); openPath deny-list misses .sh/.py etc (R6 approach wrong); archive fingerprint ignores contents (plan flaw, anti-goal); polling cost ~30 git procs/tick + memo defeated. Must-fix minors: hooksPath on all write ops; file-search inherited GIT_DIR.
Ruling R24 (replaces R6/R6a): openPath uses an ALLOWLIST of viewing types (txt md json yaml yml toml csv tsv log png jpg jpeg gif webp bmp svg pdf html? no — html excluded); everything else is revealed in Explorer — cost if wrong: some file types reveal instead of open.
Ruling R25: archive/GC fingerprint = hash of (sorted status entries + git diff HEAD --no-ext-diff --no-textconv --binary output + untracked files' size and mtimeMs); old-format fingerprints never match -> keep (safe) — cost if wrong: an archived dirty worktree confirmed under the old format is kept until re-archived.
Final fix wave: dispatched (BASE 51362c8, one fixer, sonnet)
Final fix wave: DONE_WITH_CONCERNS 51362c8..736305c (10 commits). INCIDENT: fixer's manual temp git worktree with a node_modules junction + plain 'git worktree remove --force' emptied the project's node_modules (the exact CCD bug our safe-remove avoids); restored via npm ci; controller verified: no leftover worktrees/branches, tree clean, package files unchanged.
Final fix wave re-review (opus): all original findings addressed except 4c implemented with an incomplete key; 2 Important open: (O1) DiffPane refetch key ignores repo.head/dirty/base -> pane stale after a commit (Uncommitted scope, Commits list, ahead count); (O2) gh pr list --head matches fork PRs with the same branch name (--state all --limit 1) -> wrong 'View PR' on main/patch-1. Minor: big binary diffs read as unreadable for R25 (safe direction); old fingerprints never match v2 (release note).
Ruling: O1 and O2 are real and load-bearing for correct UI but not destructive; no second fix wave per process — parked as MUST-FIX-BEFORE-MERGE and surfaced to the user with the merge options. Smallest fixes: O1 key = JSON.stringify(summary) + compareVersion; O2 add isCrossRepository,headRepositoryOwner to --json, --limit 30, keep same-repo PRs only, ignore closed/merged on the default branch — cost if wrong: none (not merged).
O1/O2 fix (2026-12-01, Claude Code, user said "修这两个"): TDD, each test watched failing first. O1: DiffPane refreshKey = JSON.stringify([summary, compareVersion]) (summary holds only values, no timestamps); new test "a commit that leaves the files and line counts alone still refetches the diff". O2: prForBranch asks --limit 30 with isCrossRepository,headRepositoryOwner; keeps a PR only when isCrossRepository === false AND headRepositoryOwner.login equals the remote owner (case-insensitive); on defaultBranch(root) only OPEN counts; 5 new gh tests. Full suite 809 passed, typecheck + lint clean.
