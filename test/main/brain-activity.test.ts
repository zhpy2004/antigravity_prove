import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  rmSync,
  symlinkSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import {
  readBrainSubagentDetail,
  readBrainSubagents,
  readBrainTaskLog,
  readBrainTasks,
  restoreTurnDurations
} from '../../src/main/brain-activity'
import { ActivityClearStore } from '../../src/main/activity-clear-store'
import { ActivityService } from '../../src/main/activity-service'
import { AcpClient } from '../../src/main/agy/acp-client'
import { HostBridgeServer } from '../../src/main/bridge/bridge-server'
import { PromptQueue } from '../../src/main/queue'
import { classifySessions } from '../../src/main/session-catalog'
import { SessionManager } from '../../src/main/session-manager'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import type { HostBroadcast } from '../../src/shared/ipc-contract'
import type { ManagerEvent } from '../../src/shared/types'

const SID = '55034738-98fb-4242-9a37-74cd79f2d118'

function makeBrain(home: string, sessionId = SID, product = 'antigravity-cli'): string {
  const sys = join(home, '.gemini', product, 'brain', sessionId, '.system_generated')
  mkdirSync(join(sys, 'logs'), { recursive: true })
  mkdirSync(join(sys, 'tasks'), { recursive: true })
  mkdirSync(join(sys, 'messages'), { recursive: true })
  mkdirSync(join(sys, 'steps'), { recursive: true })
  return sys
}

describe('read-only brain activity inspection', () => {
  test('extracts running and completed background tasks with message correlation and bounded log tail', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-brain-'))
    try {
      const sys = makeBrain(home)
      const transcript = [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T05:20:53Z',
          content: 'run commands'
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:20:55Z',
          tool_calls: [{ name: 'run_command', args: { CommandLine: 'echo sync' } }]
        },
        {
          step_index: 4,
          source: 'MODEL',
          type: 'RUN_COMMAND',
          status: 'DONE',
          created_at: '2026-12-20T05:21:18Z',
          command: 'Write-Output BG_1; Start-Sleep -Seconds 5; Write-Output BG_2'
        },
        {
          step_index: 7,
          source: 'MODEL',
          type: 'RUN_COMMAND',
          status: 'RUNNING',
          created_at: '2026-12-20T05:21:20Z',
          command: 'npm test -- git-service',
          tool_summary: 'Run git-service tests'
        },
        '{"partial":'
      ]
      writeFileSync(
        join(sys, 'logs', 'transcript.jsonl'),
        transcript.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n')
      )
      writeFileSync(join(sys, 'tasks', 'task-4.log'), 'BG_1\r\ntoken=supersecret\r\nBG_2\r\n')
      const largeTail = 'header\n' + 'line-padding-0123456789\n'.repeat(12_000) + 'TAIL_END\n'
      writeFileSync(join(sys, 'tasks', 'task-7.log'), largeTail)
      writeFileSync(join(sys, 'messages', 'read.json'), JSON.stringify({ msg1: true }))
      writeFileSync(
        join(sys, 'messages', 'msg1.json'),
        JSON.stringify({
          id: 'msg1',
          recipient: SID,
          sender: `${SID}/task-4`,
          timestamp: '2026-12-20T05:21:26.141Z',
          renderDetails: { messageTitle: 'Run background sleep output command finished' },
          content:
            'Task id "' +
            SID +
            '/task-4" finished with result:\nDuration: 8s\nCommand exited with code 0.\n\nCommand output:\nBG_1\r\nBG_2\r\n\nLog: file:///C:/tasks/task-4.log',
          sourceMetadata: {
            tool: {
              conversationId: SID,
              stepIndex: 4,
              toolCall: {
                id: 'call_bg4',
                name: 'run_command',
                argumentsJson: JSON.stringify({
                  CommandLine: 'Write-Output BG_1; Start-Sleep -Seconds 5; Write-Output BG_2',
                  toolSummary: 'Run background sleep output command'
                })
              }
            },
            stepIndex: 4
          }
        })
      )
      mkdirSync(join(sys, 'steps', '2'), { recursive: true })
      writeFileSync(join(sys, 'steps', '2', 'output.txt'), 'SYNC_1\nSYNC_2\n')

      const tasks = await readBrainTasks(home, SID)
      expect(tasks).toHaveLength(2)

      const done = tasks.find((t) => t.stepIndex === 4)
      expect(done).toMatchObject({
        stepIndex: 4,
        taskId: `${SID}/task-4`,
        toolCallId: 'call_bg4',
        title: 'Run background sleep output command',
        status: 'completed',
        exitCode: 0,
        durationMs: 8000,
        hasLog: true
      })

      const running = tasks.find((t) => t.stepIndex === 7)
      expect(running).toMatchObject({
        stepIndex: 7,
        taskId: `${SID}/task-7`,
        title: 'Run git-service tests',
        command: 'npm test -- git-service',
        status: 'running',
        hasLog: true
      })

      const log4 = await readBrainTaskLog(home, SID, 4)
      expect(log4.truncated).toBe(false)
      expect(log4.log).toContain('BG_1')
      expect(log4.log).toContain('BG_2')
      expect(log4.log).not.toContain('supersecret')

      const log7 = await readBrainTaskLog(home, SID, 7)
      expect(log7.truncated).toBe(true)
      expect(log7.log.endsWith('TAIL_END\n')).toBe(true)
      expect(Buffer.byteLength(log7.log, 'utf8')).toBeLessThanOrEqual(256 * 1024)
      expect(log7.log.startsWith('header\n')).toBe(false)
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('falls back to steps/<stepIndex>/output.txt and degrades silently for missing/corrupt data', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-brain-'))
    try {
      expect(await readBrainTasks(home, SID)).toEqual([])
      expect(await readBrainTaskLog(home, SID, 9)).toEqual({
        log: '',
        truncated: false,
        emptyReason: 'missing'
      })
      expect(await restoreTurnDurations(home, SID)).toEqual([])

      const sys = makeBrain(home)
      mkdirSync(join(sys, 'steps', '9'), { recursive: true })
      writeFileSync(join(sys, 'steps', '9', 'output.txt'), 'STEP_OUTPUT_OK\n')
      writeFileSync(join(sys, 'logs', 'transcript.jsonl'), 'not json\n')
      writeFileSync(join(sys, 'messages', 'bad.json'), '{broken')

      expect(await readBrainTasks(home, SID)).toEqual([])
      expect(await restoreTurnDurations(home, SID)).toEqual([])
      const stepLog = await readBrainTaskLog(home, SID, 9)
      expect(stepLog).toEqual({
        log: 'STEP_OUTPUT_OK\n',
        truncated: false
      })
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('rejects invalid UUIDs, path traversal, and Windows junctions', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-brain-'))
    try {
      const sys = makeBrain(home)
      writeFileSync(join(sys, 'tasks', 'task-1.log'), 'hello\n')

      expect(await readBrainTasks(home, '../' + SID)).toEqual([])
      expect(await readBrainTasks(home, 'not-a-uuid')).toEqual([])
      expect(await readBrainTaskLog(home, SID, -1)).toEqual({
        log: '',
        truncated: false,
        emptyReason: 'missing'
      })

      const other = SID.replace('5503', '9999')
      symlinkSync(join(sys, '..'), join(sys, '..', '..', other), 'junction')
      expect(await readBrainTasks(home, other)).toEqual([])
      expect(await readBrainTaskLog(home, other, 1)).toEqual({
        log: '',
        truncated: false,
        emptyReason: 'missing'
      })
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('restores per-turn durations from transcript USER_INPUT to last step before next USER_INPUT', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-brain-'))
    try {
      const sys = makeBrain(home)
      const lines = [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T05:20:00Z'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:20:15Z'
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:20:42Z'
        },
        {
          step_index: 3,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T05:21:00Z'
        },
        {
          step_index: 4,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:21:19Z'
        }
      ]
      writeFileSync(
        join(sys, 'logs', 'transcript.jsonl'),
        lines.map((l) => JSON.stringify(l)).join('\n')
      )
      expect(await restoreTurnDurations(home, SID)).toEqual([42_000, 19_000])
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('tracks native subagent running vs idle via messages/*.json and detects re-awakening from newer child step', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-sub-'))
    const childId = 'f533640d-5055-4398-9894-a9538b930da2'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      writeFileSync(
        join(sys, 'subagents', `${childId}.json`),
        JSON.stringify({
          conversationId: childId,
          subagentDescriptor: { typeName: 'research', role: 'Ping Probe' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 9,
          workspaceUris: ['file:///C:/work']
        })
      )
      writeFileSync(
        join(sys, 'logs', 'transcript.jsonl'),
        JSON.stringify({
          step_index: 9,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:21:30Z',
          tool_calls: [
            {
              name: 'invoke_subagent',
              args: {
                Model: 'flash_lite',
                Prompt: 'Reply immediately with SUBAGENT_OK without calling any tools.',
                Role: 'Ping Probe',
                TypeName: 'research'
              }
            }
          ]
        })
      )

      // No idle message yet: stays running even though invoke_subagent step is DONE.
      let subs = await readBrainSubagents(home, SID)
      expect(subs).toHaveLength(1)
      expect(subs[0]).toMatchObject({
        source: 'brain',
        role: 'Ping Probe',
        subagentType: 'research',
        status: 'running',
        model: 'Gemini Flash Lite',
        spawnStepIndex: 9
      })

      // Idle message arrives while subagent descriptor still reports SUBAGENT_STATE_ALIVE.
      writeFileSync(
        join(sys, 'messages', 'idle-1.json'),
        JSON.stringify({
          id: 'idle-1',
          recipient: SID,
          sender: 'system',
          timestamp: '2026-12-20T05:21:35.631404Z',
          hideFromUser: true,
          content: `Subagent ${childId} has gone idle. This was the subagent's most recent response: SUBAGENT_OK`,
          sourceMetadata: {
            conversationId: childId,
            stepIndex: 1,
            rootConversationId: SID,
            contentKind: 'CONTENT_KIND_CONVERSATION'
          }
        })
      )
      subs = await readBrainSubagents(home, SID)
      expect(subs).toHaveLength(1)
      expect(subs[0]).toMatchObject({
        role: 'Ping Probe',
        status: 'idle',
        reply: 'SUBAGENT_OK'
      })
      const idleDetail = await readBrainSubagentDetail(home, SID, childId)
      expect(idleDetail?.reply).toBe('SUBAGENT_OK')
      expect(idleDetail?.prompt).toBe(
        'Reply immediately with SUBAGENT_OK without calling any tools.'
      )

      // Newer child step after the idle message re-awakens the subagent back to running.
      const childSys = makeBrain(home, childId)
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 0,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: '2026-12-20T05:21:31Z',
            content: '<USER_REQUEST>\nReply immediately with SUBAGENT_OK\n</USER_REQUEST>'
          },
          {
            step_index: 1,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: '2026-12-20T05:21:34Z',
            model: 'flash_lite',
            content: 'SUBAGENT_OK'
          },
          {
            step_index: 2,
            source: 'SYSTEM',
            type: 'SYSTEM_MESSAGE',
            status: 'DONE',
            created_at: '2026-12-20T05:21:50Z',
            content: 'Check WorkPanel.tsx as well.'
          }
        ]
          .map((row) => JSON.stringify(row))
          .join('\n')
      )
      subs = await readBrainSubagents(home, SID)
      expect(subs).toHaveLength(1)
      expect(subs[0].status).toBe('running')
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('parses child transcript into grouped summaries and inline prose without raw protocol names or symlink escape', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-sub-tr-'))
    const childId = 'a1111111-2222-3333-4444-555555555555'
    const linkedChildId = 'b2222222-2222-3333-4444-555555555555'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      writeFileSync(
        join(sys, 'subagents', `${childId}.json`),
        JSON.stringify({
          conversationId: childId,
          subagentDescriptor: { typeName: 'research', role: 'Rail Auditor' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 3
        })
      )
      writeFileSync(
        join(sys, 'subagents', `${linkedChildId}.json`),
        JSON.stringify({
          conversationId: linkedChildId,
          subagentDescriptor: { typeName: 'research', role: 'Linked' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 4
        })
      )
      const childSys = makeBrain(home, childId)
      const childRows = [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T06:00:00Z',
          content:
            '<USER_REQUEST>\nAudit SessionRail.tsx and WorkPanel.tsx token=secretval\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T06:00:02Z',
          model: 'gemini-4-carbon-low',
          tool_calls: [
            {
              name: 'read_file',
              args: { Path: 'C:\\repo\\src\\SessionRail.tsx', StartLine: 1, EndLine: 49 }
            },
            { name: 'read_file', args: { Path: 'C:\\repo\\src\\WorkPanel.tsx' } },
            { name: 'read_file', args: { Path: 'C:\\repo\\src\\WorkspaceTools.tsx' } }
          ]
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T06:00:05Z',
          model: 'gemini-4-carbon-low',
          tool_calls: [
            { name: 'grep_search', args: { Query: 'showingProgress' } },
            { name: 'search_web', args: { query: 'electron aria' } }
          ]
        },
        {
          step_index: 3,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T06:00:08Z',
          model: 'gemini-4-carbon-low',
          content: 'Verified SessionRail auto-hide and listener cleanup.'
        },
        {
          step_index: 4,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'RUNNING',
          created_at: '2026-12-20T06:00:10Z',
          model: 'gemini-4-carbon-low',
          tool_calls: [
            {
              name: 'run_command',
              args: { CommandLine: 'npm test', toolSummary: 'Run unit tests' }
            }
          ]
        }
      ]
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        childRows.map((r) => JSON.stringify(r)).join('\n')
      )

      // Symlink/junction at brain/<linkedChildId> must be rejected silently.
      const linkedRoot = join(home, '.gemini', 'antigravity-cli', 'brain', linkedChildId)
      symlinkSync(join(childSys, '..'), linkedRoot, 'junction')

      const subs = await readBrainSubagents(home, SID)
      const auditor = subs.find((s) => s.role === 'Rail Auditor')
      expect(auditor).toMatchObject({
        role: 'Rail Auditor',
        subagentType: 'research',
        model: 'Gemini Carbon (Low)',
        stepCount: 4,
        status: 'running'
      })

      const detail = await readBrainSubagentDetail(home, SID, childId)
      expect(detail?.prompt).toContain('Audit SessionRail.tsx and WorkPanel.tsx')
      expect(detail?.prompt).not.toContain('USER_REQUEST')
      expect(detail?.prompt).not.toContain('ADDITIONAL_METADATA')
      expect(detail?.prompt).not.toContain('secretval')
      expect(detail?.model).toBe('Gemini Carbon (Low)')
      expect(detail?.steps).toHaveLength(3)
      expect(detail?.steps[0]).toMatchObject({
        kind: 'group',
        label: 'Read 3 files, searched 2 times',
        counts: { read: 3, search: 2 }
      })
      if (detail?.steps[0].kind === 'group') {
        expect(detail.steps[0].details).toContain('SessionRail.tsx (L1–49)')
        expect(detail.steps[0].details).toContain('WorkPanel.tsx')
        expect(detail.steps[0].details).toContain('WorkspaceTools.tsx')
        expect(detail.steps[0].details).toContain('showingProgress')
        expect(detail.steps[0].details).toContain('electron aria')
      }
      expect(detail?.steps[1]).toEqual({
        kind: 'text',
        text: 'Verified SessionRail auto-hide and listener cleanup.'
      })
      expect(detail?.steps[2]).toMatchObject({
        kind: 'group',
        label: 'Ran 1 command',
        details: ['Run unit tests']
      })

      const serialized = JSON.stringify(detail)
      expect(serialized).not.toContain('PLANNER_RESPONSE')
      expect(serialized).not.toContain('read_file')
      expect(serialized).not.toContain('transcript.jsonl')

      // Junction child brain directory must never expose target transcript content.
      const linkedDetail = await readBrainSubagentDetail(home, SID, linkedChildId)
      expect(linkedDetail?.steps).toEqual([])
      expect(linkedDetail?.prompt).toBeUndefined()
      expect(linkedDetail?.emptyReason).toBe('empty')
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })
})

describe('ActivityService orchestration', () => {
  test('debounces fast <2s sync ACP commands and promotes >=2s commands into running then completed', async () => {
    vi.useFakeTimers()
    const broadcasts: HostBroadcast[] = []
    const service = new ActivityService({
      emit: (e) => broadcasts.push(e),
      syncCommandDebounceMs: 2000,
      pollIntervalMs: 1200
    })
    try {
      service.event({
        sessionId: SID,
        type: 'host',
        event: { kind: 'turn_start', text: 'run' }
      })
      // Fast command completes in 500ms -> never promoted.
      service.event({
        sessionId: SID,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'fast-1',
          name: 'run_command',
          kind: 'execute',
          status: 'in_progress',
          title: 'echo hi'
        }
      })
      vi.advanceTimersByTime(500)
      service.event({
        sessionId: SID,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'fast-1',
          name: 'run_command',
          kind: 'execute',
          status: 'completed',
          rawOutput: { output: 'hi\n', exit_code: 0 }
        }
      })
      vi.advanceTimersByTime(2500)
      let snap = await service.list(SID)
      expect(snap.running).toEqual([])
      expect(snap.completed).toEqual([])
      expect(broadcasts).toEqual([])

      // Slow command stays running past 2000ms -> promoted, then completes.
      service.event({
        sessionId: SID,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'slow-1',
          name: 'run_command',
          kind: 'execute',
          status: 'in_progress',
          title: 'npm test',
          rawInput: { CommandLine: 'npm test' }
        }
      })
      vi.advanceTimersByTime(1999)
      expect((await service.list(SID)).running).toEqual([])
      vi.advanceTimersByTime(1)
      snap = await service.list(SID)
      expect(snap.running).toHaveLength(1)
      expect(snap.running[0]).toMatchObject({
        id: 'acp:slow-1',
        source: 'acp',
        kind: 'task',
        status: 'running',
        command: 'npm test'
      })
      expect(broadcasts).toEqual([{ type: 'activity', sessionId: SID }])

      service.event({
        sessionId: SID,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'slow-1',
          status: 'completed',
          rawOutput: { output: 'all ok\n', exit_code: 0 }
        }
      })
      snap = await service.list(SID)
      expect(snap.running).toEqual([])
      expect(snap.completed).toHaveLength(1)
      expect(snap.completed[0]).toMatchObject({
        id: 'acp:slow-1',
        status: 'completed',
        exitCode: 0
      })
      const detail = await service.detail(SID, 'acp:slow-1')
      expect(detail?.log).toBe('all ok\n')
    } finally {
      service.dispose()
      vi.useRealTimers()
    }
  })

  test('deduplicates active brain background tasks with matching ACP commands and unifies desktop runs and servers', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-act-'))
    const broadcasts: HostBroadcast[] = []
    const service = new ActivityService({
      home,
      emit: (e) => broadcasts.push(e),
      syncCommandDebounceMs: 10,
      pollIntervalMs: 5000,
      workRuns: (id) => [
        {
          id,
          title: 'Self session',
          prompt: 'self',
          output: '',
          status: 'running',
          time: 100
        },
        {
          id: 'child-1',
          parent: id,
          title: 'Audit worker',
          prompt: 'audit',
          output: 'audit output',
          status: 'running',
          time: 200
        }
      ],
      devServers: () => [
        {
          id: 'srv-1',
          title: 'Web dev',
          profile: { name: 'Web dev', executable: 'node', args: [], cwd: '.' },
          url: 'http://127.0.0.1:5173',
          seq: 1,
          output: 'ready\n',
          started: 300
        }
      ]
    })
    try {
      const sys = makeBrain(home)
      writeFileSync(
        join(sys, 'logs', 'transcript.jsonl'),
        JSON.stringify({
          step_index: 4,
          source: 'MODEL',
          type: 'RUN_COMMAND',
          status: 'RUNNING',
          created_at: '2026-12-20T05:21:18Z',
          command: 'npm run build',
          tool_summary: 'Build project'
        })
      )
      writeFileSync(join(sys, 'tasks', 'task-4.log'), 'compiling...\n')

      service.event({
        sessionId: SID,
        type: 'update',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call_dup',
          name: 'run_command',
          kind: 'execute',
          status: 'in_progress',
          title: 'npm run build',
          rawInput: { CommandLine: 'npm run build' }
        }
      })
      await new Promise((r) => setTimeout(r, 25))

      const snap = await service.list(SID)
      const buildItems = snap.running.filter((it) => it.command === 'npm run build')
      expect(buildItems).toHaveLength(1)
      expect(buildItems[0]).toMatchObject({
        source: 'brain',
        stepIndex: 4,
        title: 'Build project'
      })
      expect(snap.running.find((it) => it.id === 'desktop:child-1')).toMatchObject({
        source: 'desktop',
        status: 'running',
        title: 'Audit worker'
      })
      expect(snap.running.find((it) => it.id === 'desktop:' + SID)).toBeUndefined()
      expect(snap.running.find((it) => it.id === 'server:srv-1')).toMatchObject({
        source: 'server',
        kind: 'task',
        title: 'Web dev',
        subtitle: 'http://127.0.0.1:5173',
        status: 'running'
      })

      const brainDetail = await service.detail(SID, buildItems[0].id)
      expect(brainDetail?.log).toContain('compiling...')
      expect((await service.detail(SID, 'desktop:child-1'))?.log).toBe('audit output')
      expect((await service.detail(SID, 'server:srv-1'))?.log).toBe('ready\n')
    } finally {
      service.dispose()
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('starts watcher strictly on demand while running or watched and tears down when idle or switched', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-watch-'))
    const closeSpy = vi.fn()
    const watchSpy = vi.fn(() => ({ close: closeSpy, on: vi.fn() }))
    const service = new ActivityService({
      home,
      emit: () => {},
      pollIntervalMs: 1200,
      watchDir: watchSpy as never
    })
    try {
      makeBrain(home)
      const sid2 = SID.replace('5503', '7777')
      makeBrain(home, sid2)

      expect(service.activeWatchCount()).toBe(0)
      service.event({ sessionId: SID, type: 'host', event: { kind: 'turn_start', text: 'go' } })
      await new Promise((r) => setTimeout(r, 30))
      expect(service.activeWatchCount()).toBe(1)

      service.event({
        sessionId: SID,
        type: 'host',
        event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
      })
      expect(service.activeWatchCount()).toBe(0)
      expect(closeSpy).toHaveBeenCalledTimes(1)

      await service.watch(SID)
      expect(service.activeWatchCount()).toBe(1)
      await service.watch(sid2)
      expect(service.activeWatchCount()).toBe(1)
      expect(closeSpy).toHaveBeenCalledTimes(2)
      await service.watch(null)
      expect(service.activeWatchCount()).toBe(0)
      expect(closeSpy).toHaveBeenCalledTimes(3)
    } finally {
      service.dispose()
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('SessionManager.loadSession restores turn durations via turn_durations host event', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-mgr-home-'))
    const dir = mkdtempSync(join(tmpdir(), 'agy-mgr-'))
    const fake = resolve(__dirname, '../fixtures/fake-agy.mjs')
    const mcpScript = resolve(__dirname, '../../resources/agyhost-mcp.mjs')
    const sys = makeBrain(home)
    writeFileSync(
      join(sys, 'logs', 'transcript.jsonl'),
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T05:20:00Z'
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T05:20:12Z'
        }
      ]
        .map((x) => JSON.stringify(x))
        .join('\n')
    )
    const acp = AcpClient.spawn(process.execPath, [fake])
    await acp.initialize()
    const queue = new PromptQueue(join(dir, 'queue.json'))
    queue.load()
    const events: ManagerEvent[] = []
    const ref: { current?: SessionManager } = {}
    const bridge = new HostBridgeServer((k, t, a) => ref.current!.handleBridgeCall(k, t, a))
    await bridge.start()
    const manager = new SessionManager({
      home,
      acp,
      bridge,
      queue,
      nodeExecPath: process.execPath,
      mcpScriptPath: mcpScript
    })
    ref.current = manager
    manager.on('event', (e: ManagerEvent) => events.push(e))
    try {
      await manager.loadSession(SID, 'C:\\w')
      const durEvents = events.flatMap((e) =>
        e.type === 'host' && e.event.kind === 'turn_durations' ? [e.event] : []
      )
      expect(durEvents).toEqual([{ kind: 'turn_durations', durations: [12_000] }])

      let view = emptyView(SID)
      view = applyUpdate(view, {
        sessionUpdate: 'user_message_chunk',
        content: { type: 'text', text: 'hello' }
      })
      view = applyHostEvent(view, durEvents[0])
      expect(view.items[0]).toMatchObject({ type: 'user', text: 'hello', durationMs: 12_000 })
    } finally {
      manager.dispose()
      acp.dispose()
      await bridge.stop()
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('unifies native subagents, swarm workers without leaking worker IDs, and desktop parallel sessions while excluding native IDs from sidebar', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-sub-svc-'))
    const nativeId = 'c3333333-3333-3333-3333-333333333333'
    const swarmWorkerId = 'd4444444-4444-4444-4444-444444444444'
    const service = new ActivityService({
      home,
      emit: () => {},
      pollIntervalMs: 5000,
      workRuns: (id) => [
        {
          id: 'par-1',
          parent: id,
          title: 'Parallel Reviewer',
          prompt: 'Review auth module',
          output: 'Looks solid.',
          status: 'done',
          time: 1000,
          end: 4000
        }
      ]
    })
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      mkdirSync(join(sys, 'swarm'), { recursive: true })

      writeFileSync(
        join(sys, 'subagents', `${nativeId}.json`),
        JSON.stringify({
          conversationId: nativeId,
          subagentDescriptor: { typeName: 'research', role: 'Native Scout' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 2
        })
      )
      const nativeSys = makeBrain(home, nativeId)
      writeFileSync(
        join(nativeSys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 0,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: '2026-12-20T06:10:00Z',
            content: 'Inspect sidebar filtering'
          },
          {
            step_index: 1,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'RUNNING',
            created_at: '2026-12-20T06:10:02Z',
            model: 'flash_lite',
            tool_calls: [{ name: 'read_file', args: { Path: 'C:\\repo\\Sidebar.tsx' } }]
          }
        ]
          .map((r) => JSON.stringify(r))
          .join('\n')
      )

      writeFileSync(
        join(sys, 'swarm', 'members.json'),
        JSON.stringify({
          members: {
            coordinator: { role: 'coordinator', status: 'working', conversation_id: SID },
            qa: { role: 'verifier', status: 'working', conversation_id: swarmWorkerId },
            dup: { role: 'dup', status: 'working', conversation_id: nativeId }
          }
        })
      )
      const workerSys = makeBrain(home, swarmWorkerId)
      writeFileSync(
        join(workerSys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 0,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: '2026-12-20T06:10:05Z',
            content: 'Run QA sweep'
          },
          {
            step_index: 1,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: '2026-12-20T06:10:08Z',
            model: 'gemini-4-neon-medium',
            content: 'Checking edge cases now.'
          }
        ]
          .map((r) => JSON.stringify(r))
          .join('\n')
      )

      const snap = await service.list(SID)
      expect(snap.running).toHaveLength(2)
      expect(snap.running.find((it) => it.title === 'Native Scout')).toMatchObject({
        kind: 'subagent',
        source: 'brain',
        role: 'Native Scout',
        subagentType: 'research',
        model: 'Gemini Flash Lite',
        stepCount: 1,
        status: 'running'
      })
      const qaItem = snap.running.find((it) => it.swarmMember === 'qa')
      expect(qaItem).toMatchObject({
        kind: 'subagent',
        source: 'swarm',
        id: 'swarm:qa',
        role: 'verifier',
        model: 'Gemini Neon (Medium)',
        stepCount: 1,
        status: 'running'
      })
      // Must NOT expose worker conversation_id anywhere in snapshot or detail.
      expect(JSON.stringify(snap)).not.toContain(swarmWorkerId)

      const qaDetail = await service.detail(SID, 'swarm:qa')
      expect(qaDetail?.prompt).toBe('Run QA sweep')
      expect(qaDetail?.model).toBe('Gemini Neon (Medium)')
      expect(qaDetail?.steps).toEqual([{ kind: 'text', text: 'Checking edge cases now.' }])
      expect(JSON.stringify(qaDetail)).not.toContain(swarmWorkerId)

      const nativeDetail = await service.detail(SID, `subagent:${nativeId}`)
      expect(nativeDetail?.prompt).toBe('Inspect sidebar filtering')
      expect(nativeDetail?.steps?.[0]).toMatchObject({ kind: 'group', label: 'Read 1 file' })

      const desktopItem = snap.completed.find((it) => it.id === 'desktop:par-1')
      expect(desktopItem).toMatchObject({
        kind: 'subagent',
        source: 'desktop',
        status: 'completed',
        durationMs: 3000
      })
      const desktopDetail = await service.detail(SID, 'desktop:par-1')
      expect(desktopDetail?.prompt).toBe('Review auth module')
      expect(desktopDetail?.reply).toBe('Looks solid.')
      expect(desktopDetail?.log).toBe('Looks solid.')

      // Native subagent and swarm worker IDs never enter sidebar listSessions.
      const sidebar = classifySessions(
        [
          { sessionId: SID, cwd: 'C:\\work', title: 'Main' },
          { sessionId: nativeId, cwd: 'C:\\work', title: 'Native Scout' },
          { sessionId: swarmWorkerId, cwd: 'C:\\work', title: 'QA Worker' }
        ],
        {
          desktopIds: new Set(),
          ownIds: new Set([SID]),
          agyHome: 'C:\\agy-home'
        }
      )
      expect(sidebar.map((s) => s.sessionId)).toEqual([SID])
    } finally {
      service.dispose()
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('dismisses individual completed items, shrinks state on bulk clear, refuses clearing running items, and broadcasts changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-clear-'))
    const watermarkFile = join(dir, 'activity-watermarks.json')
    const broadcasts: HostBroadcast[] = []
    const service = new ActivityService({
      emit: (e) => broadcasts.push(e),
      clearFilePath: watermarkFile,
      workRuns: (id) => [
        {
          id: 'run-live',
          parent: id,
          title: 'Active worker',
          prompt: 'go',
          output: '',
          status: 'running',
          time: 1000
        },
        {
          id: 'done-old',
          parent: id,
          title: 'Older finished run',
          prompt: 'old',
          output: 'old ok',
          status: 'done',
          time: 2000,
          end: 3000
        },
        {
          id: 'done-new',
          parent: id,
          title: 'Newer finished run',
          prompt: 'new',
          output: 'new ok',
          status: 'done',
          time: 4000,
          end: 5000
        }
      ]
    })
    try {
      let snap = await service.list(SID)
      expect(snap.running.map((x) => x.id)).toEqual(['desktop:run-live'])
      expect(snap.completed.map((x) => x.id)).toEqual(['desktop:done-new', 'desktop:done-old'])

      // Running items can NEVER be cleared.
      snap = await service.clear(SID, 'desktop:run-live')
      expect(snap.running.map((x) => x.id)).toEqual(['desktop:run-live'])
      expect(snap.completed.map((x) => x.id)).toEqual(['desktop:done-new', 'desktop:done-old'])
      expect(existsSync(watermarkFile)).toBe(false)
      expect(broadcasts).toEqual([])

      // Single-item dismiss hides ONLY the newer item; older unrelated item stays visible.
      snap = await service.clear(SID, 'desktop:done-new')
      expect(snap.running.map((x) => x.id)).toEqual(['desktop:run-live'])
      expect(snap.completed.map((x) => x.id)).toEqual(['desktop:done-old'])
      expect(broadcasts).toEqual([{ type: 'activity', sessionId: SID }])

      const afterSingle = JSON.parse(readFileSync(watermarkFile, 'utf8'))
      expect(afterSingle.sessions[SID].dismissed).toEqual({ 'desktop:done-new': 5000 })

      // Bulk clear advances watermark to max completed timestamp and clears dismissed map.
      snap = await service.clear(SID)
      expect(snap.running.map((x) => x.id)).toEqual(['desktop:run-live'])
      expect(snap.completed).toEqual([])
      expect(broadcasts).toHaveLength(2)

      const afterBulk = JSON.parse(readFileSync(watermarkFile, 'utf8'))
      expect(afterBulk.sessions[SID].clearedBefore).toBe(5000)
      expect(afterBulk.sessions[SID].dismissed).toBeUndefined()
    } finally {
      service.dispose()
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('re-surfaces cleared idle SUBAGENT_STATE_ALIVE subagent on awakening, persists across restart, keeps brain files untouched, and protects unreadable watermark files', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-reawake-home-'))
    const dir = mkdtempSync(join(tmpdir(), 'agy-reawake-store-'))
    const watermarkFile = join(dir, 'activity-watermarks.json')
    const childId = 'e5555555-5555-5555-5555-555555555555'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      const descPath = join(sys, 'subagents', `${childId}.json`)
      writeFileSync(
        descPath,
        JSON.stringify({
          conversationId: childId,
          subagentDescriptor: { typeName: 'research', role: 'Awakening Scout' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 1
        })
      )
      const idleMsgPath = join(sys, 'messages', 'idle-1.json')
      writeFileSync(
        idleMsgPath,
        JSON.stringify({
          id: 'idle-1',
          recipient: SID,
          sender: 'system',
          timestamp: '2026-12-20T05:21:35.000Z',
          content: `Subagent ${childId} has gone idle. This was the subagent's most recent response: FIRST_REPLY`,
          sourceMetadata: { conversationId: childId, stepIndex: 1, rootConversationId: SID }
        })
      )
      const taskLogPath = join(sys, 'tasks', 'task-4.log')
      writeFileSync(taskLogPath, 'TASK_OUTPUT_RETAINED\n')
      const taskDonePath = join(sys, 'messages', 'task-4.json')
      writeFileSync(
        taskDonePath,
        JSON.stringify({
          id: 'task-4',
          recipient: SID,
          sender: `${SID}/task-4`,
          timestamp: '2026-12-20T05:21:30.000Z',
          content: `Task id "${SID}/task-4" finished with result:\nDuration: 5s\nCommand exited with code 0.`
        })
      )
      const beforeTaskLog = readFileSync(taskLogPath, 'utf8')
      const beforeTaskMtime = statSync(taskLogPath).mtimeMs
      const beforeDesc = readFileSync(descPath, 'utf8')
      const beforeIdle = readFileSync(idleMsgPath, 'utf8')

      const service1 = new ActivityService({
        home,
        clearFilePath: watermarkFile,
        emit: () => {},
        pollIntervalMs: 5000
      })
      let snap
      try {
        snap = await service1.list(SID)
        expect(snap.completed.map((x) => x.id)).toEqual([`subagent:${childId}`, 'brain:4'])

        // Bulk clear hides both completed task and idle subagent without touching brain/ files.
        snap = await service1.clear(SID)
        expect(snap.completed).toEqual([])
        expect(readFileSync(taskLogPath, 'utf8')).toBe(beforeTaskLog)
        expect(statSync(taskLogPath).mtimeMs).toBe(beforeTaskMtime)
        expect(readFileSync(descPath, 'utf8')).toBe(beforeDesc)
        expect(readFileSync(idleMsgPath, 'utf8')).toBe(beforeIdle)

        // Explicit detail() read still accesses read-only brain task log after clear.
        expect((await service1.detail(SID, 'brain:4'))?.log).toContain('TASK_OUTPUT_RETAINED')
      } finally {
        service1.dispose()
      }

      // Watermark persists across ActivityService restart.
      const service2 = new ActivityService({
        home,
        clearFilePath: watermarkFile,
        emit: () => {},
        pollIntervalMs: 5000
      })
      try {
        snap = await service2.list(SID)
        expect(snap.completed).toEqual([])

        // Re-awaken idle subagent with a newer child transcript step.
        const childSys = makeBrain(home, childId)
        writeFileSync(
          join(childSys, 'logs', 'transcript.jsonl'),
          [
            {
              step_index: 0,
              source: 'USER_EXPLICIT',
              type: 'USER_INPUT',
              status: 'DONE',
              created_at: '2026-12-20T05:21:31.000Z',
              content: 'Initial task'
            },
            {
              step_index: 1,
              source: 'MODEL',
              type: 'PLANNER_RESPONSE',
              status: 'DONE',
              created_at: '2026-12-20T05:21:34.000Z',
              content: 'FIRST_REPLY'
            },
            {
              step_index: 2,
              source: 'SYSTEM',
              type: 'SYSTEM_MESSAGE',
              status: 'DONE',
              created_at: '2026-12-20T05:22:10.000Z',
              content: 'Follow-up check'
            }
          ]
            .map((r) => JSON.stringify(r))
            .join('\n')
        )
        snap = await service2.list(SID)
        expect(snap.running.map((x) => x.id)).toEqual([`subagent:${childId}`])

        // When it goes idle again with a newer timestamp, it re-surfaces in completed automatically.
        writeFileSync(
          join(sys, 'messages', 'idle-2.json'),
          JSON.stringify({
            id: 'idle-2',
            recipient: SID,
            sender: 'system',
            timestamp: '2026-12-20T05:22:20.000Z',
            content: `Subagent ${childId} has gone idle. This was the subagent's most recent response: SECOND_REPLY`,
            sourceMetadata: { conversationId: childId, stepIndex: 2, rootConversationId: SID }
          })
        )
        snap = await service2.list(SID)
        expect(snap.running).toEqual([])
        expect(snap.completed.map((x) => x.id)).toEqual([`subagent:${childId}`])
        expect((await service2.detail(SID, `subagent:${childId}`))?.reply).toBe('SECOND_REPLY')
      } finally {
        service2.dispose()
      }

      // Bounded session cap (<= 100) and pruneSessions.
      const boundFile = join(dir, 'bounded.json')
      const boundStore = new ActivityClearStore(boundFile)
      for (let i = 0; i < 120; i++) {
        boundStore.clearAll(
          `s-${i}`,
          [
            {
              kind: 'task',
              source: 'acp',
              id: 'a',
              title: 't',
              status: 'completed',
              finishedAt: 100 + i,
              hasDetail: true
            }
          ],
          1000 + i
        )
      }
      const boundedDisk = JSON.parse(readFileSync(boundFile, 'utf8'))
      expect(Object.keys(boundedDisk.sessions)).toHaveLength(100)
      expect(boundedDisk.sessions['s-0']).toBeUndefined()
      expect(boundedDisk.sessions['s-119']).toBeDefined()
      expect(boundStore.pruneSessions(new Set(['s-119']))).toBe(99)
      expect(Object.keys(JSON.parse(readFileSync(boundFile, 'utf8')).sessions)).toEqual(['s-119'])

      // Unreadable watermark file must never be overwritten.
      const lockedFile = join(dir, 'locked.json')
      const writeSpy = vi.fn()
      const lockedStore = new ActivityClearStore(lockedFile, {
        existsSync: () => true,
        readFileSync: () => {
          const err = new Error('locked') as NodeJS.ErrnoException
          err.code = 'EBUSY'
          throw err
        },
        writeFileSync: writeSpy
      })
      expect(() =>
        lockedStore.clearAll(SID, [
          {
            kind: 'task',
            source: 'acp',
            id: 'a',
            title: 't',
            status: 'completed',
            finishedAt: 100,
            hasDetail: true
          }
        ])
      ).toThrow(/ACTIVITY_WATERMARK_UNREADABLE/)
      expect(writeSpy).not.toHaveBeenCalled()
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('Stage 3 brain-activity regressions: running status clears on DONE, newest >200 messages kept, mismatched conversationId rejected, ANSI stripped before masking, mask before slice, swarm keys deduped, UTF-8 tail aligned', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-s3-brain-'))
    const childId = '11111111-1111-1111-1111-111111111111'
    const mismatchFileId = '22222222-2222-2222-2222-222222222222'
    const mismatchTargetId = '33333333-3333-3333-3333-333333333333'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      mkdirSync(join(sys, 'swarm'), { recursive: true })

      // Child step 4 transitions RUNNING -> DONE so subagent becomes idle (not stuck running).
      writeFileSync(
        join(sys, 'subagents', `${childId}.json`),
        JSON.stringify({
          conversationId: childId,
          subagentDescriptor: { typeName: 'research', role: 'Clearing Scout' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 1
        })
      )
      // Mismatched descriptor conversationId vs filename UUID must be rejected.
      writeFileSync(
        join(sys, 'subagents', `${mismatchFileId}.json`),
        JSON.stringify({
          conversationId: mismatchTargetId,
          subagentDescriptor: { typeName: 'research', role: 'Spoofed' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 2
        })
      )
      const childSys = makeBrain(home, childId)
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 0,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: '2026-12-20T06:00:00Z',
            content: 'go'
          },
          {
            step_index: 4,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'RUNNING',
            created_at: '2026-12-20T06:00:01Z',
            content: 'working'
          },
          {
            step_index: 4,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: '2026-12-20T06:00:02Z',
            content: 'done'
          }
        ]
          .map((r) => JSON.stringify(r))
          .join('\n')
      )

      // Write 205 message files where the newest idle message sorts last alphabetically.
      for (let i = 0; i < 205; i++) {
        writeFileSync(
          join(sys, 'messages', `msg-${String(i).padStart(4, '0')}.json`),
          JSON.stringify({
            id: `m-${i}`,
            sender: 'system',
            timestamp: '2026-12-20T06:00:00Z',
            content: 'filler'
          })
        )
      }
      writeFileSync(
        join(sys, 'messages', 'zzz-idle.json'),
        JSON.stringify({
          id: 'idle-latest',
          sender: 'system',
          timestamp: '2026-12-20T06:00:10Z',
          content: `Subagent ${childId} has gone idle. This was the subagent's most recent response: CLEARED_OK`,
          sourceMetadata: { conversationId: childId, stepIndex: 4, rootConversationId: SID }
        })
      )

      // Swarm member names that collide after maskText must get distinct IDs.
      writeFileSync(
        join(sys, 'swarm', 'members.json'),
        JSON.stringify({
          members: {
            'worker?token=aaa': { role: 'w1', status: 'idle' },
            'worker?token=bbb': { role: 'w2', status: 'idle' }
          }
        })
      )

      // Task log with ANSI escape codes around secret + UTF-8 multi-byte tail truncation.
      writeFileSync(join(sys, 'tasks', 'task-11.log'), '\u001b[32mtoken=ansiSecretValue\u001b[0m\n')
      writeFileSync(join(sys, 'tasks', 'task-12.log'), '中文测试'.repeat(30_000))

      // Tool summary with secret right at the 200-char boundary must not leak secret tail.
      const pad = 'a'.repeat(190)
      writeFileSync(
        join(sys, 'logs', 'transcript.jsonl'),
        JSON.stringify({
          step_index: 11,
          source: 'MODEL',
          type: 'RUN_COMMAND',
          status: 'RUNNING',
          created_at: '2026-12-20T06:00:00Z',
          command: `${pad} token=boundarySecret999`,
          tool_calls: [
            {
              id: `tc-${'x'.repeat(300)}token=idSecret`,
              name: 'run_command',
              args: { CommandLine: 'echo ok' }
            }
          ]
        })
      )

      const subs = await readBrainSubagents(home, SID)
      expect(subs.find((s) => s.role === 'Spoofed')).toBeUndefined()
      expect(await readBrainSubagentDetail(home, SID, mismatchFileId)).toBeNull()
      const scout = subs.find((s) => s.role === 'Clearing Scout')
      expect(scout?.status).toBe('idle')
      expect(scout?.reply).toBe('CLEARED_OK')

      const swarmItems = subs.filter((s) => s.source === 'swarm')
      expect(swarmItems).toHaveLength(2)
      expect(new Set(swarmItems.map((s) => s.id)).size).toBe(2)

      const tasks = await readBrainTasks(home, SID)
      const t11 = tasks.find((t) => t.stepIndex === 11)
      expect(t11?.command).not.toContain('boundarySecret999')
      expect((t11?.toolCallId ?? '').length).toBeLessThanOrEqual(256)
      expect(t11?.toolCallId ?? '').not.toContain('idSecret')

      const log11 = await readBrainTaskLog(home, SID, 11)
      expect(log11.log).not.toContain('\u001b[')
      expect(log11.log).not.toContain('ansiSecretValue')

      const log12 = await readBrainTaskLog(home, SID, 12)
      expect(log12.truncated).toBe(true)
      expect(log12.log).not.toContain('\uFFFD')
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('ActivityClearStore hardens keys, enforces 1 MiB cap, handles corrupt backup rename failure, and dismisses timestamp-less items individually on bulk clear', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-s3-clear-'))
    try {
      const storeFile = join(dir, 'watermarks.json')
      const store = new ActivityClearStore(storeFile)
      const noTsA = {
        kind: 'task' as const,
        source: 'brain' as const,
        id: 'brain:1',
        title: 'no ts 1',
        status: 'completed' as const,
        hasDetail: true
      }
      const noTsB = { ...noTsA, id: 'brain:2', title: 'no ts 2' }

      // Reject empty, oversized, and prototype-pollution keys.
      expect(store.dismissItem(SID, '', [], [noTsA])).toBe(false)
      expect(store.dismissItem(SID, 'x'.repeat(257), [], [noTsA])).toBe(false)
      expect(store.dismissItem(SID, '__proto__', [], [{ ...noTsA, id: '__proto__' }])).toBe(false)
      expect(store.dismissItem(SID, 'constructor', [], [{ ...noTsA, id: 'constructor' }])).toBe(
        false
      )
      expect(store.dismissItem(SID, 'prototype', [], [{ ...noTsA, id: 'prototype' }])).toBe(false)
      expect(store.clearAll('__proto__', [noTsA])).toBe(false)

      // Bulk-clearing timestamp-less items does NOT set clearedBefore=1; future timestamp-less items stay visible.
      expect(store.clearAll(SID, [noTsA], 1000)).toBe(true)
      expect(store.filterCompleted(SID, [noTsA, noTsB]).map((x) => x.id)).toEqual(['brain:2'])
      const persisted = JSON.parse(readFileSync(storeFile, 'utf8'))
      expect(persisted.sessions[SID].clearedBefore).toBe(0)
      expect(persisted.sessions[SID].dismissed).toEqual({ 'brain:1': 0 })

      // Oversized file (> 1 MiB) is treated as unreadable without calling readFileSync.
      const readSpy = vi.fn()
      const writeSpy = vi.fn()
      const hugeStore = new ActivityClearStore(join(dir, 'huge.json'), {
        statSync: () => ({ size: 1024 * 1024 + 1 }),
        readFileSync: readSpy,
        writeFileSync: writeSpy
      })
      expect(readSpy).not.toHaveBeenCalled()
      expect(() => hugeStore.clearAll(SID, [noTsA])).toThrow('ACTIVITY_WATERMARK_UNREADABLE')
      expect(writeSpy).not.toHaveBeenCalled()

      // Failed corrupt-backup rename marks store unreadable so existing file is never overwritten.
      const corruptRenameStore = new ActivityClearStore(join(dir, 'corrupt.json'), {
        statSync: () => ({ size: 16 }),
        readFileSync: () => '{bad json',
        renameSync: () => {
          throw new Error('EBUSY')
        },
        writeFileSync: writeSpy
      })
      expect(() => corruptRenameStore.clearAll(SID, [noTsA])).toThrow(
        'ACTIVITY_WATERMARK_UNREADABLE'
      )
      expect(writeSpy).not.toHaveBeenCalled()

      // Strict sessions shape check rejects non-object sessions (e.g. string "oops").
      const badShapeFile = join(dir, 'bad-shape.json')
      writeFileSync(badShapeFile, JSON.stringify({ version: 1, sessions: 'oops' }))
      const badShapeStore = new ActivityClearStore(badShapeFile)
      expect(badShapeStore.filterCompleted(SID, [noTsA])).toEqual([noTsA])
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('Stage 3 ActivityService lifecycle, masking, dedup, empty itemId, fingerprint, and cap regressions', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-s3-svc-'))
    const closeSpy = vi.fn()
    const watchSpy = vi.fn(() => ({ close: closeSpy, on: vi.fn() }))
    const broadcasts: HostBroadcast[] = []
    let devUrl = 'http://admin:s3cr3t@127.0.0.1:5173/?token=urlSecret'
    let desktopOut = '\u001b[31mpassword=deskSecret\u001b[0m\n'
    const service = new ActivityService({
      home,
      emit: (e) => broadcasts.push(e),
      syncCommandDebounceMs: 50,
      pollIntervalMs: 1200,
      watchDir: watchSpy as never,
      workRuns: (id) => [
        {
          id: 'run-1',
          parent: id,
          title: 'Desk worker',
          prompt: 'hi',
          output: desktopOut,
          status: 'done',
          time: 100,
          end: 200
        }
      ],
      devServers: () => [
        {
          id: 'srv-1',
          title: 'Web',
          profile: { name: 'Web', executable: 'node', args: [], cwd: '.' },
          url: devUrl,
          seq: 1,
          output: '\u001b[32mtoken=srvSecret\u001b[0m\n',
          started: 300
        }
      ]
    })
    try {
      const sys = makeBrain(home)
      // turn_end must keep watching while Activity panel is open on that session.
      await service.watch(SID)
      expect(service.activeWatchCount()).toBe(1)
      service.event({ sessionId: SID, type: 'host', event: { kind: 'turn_start', text: 'go' } })
      service.event({
        sessionId: SID,
        type: 'host',
        event: { kind: 'turn_end', result: { stopReason: 'end_turn' } }
      })
      expect(service.activeWatchCount()).toBe(1)
      expect(closeSpy).not.toHaveBeenCalled()

      // Non-UUID session must not create a polling timer when sysDir is null and not running.
      await service.watch('not-a-uuid')
      expect(service.activeWatchCount()).toBe(0)
      await service.watch(SID)
      expect(service.activeWatchCount()).toBe(1)

      // Server URL masked, ANSI stripped before masking on desktop/server/ACP logs.
      const snap = await service.list(SID)
      const srvItem = snap.running.find((x) => x.id === 'server:srv-1')
      expect(srvItem?.subtitle).not.toContain('s3cr3t')
      expect(srvItem?.subtitle).not.toContain('urlSecret')
      expect((await service.detail(SID, 'desktop:run-1'))?.log).not.toContain('\u001b[')
      expect((await service.detail(SID, 'desktop:run-1'))?.log).not.toContain('deskSecret')
      expect((await service.detail(SID, 'server:srv-1'))?.log).not.toContain('\u001b[')
      expect((await service.detail(SID, 'server:srv-1'))?.log).not.toContain('srvSecret')

      // list() must not silently advance lastFingerprint without broadcasting.
      broadcasts.length = 0
      desktopOut = 'changed output'
      devUrl = 'http://127.0.0.1:5174'
      await service.list(SID)
      service.notifyChange(SID)
      expect(broadcasts).toEqual([{ type: 'activity', sessionId: SID }])

      // clear(SID, '') must NOT fall through to clearAll().
      const beforeEmptyClear = await service.list(SID)
      expect(beforeEmptyClear.completed.map((x) => x.id)).toContain('desktop:run-1')
      const afterEmptyClear = await service.clear(SID, '')
      expect(afterEmptyClear.completed.map((x) => x.id)).toContain('desktop:run-1')

      // Completed ACP command deduplicates against completed brain task by normalized command when toolCallId differs.
      vi.useFakeTimers()
      try {
        writeFileSync(
          join(sys, 'messages', 'done-task.json'),
          JSON.stringify({
            id: 'done-1',
            sender: `${SID}/task-20`,
            timestamp: '2026-12-20T06:00:10Z',
            content: `Task id "${SID}/task-20" finished with result:\nDuration: 3s\nCommand exited with code 0.`,
            sourceMetadata: {
              tool: {
                stepIndex: 20,
                toolCall: {
                  name: 'run_command',
                  argumentsJson: JSON.stringify({ CommandLine: 'npm   run   verify' })
                }
              }
            }
          })
        )
        service.event({
          sessionId: SID,
          type: 'update',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'acp-dup-done',
            name: 'run_command',
            kind: 'execute',
            status: 'in_progress',
            title: 'Verify',
            rawInput: { CommandLine: 'npm run verify' }
          }
        })
        vi.advanceTimersByTime(60)
        service.event({
          sessionId: SID,
          type: 'update',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'acp-dup-done',
            status: 'completed',
            rawOutput: { output: '\u001b[33mtoken=acpSecret\u001b[0m\n', exit_code: 0 }
          }
        })
        const dedupSnap = await service.list(SID)
        const verifyItems = dedupSnap.completed.filter(
          (x) => (x.command ?? '').replace(/\s+/g, ' ') === 'npm run verify'
        )
        expect(verifyItems).toHaveLength(1)
        expect(verifyItems[0].source).toBe('brain')

        // Cap completed ACP records per session at 50 and verify ANSI+mask on ACP detail.
        for (let i = 0; i < 60; i++) {
          const id = `cap-${i}`
          service.event({
            sessionId: SID,
            type: 'update',
            update: {
              sessionUpdate: 'tool_call',
              toolCallId: id,
              name: 'run_command',
              kind: 'execute',
              status: 'in_progress',
              title: `cmd ${i}`,
              rawInput: { CommandLine: `echo ${i}` }
            }
          })
          vi.advanceTimersByTime(60)
          service.event({
            sessionId: SID,
            type: 'update',
            update: {
              sessionUpdate: 'tool_call_update',
              toolCallId: id,
              status: 'completed',
              rawOutput: { output: `\u001b[32mtoken=capSecret${i}\u001b[0m\n`, exit_code: 0 }
            }
          })
        }
        const capSnap = await service.list(SID)
        const acpCompleted = capSnap.completed.filter((x) => x.source === 'acp')
        expect(acpCompleted).toHaveLength(50)
        const lastDetail = await service.detail(SID, 'acp:cap-59')
        expect(lastDetail?.log).not.toContain('\u001b[')
        expect(lastDetail?.log).not.toContain('capSecret59')

        // resetAgent cancels pending ACP debounce timers and finalizes promoted commands as failed.
        broadcasts.length = 0
        service.event({
          sessionId: SID,
          type: 'host',
          event: { kind: 'turn_start', text: 'run' }
        })
        service.event({
          sessionId: SID,
          type: 'update',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'pending-before-restart',
            name: 'run_command',
            kind: 'execute',
            status: 'in_progress',
            title: 'never fires'
          }
        })
        service.resetAgent()
        vi.advanceTimersByTime(200)
        const afterReset = await service.list(SID)
        expect(
          afterReset.running.find((x) => x.id === 'acp:pending-before-restart')
        ).toBeUndefined()

        // forgetSession clears pending debounce timers, caches, and stops watcher.
        service.event({
          sessionId: SID,
          type: 'update',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'pending-before-forget',
            name: 'run_command',
            kind: 'execute',
            status: 'in_progress',
            title: 'forgotten'
          }
        })
        broadcasts.length = 0
        service.forgetSession(SID)
        vi.advanceTimersByTime(200)
        expect(service.activeWatchCount()).toBe(0)
        expect(broadcasts).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    } finally {
      service.dispose()
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })
})

describe('Real agy 1.6.1 lifecycle regressions', () => {
  test('child backgrounded GENERIC RUNNING row clears only when its task-finished SYSTEM_MESSAGE arrives', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-bg-child-'))
    const childId = '10101010-1010-1010-1010-101010101010'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      writeFileSync(
        join(sys, 'subagents', `${childId}.json`),
        JSON.stringify({
          conversationId: childId,
          subagentDescriptor: { typeName: 'merger', role: 'BG Merger' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 1
        })
      )
      const childSys = makeBrain(home, childId)
      const rows = [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T09:55:00Z',
          content: 'Merge and test'
        },
        {
          step_index: 15,
          source: 'MODEL',
          type: 'GENERIC',
          status: 'RUNNING',
          created_at: '2026-12-20T09:55:38Z',
          content: `Created At: 2026-12-20T01:55:38-08:00\nTool is running as a background task with task id: ${childId}/task-15\nTask logs are available.`
        },
        {
          step_index: 16,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T09:55:57Z',
          content: 'Waiting for background task.'
        }
      ]
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        rows.map((r) => JSON.stringify(r)).join('\n')
      )

      // Still waiting on task-15 even though interim PLANNER_RESPONSE is DONE with no tool_calls.
      let subs = await readBrainSubagents(home, SID)
      expect(subs.find((s) => s.role === 'BG Merger')?.status).toBe('running')

      // task-15 completes and child finishes on PLANNER_RESPONSE DONE (no tool_calls, no idle msg).
      rows.push(
        {
          step_index: 17,
          source: 'SYSTEM',
          type: 'SYSTEM_MESSAGE',
          status: 'DONE',
          created_at: '2026-12-20T09:56:21Z',
          content: `Task id "${childId}/task-15" finished with result:\nCommand exited with code 0.`
        },
        {
          step_index: 18,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T09:56:31Z',
          content: 'Merge complete.'
        }
      )
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        rows.map((r) => JSON.stringify(r)).join('\n')
      )
      subs = await readBrainSubagents(home, SID)
      expect(subs.find((s) => s.role === 'BG Merger')?.status).toBe('idle')
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('send_message report settles finished subagent with reply while mid-work send_message stays running', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-sendmsg-'))
    const doneChild = '20202020-2020-2020-2020-202020202020'
    const busyChild = '30303030-3030-3030-3030-303030303030'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      for (const [id, role, step] of [
        [doneChild, 'Done Reporter', 1],
        [busyChild, 'Busy Reporter', 2]
      ] as const) {
        writeFileSync(
          join(sys, 'subagents', `${id}.json`),
          JSON.stringify({
            conversationId: id,
            subagentDescriptor: { typeName: 'research', role },
            state: 'SUBAGENT_STATE_ALIVE',
            spawnStepIndex: step
          })
        )
        writeFileSync(
          join(sys, 'messages', `report-${step}.json`),
          JSON.stringify({
            id: `report-${step}`,
            recipient: SID,
            sender: id,
            timestamp: '2026-12-20T10:15:00Z',
            content: `${role} final report`,
            sourceMetadata: { tool: { conversationId: id, stepIndex: 5, name: 'send_message' } }
          })
        )
      }

      const doneSys = makeBrain(home, doneChild)
      writeFileSync(
        join(doneSys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 0,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: '2026-12-20T10:10:00Z',
            content: 'Report findings'
          },
          {
            step_index: 6,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: '2026-12-20T10:15:05Z',
            content: 'Sent summary.'
          }
        ]
          .map((r) => JSON.stringify(r))
          .join('\n')
      )

      const busySys = makeBrain(home, busyChild)
      writeFileSync(
        join(busySys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 0,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: '2026-12-20T10:10:00Z',
            content: 'Keep working after reporting'
          },
          {
            step_index: 6,
            source: 'MODEL',
            type: 'PLANNER_RESPONSE',
            status: 'DONE',
            created_at: '2026-12-20T10:15:10Z',
            tool_calls: [{ name: 'read_file', args: { Path: 'C:\\repo\\next.ts' } }]
          }
        ]
          .map((r) => JSON.stringify(r))
          .join('\n')
      )

      const subs = await readBrainSubagents(home, SID)
      const done = subs.find((s) => s.role === 'Done Reporter')
      expect(done?.status).toBe('idle')
      expect(done?.reply).toBe('Done Reporter final report')
      const detail = await readBrainSubagentDetail(home, SID, doneChild)
      expect(detail?.reply).toBe('Done Reporter final report')
      expect(subs.find((s) => s.role === 'Busy Reporter')?.status).toBe('running')
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('subagent system error notice marks failed until reawakened and completed', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-suberr-'))
    const childId = '40404040-4040-4040-4040-404040404040'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      writeFileSync(
        join(sys, 'subagents', `${childId}.json`),
        JSON.stringify({
          conversationId: childId,
          subagentDescriptor: { typeName: 'implementer', role: 'Quota Worker' },
          state: 'SUBAGENT_STATE_ALIVE',
          spawnStepIndex: 1
        })
      )
      writeFileSync(
        join(sys, 'messages', 'err-1.json'),
        JSON.stringify({
          id: 'err-1',
          recipient: SID,
          sender: 'system',
          timestamp: '2026-12-20T06:42:30Z',
          content: `The subagent Quota Worker (implementer) with id "${childId}" encountered an error and has either stopped or failed execution: RESOURCE_EXHAUSTED (code 429).`
        })
      )
      const childSys = makeBrain(home, childId)
      const rows = [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-20T06:40:00Z',
          content: 'Implement ticket'
        }
      ]
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        rows.map((r) => JSON.stringify(r)).join('\n')
      )

      let subs = await readBrainSubagents(home, SID)
      const failed = subs.find((s) => s.role === 'Quota Worker')
      expect(failed?.status).toBe('failed')
      expect(failed?.reply).toContain('RESOURCE_EXHAUSTED')

      // Re-awaken after quota reset: in-progress step returns status to running.
      rows.push({
        step_index: 1,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: '2026-12-20T09:50:00Z',
        content: 'Continue'
      })
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        rows.map((r) => JSON.stringify(r)).join('\n')
      )
      subs = await readBrainSubagents(home, SID)
      expect(subs.find((s) => s.role === 'Quota Worker')?.status).toBe('running')

      // Completes cleanly after re-awakening.
      rows.push({
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-20T09:54:00Z',
        content: 'Done after retry.'
      })
      writeFileSync(
        join(childSys, 'logs', 'transcript.jsonl'),
        rows.map((r) => JSON.stringify(r)).join('\n')
      )
      subs = await readBrainSubagents(home, SID)
      expect(subs.find((s) => s.role === 'Quota Worker')?.status).toBe('idle')
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('system stop-all notice stops pre-restart subagents, tasks, and swarm workers without overwriting prior finishedAt or post-restart items', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-stopall-'))
    const priorDoneId = '50505050-5050-5050-5050-505050505050'
    const preHungId = '60606060-6060-6060-6060-606060606060'
    const postNewId = '70707070-7070-7070-7070-707070707070'
    const swarmOldId = '80808080-8080-8080-8080-808080808080'
    try {
      const sys = makeBrain(home)
      mkdirSync(join(sys, 'subagents'), { recursive: true })
      mkdirSync(join(sys, 'swarm'), { recursive: true })
      const stopAt = '2026-12-20T15:58:00.000Z'
      const stopAtMs = Date.parse(stopAt)
      const priorDoneMs = Date.parse('2026-12-20T10:00:00.000Z')

      for (const [id, role] of [
        [priorDoneId, 'Prior Done'],
        [preHungId, 'Pre Hung'],
        [postNewId, 'Post Restart']
      ] as const) {
        writeFileSync(
          join(sys, 'subagents', `${id}.json`),
          JSON.stringify({
            conversationId: id,
            subagentDescriptor: { typeName: 'research', role },
            state: 'SUBAGENT_STATE_ALIVE',
            spawnStepIndex: 1
          })
        )
      }
      writeFileSync(
        join(sys, 'messages', 'idle-prior.json'),
        JSON.stringify({
          id: 'idle-prior',
          recipient: SID,
          sender: 'system',
          timestamp: '2026-12-20T10:00:00.000Z',
          content: `Subagent ${priorDoneId} has gone idle. This was the subagent's most recent response: EARLY_DONE`,
          sourceMetadata: { conversationId: priorDoneId, stepIndex: 1 }
        })
      )
      writeFileSync(
        join(sys, 'messages', 'stop-all.json'),
        JSON.stringify({
          id: 'stop-all',
          recipient: SID,
          sender: 'system',
          timestamp: stopAt,
          content:
            '[Notice] All your subagents and background tasks have been stopped due to server restart.'
        })
      )

      const priorSys = makeBrain(home, priorDoneId)
      writeFileSync(
        join(priorSys, 'logs', 'transcript.jsonl'),
        JSON.stringify({
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-20T09:59:55Z',
          content: 'EARLY_DONE'
        })
      )
      const hungSys = makeBrain(home, preHungId)
      writeFileSync(
        join(hungSys, 'logs', 'transcript.jsonl'),
        JSON.stringify({
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'RUNNING',
          created_at: '2026-12-20T15:00:00Z',
          tool_calls: [{ name: 'read_file', args: { Path: 'a.ts' } }]
        })
      )
      const postSys = makeBrain(home, postNewId)
      writeFileSync(
        join(postSys, 'logs', 'transcript.jsonl'),
        JSON.stringify({
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'RUNNING',
          created_at: '2026-12-20T16:02:00Z',
          tool_calls: [{ name: 'read_file', args: { Path: 'b.ts' } }]
        })
      )

      writeFileSync(
        join(sys, 'swarm', 'members.json'),
        JSON.stringify({
          members: {
            oldWorker: { role: 'qa', status: 'working', conversation_id: swarmOldId }
          }
        })
      )
      const swarmSys = makeBrain(home, swarmOldId)
      writeFileSync(
        join(swarmSys, 'logs', 'transcript.jsonl'),
        JSON.stringify({
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'RUNNING',
          created_at: '2026-12-20T15:30:00Z',
          content: 'checking'
        })
      )

      // Pre-restart unfinished task and post-restart running task.
      writeFileSync(
        join(sys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 20,
            source: 'MODEL',
            type: 'RUN_COMMAND',
            status: 'RUNNING',
            created_at: '2026-12-20T15:20:00Z',
            command: 'old task'
          },
          {
            step_index: 21,
            source: 'MODEL',
            type: 'RUN_COMMAND',
            status: 'RUNNING',
            created_at: '2026-12-20T16:02:00Z',
            command: 'new task'
          }
        ]
          .map((r) => JSON.stringify(r))
          .join('\n')
      )

      const subs = await readBrainSubagents(home, SID)
      const prior = subs.find((s) => s.role === 'Prior Done')
      expect(prior?.status).toBe('idle')
      expect(prior?.finishedAt).toBe(priorDoneMs)
      expect(subs.find((s) => s.role === 'Pre Hung')?.status).toBe('idle')
      expect(subs.find((s) => s.role === 'Post Restart')?.status).toBe('running')
      expect(subs.find((s) => s.swarmMember === 'oldWorker')?.status).toBe('idle')

      const tasks = await readBrainTasks(home, SID)
      const oldTask = tasks.find((t) => t.stepIndex === 20)
      expect(oldTask?.status).toBe('failed')
      expect(oldTask?.finishedAt).toBe(stopAtMs)
      expect(tasks.find((t) => t.stepIndex === 21)?.status).toBe('running')
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  test('readBrainTasks falls back to transcript SYSTEM_MESSAGE when messages dir rolled past MAX_MESSAGES', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agy-task-fallback-'))
    try {
      const sys = makeBrain(home)
      for (let i = 0; i < 205; i++) {
        writeFileSync(
          join(sys, 'messages', `filler-${String(i).padStart(4, '0')}.json`),
          JSON.stringify({
            id: `f-${i}`,
            sender: 'system',
            timestamp: '2026-12-20T16:00:00Z',
            content: 'filler'
          })
        )
      }
      writeFileSync(
        join(sys, 'logs', 'transcript.jsonl'),
        [
          {
            step_index: 50,
            source: 'MODEL',
            type: 'RUN_COMMAND',
            status: 'RUNNING',
            created_at: '2026-12-20T11:00:00Z',
            command: 'npm test'
          },
          {
            step_index: 51,
            source: 'SYSTEM',
            type: 'SYSTEM_MESSAGE',
            status: 'DONE',
            created_at: '2026-12-20T11:01:30Z',
            content: `Task id "${SID}/task-50" finished with result:\nDuration: 90s\nCommand exited with code 0.`
          }
        ]
          .map((r) => JSON.stringify(r))
          .join('\n')
      )

      const tasks = await readBrainTasks(home, SID)
      expect(tasks).toHaveLength(1)
      expect(tasks[0]).toMatchObject({
        stepIndex: 50,
        status: 'completed',
        exitCode: 0,
        durationMs: 90_000
      })
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  })
})
