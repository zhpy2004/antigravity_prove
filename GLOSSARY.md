# Antigravity Desktop

A Windows desktop client that drives the official local **agy Core** to provide an interactive workspace for conversations, approvals, code diffs, and local tools.

## Language

**agy Core**:
The official local `agy` executable owned and updated by Google, which Antigravity Desktop drives without bundling or modifying.
_Avoid_: backend, bundled CLI, SDK

**Runtime Catalog**:
The live set of selectable session options, slash commands, and account tier published by the currently driven **agy Core**.
_Avoid_: model list (when referring to all selectable options), static config

**Core Alignment**:
Planned or urgent engineering updates to Antigravity Desktop that adapt to new capabilities, protocol changes, or UI refinements in a newer **agy Core**—distinct from automatic pickup of **Runtime Catalog** changes.
_Avoid_: 对齐更新 (when ambiguous between catalog refresh and code updates), version sync

**Background Task**:
A long-running shell command, daemon, or desktop-managed run associated with the active session, observed uniformly across **agy Core** and Antigravity Desktop.
_Avoid_: terminal (when referring to agent-run commands), job, background job

**Subagent**:
An autonomous child agent spawned for the active session—whether an **agy Core** subagent, a swarm worker, or a desktop-launched parallel session—whose live progress can be inspected without polluting the main session list.
_Avoid_: worker (as the general term), child chat

**Turn Trail**:
The chronological execution record of a single turn—including opening remarks, thoughts, tool steps, mid-turn notes, and background or **Subagent** handoffs—that streams directly while running and collapses into a single summary line above the final reply once completed.
_Avoid_: activity log, verbose mode, view mode

**Account Quota**:
The live server-side allowance windows and reset times published by **agy Core** for each model group (such as Gemini models and third-party Claude/GPT models), distinct from the **Runtime Catalog**, local turn history, and a single session's context window.
_Avoid_: catalog (when referring to quota limits), usage log, context usage

**Workspace Scope**:
The primary working directory of a session together with any additional directories attached to it for collaboration, distinct from the app-wide project list and isolated Git worktrees.
_Avoid_: multi-root, extra folders (when referring to the full session scope), project list
