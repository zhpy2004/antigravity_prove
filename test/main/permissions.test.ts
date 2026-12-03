import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  AUTO_ALLOW_TOOLS,
  outcomeFor,
  permissionKey,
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

test('plugin tools on the agyhost server are auto-allowed, other MCP servers still ask', () => {
  expect(routePermission(req('mcp_agyhost_fake_note'), new Set())).toEqual({
    action: 'auto',
    outcome: { outcome: { outcome: 'selected', optionId: 'allow' } }
  })
  expect(routePermission(req('mcp_other_x'), new Set())).toEqual({ action: 'ask' })
  expect(routePermission(req('mcp_agyhostile_x'), new Set())).toEqual({ action: 'ask' })
  expect(routePermission(req('agyhost_fake_note'), new Set())).toEqual({ action: 'ask' })
})

test('write_file asks with an empty allowlist, auto-allows when allowlisted', () => {
  expect(routePermission(PERM, new Set())).toEqual({ action: 'ask' })
  expect(routePermission(PERM, new Set(['write_file']))).toMatchObject({ action: 'auto' })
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
