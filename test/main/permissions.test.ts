import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  AUTO_ALLOW_TOOLS,
  outcomeFor,
  permissionKey,
  rememberable,
  routePermission
} from '../../src/main/permissions'
import type { RequestPermissionParams } from '../../src/shared/types'

const PERM: RequestPermissionParams = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/permission-write.json'), 'utf8')
)
const OPTIONS = PERM.options
const req = (
  name: string,
  extra: Partial<RequestPermissionParams['toolCall']> = {},
  options = OPTIONS
): RequestPermissionParams => ({
  sessionId: 's',
  toolCall: { toolCallId: 't', name, ...extra },
  options
})

test('the three agyhost tools are auto-allowed with the allow_once option id', () => {
  expect([...AUTO_ALLOW_TOOLS].sort()).toEqual([
    'mcp_agyhost_ask_choices',
    'mcp_agyhost_update_plan',
    'mcp_agyhost_wrap_up'
  ])
  const d = routePermission(req('mcp_agyhost_update_plan'), new Set())
  expect(d).toEqual({
    action: 'auto',
    outcome: { outcome: { outcome: 'selected', optionId: 'allow' } }
  })
})

test('only tools a running plugin registered are auto-allowed on the agyhost server', () => {
  const isPluginTool = (t: string): boolean => t === 'fake_note'
  expect(routePermission(req('mcp_agyhost_fake_note'), new Set(), false, isPluginTool)).toEqual({
    action: 'auto',
    outcome: { outcome: { outcome: 'selected', optionId: 'allow' } }
  })
  // Same prefix, but no plugin registered it (e.g. a user MCP server named agyhost_*): ask.
  expect(routePermission(req('mcp_agyhost_other_x'), new Set(), false, isPluginTool)).toEqual({
    action: 'ask'
  })
  expect(routePermission(req('mcp_agyhost_fake_note'), new Set())).toEqual({ action: 'ask' })
  expect(routePermission(req('mcp_other_x'), new Set(), false, isPluginTool)).toEqual({
    action: 'ask'
  })
  expect(routePermission(req('mcp_agyhostile_x'), new Set(), false, () => true)).toEqual({
    action: 'ask'
  })
  expect(routePermission(req('fake_note'), new Set(), false, () => true)).toEqual({ action: 'ask' })
  expect(routePermission(req('agyhost_fake_note'), new Set(), false, () => true)).toEqual({
    action: 'ask'
  })
})

test('the plugin check only sees the name after the agyhost prefix', () => {
  const seen: string[] = []
  routePermission(req('mcp_agyhost_fake_note'), new Set(), false, (t) => (seen.push(t), false))
  expect(seen).toEqual(['fake_note'])
})

/** The recorded request wrote into agy's folder under ~/.gemini (sensitive): move it into a project. */
function inProject(p: RequestPermissionParams): RequestPermissionParams {
  const raw = JSON.stringify(p).replace(
    /C:(\\\\|\/)Users\1demo\1\.gemini\1antigravity\1brain/g,
    'E:$1proj'
  )
  expect(raw).not.toContain('.gemini')
  return JSON.parse(raw)
}

test('write_file asks with an empty allowlist, auto-allows when allowlisted', () => {
  const p = inProject(PERM)
  expect(routePermission(p, new Set())).toEqual({ action: 'ask' })
  expect(routePermission(p, new Set(['write_file']))).toMatchObject({ action: 'auto' })
})

test('execute tools are keyed by the first word of the command', () => {
  const p = req('run_command', { kind: 'execute', args: { CommandLine: '  NPM test --watch' } })
  expect(permissionKey(p.toolCall)).toBe('run_command:npm')
  expect(routePermission(p, new Set(['run_command:git']))).toEqual({ action: 'ask' })
  expect(routePermission(p, new Set(['run_command:npm']))).toMatchObject({ action: 'auto' })
  // the bare tool name must not allow every command
  expect(routePermission(p, new Set(['run_command']))).toEqual({ action: 'ask' })
})

test('execute key falls back to rawInput when args is missing', () => {
  expect(
    permissionKey({
      toolCallId: 't',
      name: 'run_command',
      kind: 'execute',
      rawInput: { CommandLine: 'git status' }
    })
  ).toBe('run_command:git')
})

test('outcomeFor maps allow / deny / cancelled', () => {
  expect(outcomeFor(PERM, 'allow')).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
  expect(outcomeFor(PERM, 'deny')).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })
  expect(outcomeFor(PERM, 'cancelled')).toEqual({ outcome: { outcome: 'cancelled' } })
})

test('never auto-allows when the request has no allow_once option', () => {
  const noAllow = [{ optionId: 'deny', name: 'Deny', kind: 'reject_once' as const }]
  expect(routePermission(req('mcp_agyhost_wrap_up', {}, noAllow), new Set())).toEqual({
    action: 'ask'
  })
  expect(routePermission(req('write_file', {}, noAllow), new Set(['write_file']))).toEqual({
    action: 'ask'
  })
})

describe('sensitive paths (agy 1.5.24 asks for .env, .git, .vscode, ~/.gemini every time)', () => {
  const edit = (path: string): RequestPermissionParams =>
    req('edit_file', { kind: 'edit', args: { TargetFile: path } })

  test('an allowlisted tool still asks when it touches a sensitive path', () => {
    const allow = new Set(['edit_file'])
    expect(
      routePermission(edit('E:\\proj\\src\\a.ts'), allow, false, undefined, 'E:\\proj')
    ).toMatchObject({
      action: 'auto'
    })
    for (const p of ['.env', 'E:/proj/.GIT/config', '.\\.vscode\\settings.json', '~/.gemini/x'])
      expect(routePermission(edit(p), allow, false, undefined, 'E:\\proj')).toEqual({
        action: 'ask'
      })
  })

  test('an allowlisted command still asks when its words name a sensitive path', () => {
    const p = req('run_command', { kind: 'execute', args: { CommandLine: 'cat .env' } })
    expect(routePermission(p, new Set(['run_command:cat']), false, undefined, 'E:\\proj')).toEqual({
      action: 'ask'
    })
  })

  test('the recorded write into ~/.gemini is not session-allowable', () => {
    expect(routePermission(PERM, new Set(['write_file']))).toEqual({ action: 'ask' })
    expect(rememberable(PERM.toolCall, null)).toBe(false)
  })

  test('rememberable is false for sensitive paths, true otherwise', () => {
    expect(rememberable(edit('E:\\proj\\src\\a.ts').toolCall, 'E:\\proj')).toBe(true)
    expect(rememberable(edit('.env').toolCall, 'E:\\proj')).toBe(false)
    expect(rememberable(edit('a.txt').toolCall, 'E:\\proj\\.git')).toBe(false)
  })

  test('full access still allows sensitive paths', () => {
    expect(routePermission(edit('.env'), new Set(), true, undefined, 'E:\\proj')).toMatchObject({
      action: 'auto'
    })
  })

  test('host UI tools stay auto-allowed whatever their arguments say', () => {
    const plan = req('mcp_agyhost_update_plan', { args: { Path: '.env' } })
    expect(routePermission(plan, new Set(), false, undefined, 'E:\\proj')).toMatchObject({
      action: 'auto'
    })
  })
})

describe('external MCP permissions', () => {
  test('a remembered bare name cannot authorize a new destination, even for execute tools', () => {
    for (const kind of ['other', 'execute'] as const) {
      const p = req('mcp_demo_open', {
        kind,
        args: { url: 'https://b.invalid/', CommandLine: 'open file' }
      })
      expect(rememberable(p.toolCall, null)).toBe(false)
      expect(routePermission(p, new Set([permissionKey(p.toolCall)]))).toEqual({ action: 'ask' })
    }
  })
  test('an unnamed tool cannot inherit a remembered title', () => {
    const p = req('', { title: 'write_file' })
    delete p.toolCall.name
    expect(routePermission(p, new Set(['write_file']))).toEqual({ action: 'ask' })
  })
  test('sensitive paths inside nested objects and arrays are one-off', () => {
    for (const input of [
      { payload: { path: '.env' } },
      { operations: [{ file: 'C:/project/.git/config' }] }
    ]) {
      expect(rememberable(req('edit_file', { rawInput: input }).toolCall, null)).toBe(false)
    }
  })
})
