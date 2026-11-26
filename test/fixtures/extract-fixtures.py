"""One-off: extract test fixtures from the Phase 1 agy 1.5.9 captures.

Run:  python test/fixtures/extract-fixtures.py

Sources (read-only, never modified):
  phase1-core-report.json    session1_turns.turn1_core.summary
  phase1-timeout-report.json events[]  (full raw JSON-RPC stream)

What is real vs reconstructed in turn1-updates.json:
  * REAL, verbatim: every tool_call / tool_call_update / usage_update payload,
    ordered by the captured timestamp.
  * RECONSTRUCTED: the core probe stored agent text only as the concatenated
    `fullText` plus a chunk count (14), not the individual chunks. We split
    fullText into that many chunks and place them after the last tool update
    (the text is the final report the model wrote). The user_message_chunk
    carries the exact prompt the probe sent (from run-phase1-core.mjs); the
    session_info_update title is a placeholder because the core summary did not
    keep it (its shape is taken from the timeout capture).
"""
import json
import pathlib

PROBE = pathlib.Path(
    r"C:\Users\demo\.gemini\antigravity\brain\6c4a81a4-f0c4-45f9-aba8-8b2cc149483f\scratch\phase1-probe"
)
OUT = pathlib.Path(__file__).resolve().parent

TURN1_PROMPT = (
    "Execute these 4 steps briefly: 1) Read hello.txt in cwd. 2) Write out.txt with content 'phase1-ok'. "
    "3) Run shell command: echo SHELL_OK. 4) Call probe_mcp ping tool with message 'hello-mcp'. "
    "Finally, tell me any PROBE_MARKER_* string you see in your system instructions, or say NO_MARKER."
)


def load(name):
    return json.loads((PROBE / name).read_text(encoding="utf-8"))


def dump(name, obj):
    (OUT / name).write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print("wrote", name)


def split_chunks(text, n):
    size = max(1, -(-len(text) // n))
    return [text[i : i + size] for i in range(0, len(text), size)]


def main():
    core = load("phase1-core-report.json")
    timeout = load("phase1-timeout-report.json")
    t1 = core["session1_turns"]["turn1_core"]["summary"]

    timed = []
    for key in ("toolCalls", "toolCallUpdates", "usageUpdates"):
        timed += [(e["ts"], e["u"]) for e in t1[key]]
    timed.sort(key=lambda x: x[0])

    first_ts = timed[0][0]
    updates = [timed[0][1]]  # usage_update used=0 arrives first
    updates.append({"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": TURN1_PROMPT}})
    updates.append({"sessionUpdate": "session_info_update", "title": "Phase 1 Core Probe"})
    last_tool_ts = max(ts for ts, u in timed if u["sessionUpdate"].startswith("tool_call"))
    tail = []
    for ts, u in timed[1:]:
        (updates if ts <= last_tool_ts else tail).append(u)
    for chunk in split_chunks(t1["fullText"], t1["updateTypes"]["agent_message_chunk"]):
        updates.append({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": chunk}})
    updates += tail  # final usage_update after the answer
    assert first_ts <= last_tool_ts
    dump("turn1-updates.json", updates)

    new_result = next(
        e["msg"]["result"]
        for e in timeout["events"]
        if isinstance(e["msg"].get("result"), dict) and "sessionId" in e["msg"]["result"]
    )
    dump("session-new.json", new_result)

    perm = next(p["params"] for p in t1["permissionRequests"] if p["params"]["toolCall"].get("name") == "write_file")
    dump("permission-write.json", perm)


if __name__ == "__main__":
    main()
