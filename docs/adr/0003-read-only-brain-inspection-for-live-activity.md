# Inspect agy Core Brain Files Read-Only for Live Activity

Antigravity Desktop augments ACP events with on-demand, strictly read-only inspection of **agy Core**'s `~/.gemini/antigravity-cli/brain/<sessionId>/.system_generated/` (`subagents/`, `tasks/`, `messages/`, `swarm/`, `logs/transcript.jsonl`, `steps/`) and child `brain/<subagentConvId>/.system_generated/logs/transcript.jsonl` to power the unified right-rail activity card, real-time detail views, and historical **Turn Trail** durations. Clearing completed records in the detail view writes only a compact per-session timestamp watermark in desktop storage (never modifying or deleting `brain/` files), disk reclamation stays with official `agy conversations clean`, and cancellation stays strictly turn-level (`session/cancel`) with no per-item stop buttons.

## Considered Options

- **Rely solely on ACP `session/update` notifications**: Live Probe P1 on `agy 1.6.1` showed `invoke_subagent` completes on ACP in ~73ms with empty output and no child conversation ID followed by zero live updates while running, `run_command` sends no incremental stdout, and `manage_task` updates arrive delayed with empty output.
- **Physically delete completed `tasks/*.log` or idle `brain/<subagentConvId>/` directories on UI clear**: Breaks the read-only boundary against **agy Core**'s internal state; Probe P1 showed idle subagents remain `SUBAGENT_STATE_ALIVE` and may still receive follow-up `send_message` calls from the parent turn.
- **Expose per-task or per-subagent stop buttons**: ACP exposes only turn-level `session/cancel`; per-item stop controls would either be non-functional for **agy Core** items or unexpectedly abort the entire parent turn.

## Consequences

- Distinct from context-token estimation (which stays memory-only), brain inspection is strictly read-only, runs on demand only while a turn is active or a detail tab is open, and degrades silently to pure ACP metadata if **agy Core** changes internal filenames.
- Desktop clear state remains bounded to a tiny per-session watermark; actual disk cleanup of old sessions and their `brain/` artifacts continues through `agy conversations clean`.
