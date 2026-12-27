import {
  linkSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { readTranscriptSnapshot } from '../../src/main/transcript-snapshot'

const SID = '55034738-98fb-4242-9a37-74cd79f2d118'

function tempDir(prefix: string): string {
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)))
}

function makeLogsDir(home: string, sessionId = SID, product = 'antigravity-cli'): string {
  const dir = join(home, '.gemini', product, 'brain', sessionId, '.system_generated', 'logs')
  mkdirSync(dir, { recursive: true })
  return dir
}

describe('readTranscriptSnapshot', () => {
  test('parses user prompts, thinking, assistant replies, tool calls, commands, durations, and masks secrets', async () => {
    const home = tempDir('agy-snap-')
    try {
      const logs = makeLogsDir(home)
      const rows = [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T05:20:00Z',
          content:
            '<USER_REQUEST>\nInspect config token=supersecret\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal\n</ADDITIONAL_METADATA>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:20:04Z',
          thinking: 'Let me check the file first.',
          content: '\u001b[32mChecking\u001b[0m config with Bearer abcdef123',
          tool_calls: [
            {
              name: 'read_file',
              args: { Path: 'C:\\repo\\src\\app.ts', StartLine: 1, EndLine: 20 }
            }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'RUN_COMMAND',
          status: 'RUNNING',
          created_at: '2026-12-20T05:20:10Z',
          command: 'npm test',
          tool_summary: 'Run unit tests'
        },
        {
          step_index: 3,
          source: 'SYSTEM',
          type: 'SYSTEM_MESSAGE',
          status: 'DONE',
          created_at: '2026-12-20T05:20:12Z',
          content: 'internal note ignored'
        },
        {
          step_index: 4,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T05:21:00Z',
          content: 'Summarize'
        },
        {
          step_index: 5,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:21:07Z',
          content: 'All green.'
        },
        '{"truncated":'
      ]
      writeFileSync(
        join(logs, 'transcript.jsonl'),
        rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n')
      )

      const snap = await readTranscriptSnapshot(home, SID)
      expect(snap).not.toBeNull()
      expect(snap!.sessionId).toBe(SID)
      expect(snap!.truncated).toBe(false)
      expect(snap!.items).toHaveLength(7)

      expect(snap!.items[0]).toMatchObject({
        type: 'user',
        durationMs: 12_000
      })
      expect((snap!.items[0] as { text: string }).text).toContain('Inspect config')
      expect((snap!.items[0] as { text: string }).text).not.toContain('supersecret')
      expect((snap!.items[0] as { text: string }).text).not.toContain('ADDITIONAL_METADATA')

      expect(snap!.items[1]).toMatchObject({
        type: 'thought',
        text: 'Let me check the file first.'
      })
      expect(snap!.items[2]).toMatchObject({
        type: 'agent'
      })
      expect((snap!.items[2] as { text: string }).text).toBe('Checking config with Bearer ••••')

      expect(snap!.items[3]).toMatchObject({
        type: 'tool',
        name: 'read_file',
        kind: 'read',
        status: 'completed',
        title: 'app.ts (L1–20)'
      })
      expect(snap!.items[4]).toMatchObject({
        type: 'tool',
        name: 'run_command',
        kind: 'execute',
        status: 'in_progress',
        title: 'Run unit tests'
      })
      expect(snap!.items[5]).toMatchObject({
        type: 'user',
        text: 'Summarize',
        durationMs: 7_000
      })
      expect(snap!.items[6]).toMatchObject({
        type: 'agent',
        text: 'All green.'
      })
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('enforces ADR-0003 boundaries: rejects invalid UUIDs, traversal, junctions, symlinks, and hardlinks', async () => {
    const home = tempDir('agy-snap-sec-')
    const outside = tempDir('agy-snap-out-')
    try {
      const outsideLogs = join(outside, '.system_generated', 'logs')
      mkdirSync(outsideLogs, { recursive: true })
      const validLine = JSON.stringify({
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        content: 'hello'
      })
      const outsideFile = join(outsideLogs, 'transcript.jsonl')
      writeFileSync(outsideFile, validLine + '\n')

      // Invalid / empty / traversal ids
      expect(await readTranscriptSnapshot(home, '')).toBeNull()
      expect(await readTranscriptSnapshot(home, '../etc/passwd')).toBeNull()
      expect(await readTranscriptSnapshot(home, 'not-a-uuid')).toBeNull()

      // Junction at brain/<sessionId>
      const brainDir = join(home, '.gemini', 'antigravity-cli', 'brain')
      mkdirSync(brainDir, { recursive: true })
      const junctionId = '11111111-1111-4111-8111-111111111111'
      symlinkSync(outside, join(brainDir, junctionId), 'junction')
      expect(await readTranscriptSnapshot(home, junctionId)).toBeNull()

      // Junction at .system_generated/logs
      const logsJunctionId = '22222222-2222-4222-8222-222222222222'
      const sysDir = join(brainDir, logsJunctionId, '.system_generated')
      mkdirSync(sysDir, { recursive: true })
      symlinkSync(outsideLogs, join(sysDir, 'logs'), 'junction')
      expect(await readTranscriptSnapshot(home, logsJunctionId)).toBeNull()

      // Hardlink transcript.jsonl (nlink > 1)
      const hardlinkId = '33333333-3333-4333-8333-333333333333'
      const hardlinkLogs = makeLogsDir(home, hardlinkId)
      linkSync(outsideFile, join(hardlinkLogs, 'transcript.jsonl'))
      expect(await readTranscriptSnapshot(home, hardlinkId)).toBeNull()

      // File symlink transcript.jsonl (skip if platform disallows unprivileged file symlink)
      const symlinkId = '44444444-4444-4444-8444-444444444444'
      const symlinkLogs = makeLogsDir(home, symlinkId)
      let createdFileSymlink = false
      try {
        symlinkSync(outsideFile, join(symlinkLogs, 'transcript.jsonl'), 'file')
        createdFileSymlink = true
      } catch {
        createdFileSymlink = false
      }
      if (createdFileSymlink) {
        expect(await readTranscriptSnapshot(home, symlinkId)).toBeNull()
      }
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
      rmSync(outside, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('bounds oversized transcripts by reading tail bytes and degrades silently for missing/corrupt/unknown files', async () => {
    const home = tempDir('agy-snap-edge-')
    try {
      // Missing
      expect(await readTranscriptSnapshot(home, SID)).toBeNull()

      const logs = makeLogsDir(home)
      // Empty
      writeFileSync(join(logs, 'transcript.jsonl'), '')
      expect(await readTranscriptSnapshot(home, SID)).toBeNull()

      // Corrupt & unknown schema
      writeFileSync(
        join(logs, 'transcript.jsonl'),
        'not-json\n' + JSON.stringify({ type: 'FUTURE_UNKNOWN', payload: 123 }) + '\n'
      )
      expect(await readTranscriptSnapshot(home, SID)).toBeNull()

      // Oversized (> 2 MB): keep tail with truncated=true and skip partial leading line
      const filler = JSON.stringify({
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        content: 'X'.repeat(4000)
      })
      const lines = Array.from({ length: 650 }, () => filler)
      lines.push(
        JSON.stringify({
          step_index: 650,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'LATEST_TAIL_REPLY'
        })
      )
      writeFileSync(join(logs, 'transcript.jsonl'), lines.join('\n') + '\n')

      const snap = await readTranscriptSnapshot(home, SID)
      expect(snap).not.toBeNull()
      expect(snap!.truncated).toBe(true)
      expect(snap!.items.length).toBeLessThanOrEqual(400)
      expect(snap!.items.at(-1)).toMatchObject({
        type: 'agent',
        text: 'LATEST_TAIL_REPLY'
      })
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })
})
