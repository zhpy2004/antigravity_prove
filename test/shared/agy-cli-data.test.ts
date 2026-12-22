import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  groupForModel,
  groupStatus,
  parseConfig,
  parseCredits,
  parseResetIn,
  parseSkills,
  parseUsage
} from '../../src/shared/agy-cli-data'

const fx = (name: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../fixtures/agy-cli', name), 'utf8'))

const usage = parseUsage(fx('usage.json').command.data)!

test('parseUsage: groups, model lists and buckets from the real /usage output', () => {
  expect(usage.description).toMatch(/weekly limit and a 5-hour limit/)
  expect(usage.groups).toHaveLength(2)
  const [gemini, other] = usage.groups
  expect(gemini.name).toBe('Gemini Models')
  expect(gemini.models).toEqual(['Gemini 4 Hydrogen', 'Gemini 3.8 Flash'])
  expect(gemini.buckets).toEqual([
    expect.objectContaining({
      id: 'gemini-weekly',
      window: 'weekly',
      remaining: 0,
      resetAt: '2026-12-03T10:47:47Z'
    })
  ])
  expect(gemini.buckets[0].description).toMatch(/hit your weekly limit/)
  expect(other.models).toEqual(['Claude Sonnet 4.6', 'Claude Opus 4.6', 'GPT-OSS 120B'])
  expect(other.buckets.map((b) => [b.id, b.remaining, b.resetAt])).toEqual([
    ['3p-weekly', 1, null],
    ['3p-5h', 1, null]
  ])
})

test('parseUsage rejects shapes it does not know', () => {
  expect(parseUsage({})).toBeNull()
  expect(parseUsage(null)).toBeNull()
  expect(parseUsage({ groups: 'x' })).toBeNull()
})

test('parseCredits and parseConfig', () => {
  expect(parseCredits(fx('credits.json').command.data)).toEqual({
    remaining: 0,
    upgradeUri: 'https://antigravity.google/g1-upgrade'
  })
  expect(parseCredits({})).toBeNull()
  expect(parseConfig(fx('config.json').command.data)?.toolPermission).toBe('request-review')
  expect(parseConfig({})).toBeNull()
})

test('parseSkills splits the tab-separated response into name and description', () => {
  const skills = parseSkills(fx('skills.json').response)
  expect(skills[0].name).toBe('agent-reach')
  expect(skills[0].description.length).toBeGreaterThan(10)
  expect(skills.every((s) => s.name && !s.name.includes('\t'))).toBe(true)
  expect(parseSkills('')).toEqual([])
})

test('groupForModel matches the display name without the bracketed level, never guesses', () => {
  expect(groupForModel(usage.groups, 'Claude Sonnet 4.6 (Thinking)')?.name).toBe(
    'Claude and GPT models'
  )
  expect(groupForModel(usage.groups, 'Gemini 3.8 Flash')?.name).toBe('Gemini Models')
  expect(groupForModel(usage.groups, 'GPT-OSS 120B (Medium)')?.name).toBe('Claude and GPT models')
  expect(groupForModel(usage.groups, 'gemini 4 hydrogen')?.name).toBe('Gemini Models')
  expect(groupForModel(usage.groups, 'Unknown Model')).toBeUndefined()
  expect(groupForModel(usage.groups, undefined)).toBeUndefined()
})

test('exact model names take priority over names without a parenthesized suffix', () => {
  const groups = [
    { name: 'Generic', models: ['Orchestrator'], buckets: [] },
    { name: 'Gemini', models: ['Orchestrator (Neon)'], buckets: [] }
  ]
  expect(groupForModel(groups, ' orchestrator (NEON) ')).toBe(groups[1])
  expect(groupForModel(groups, 'Orchestrator (Neon) (High)')).toBe(groups[1])
})

test('parseResetIn reads "Resets in 147h10m53s" from a quota error', () => {
  expect(parseResetIn('Individual quota reached. … Resets in 147h10m53s.', 1_000)).toBe(
    1_000 + (147 * 3600 + 10 * 60 + 53) * 1000
  )
  expect(parseResetIn('Resets in 5m2s', 0)).toBe((5 * 60 + 2) * 1000)
  expect(parseResetIn('no reset here', 0)).toBeNull()
})

test('groupStatus picks the tightest bucket', () => {
  expect(groupStatus(usage.groups[0])).toEqual({ remaining: 0, resetAt: '2026-12-03T10:47:47Z' })
  expect(groupStatus(usage.groups[1])).toEqual({ remaining: 1, resetAt: null })
})

test('skill records preserve every entry and its metadata even when descriptions contain blank lines', () => {
  const f = fx('skills.json')
  const skills = parseSkills(f.response, f.command.data)
  expect(skills.map((s) => s.name)).toEqual(
    f.command.data.skills.map((s: { name: string }) => s.name)
  )
  expect(skills[0]).toMatchObject({
    builtin: false,
    modelInvocable: true,
    path: f.command.data.skills[0].path
  })
  expect(skills.at(-1)).toMatchObject({ builtin: true, modelInvocable: false })
  expect(parseSkills('stale', { skills: [] })).toEqual([])
  expect(parseSkills(f.response)).toHaveLength(8)
  expect(parseSkills('one\tfirst\r\ncontinued\r\n\r\ntwo\tsecond')).toEqual([
    { name: 'one', description: 'first\ncontinued' },
    { name: 'two', description: 'second' }
  ])
})
