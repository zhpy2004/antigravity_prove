import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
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
})
