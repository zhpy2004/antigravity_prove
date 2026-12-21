import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  groupForModel,
  groupStatus,
  mergeAcpQuotaIntoUsage,
  parseAcpUsageMarkdown,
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

describe('parseAcpUsageMarkdown and mergeAcpQuotaIntoUsage', () => {
  const baseData = fx('usage.json').command.data

  test('parses only the ### Quota section with local wall-clock timestamps, unambiguous offsets, and relative countdowns', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0)
    const md = [
      '### Plan',
      '- **Pro**',
      '### Quota',
      '- **Gemini Models**',
      '  - Weekly Limit Remaining: 58% (resets 2026-12-27 00:53 CST)',
      '  - Five Hour Limit Remaining: 100%',
      '- **Claude and GPT models**',
      '  - Weekly Limit Remaining: 75% (resets 2026-12-27 00:53:45 UTC)',
      '  - Five Hour Limit Remaining: 40% (resets in 3d 3h 59m)',
      '### Credits',
      '- **Bonus**: ignored 0%'
    ].join('\n')

    const parsed = parseAcpUsageMarkdown(md, now)
    expect(parsed).not.toBeNull()
    expect(parsed).toHaveLength(2)

    // Ambiguous CST must be interpreted as local wall-clock time, never US-Central via Date.parse.
    const expectedLocalMs = new Date(2026, 11, 27, 0, 53, 0).getTime()
    expect(parsed![0]).toEqual({
      name: 'Gemini Models',
      buckets: [
        { name: 'Weekly Limit Remaining', remainingPct: 58, resetAtMs: expectedLocalMs },
        { name: 'Five Hour Limit Remaining', remainingPct: 100, resetAtMs: null }
      ]
    })
    expect(parsed![1]).toEqual({
      name: 'Claude and GPT models',
      buckets: [
        {
          name: 'Weekly Limit Remaining',
          remainingPct: 75,
          resetAtMs: Date.UTC(2026, 11, 27, 0, 53, 45)
        },
        {
          name: 'Five Hour Limit Remaining',
          remainingPct: 40,
          resetAtMs: now + ((3 * 24 + 3) * 60 + 59) * 60_000
        }
      ]
    })

    // Explicit numeric offset is applied directly.
    const offsetParsed = parseAcpUsageMarkdown(
      '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 10% (resets 2026-12-27 08:53 +08:00)',
      now
    )
    expect(offsetParsed![0].buckets[0].resetAtMs).toBe(Date.UTC(2026, 11, 27, 0, 53, 0))

    // Explicit GMT/UTC offsets (including +/-HH:MM and bare hours) are parsed as UTC offsets.
    const gmtPlus8 = parseAcpUsageMarkdown(
      '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 10% (resets 2026-12-27 08:53 GMT+8)',
      now
    )
    expect(gmtPlus8![0].buckets[0].resetAtMs).toBe(Date.UTC(2026, 11, 27, 0, 53, 0))
    const utcPlus0800 = parseAcpUsageMarkdown(
      '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 10% (resets 2026-12-27 08:53 UTC+08:00)',
      now
    )
    expect(utcPlus0800![0].buckets[0].resetAtMs).toBe(Date.UTC(2026, 11, 27, 0, 53, 0))
    const gmtMinusHalf = parseAcpUsageMarkdown(
      '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 10% (resets 2026-12-27 03:23 GMT-05:30)',
      now
    )
    expect(gmtMinusHalf![0].buckets[0].resetAtMs).toBe(Date.UTC(2026, 11, 27, 8, 53, 0))
  })

  test('returns null for missing quota section, non-percentage/unavailable lines, or out-of-range percentages', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0)
    expect(parseAcpUsageMarkdown('### Plan\n- **Pro**', now)).toBeNull()
    expect(parseAcpUsageMarkdown('### Quota\n', now)).toBeNull()
    expect(
      parseAcpUsageMarkdown(
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: Quota info unavailable',
        now
      )
    ).toBeNull()
    expect(
      parseAcpUsageMarkdown(
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 5 remaining',
        now
      )
    ).toBeNull()
    expect(
      parseAcpUsageMarkdown('### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 120%', now)
    ).toBeNull()
    expect(
      parseAcpUsageMarkdown(
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 50% (resets 2026-02-30 12:00 UTC)',
        now
      )
    ).toBeNull()
  })

  test('merges updated percentages, preserves base UTC reset_time within ±90s, clears resetAt at 100% with no reset string, and never mutates base', () => {
    const baseUtc = '2026-12-03T10:47:47Z'
    const baseMs = Date.parse(baseUtc)
    const localMatch = new Date(baseMs - 47_000) // within ±90s of baseUtc
    const pad = (n: number): string => String(n).padStart(2, '0')
    const localStr = `${localMatch.getFullYear()}-${pad(localMatch.getMonth() + 1)}-${pad(localMatch.getDate())} ${pad(localMatch.getHours())}:${pad(localMatch.getMinutes())}`

    const baseCopy = structuredClone(baseData)
    baseCopy.groups[1].buckets[1].remaining_fraction = 0.4
    baseCopy.groups[1].buckets[1].reset_time = '2026-12-03T08:00:00Z'
    const snapshotBefore = structuredClone(baseCopy)

    const md = [
      '### Quota',
      '- **Gemini Models**',
      `  - Weekly Limit Remaining: 58% (resets ${localStr} CST)`,
      '- **Claude and GPT models**',
      '  - Weekly Limit Remaining: 80% (resets 2026-12-10 12:00:15 UTC)',
      '  - Five Hour Limit Remaining: 100%'
    ].join('\n')

    const merged = mergeAcpQuotaIntoUsage(baseCopy, md, baseMs)
    expect(merged.ok).toBe(true)
    if (!merged.ok) return
    expect(baseCopy).toEqual(snapshotBefore)

    const usageMerged = parseUsage(merged.data)!
    expect(usageMerged.groups[0].models).toEqual(['Gemini 4 Hydrogen', 'Gemini 3.8 Flash'])
    expect(usageMerged.groups[0].buckets[0]).toMatchObject({
      remaining: 0.58,
      resetAt: baseUtc
    })
    expect(usageMerged.groups[1].models).toEqual([
      'Claude Sonnet 4.6',
      'Claude Opus 4.6',
      'GPT-OSS 120B'
    ])
    expect(usageMerged.groups[1].buckets[0]).toMatchObject({
      remaining: 0.8,
      resetAt: '2026-12-10T12:00:15.000Z'
    })
    expect(usageMerged.groups[1].buckets[1]).toMatchObject({
      remaining: 1,
      resetAt: null
    })
    expect(merged.text).toContain(
      'Gemini Models\tWeekly Limit Remaining\t58%\t2026-12-03T10:47:47Z'
    )
    expect(merged.text).toContain('Claude and GPT models\tFive Hour Limit Remaining\t100%\t')
  })

  test('detects unseen groups, unseen buckets, missing base, and unparseable markdown', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0)
    expect(
      mergeAcpQuotaIntoUsage(
        null,
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 50%',
        now
      )
    ).toEqual({ ok: false, reason: 'unseen-group' })

    expect(
      mergeAcpQuotaIntoUsage(
        baseData,
        '### Quota\n- **Brand New Models**\n  - Weekly Limit Remaining: 50%',
        now
      )
    ).toEqual({ ok: false, reason: 'unseen-group' })

    expect(
      mergeAcpQuotaIntoUsage(
        baseData,
        '### Quota\n- **Gemini Models**\n  - Monthly Limit Remaining: 50%',
        now
      )
    ).toEqual({ ok: false, reason: 'unseen-group' })

    expect(mergeAcpQuotaIntoUsage(baseData, '### Quota\nQuota info unavailable', now)).toEqual({
      ok: false,
      reason: 'unparsed'
    })

    // Omitting an existing group from ACP /usage falls back instead of keeping stale group data.
    expect(
      mergeAcpQuotaIntoUsage(
        baseData,
        '### Quota\n- **Gemini Models**\n  - Weekly Limit Remaining: 50%',
        now
      )
    ).toEqual({ ok: false, reason: 'unseen-group' })
  })
})
