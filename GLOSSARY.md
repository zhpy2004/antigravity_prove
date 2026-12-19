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
