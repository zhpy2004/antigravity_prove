import { describe, expect, it } from 'vitest'
import { findPrUrls, isGhPrCreate, prCreatedTags } from '../../src/shared/agent-actions'

describe('findPrUrls', () => {
  it('finds the URL in real gh pr create output wrapped by agy', () => {
    const out =
      'Created At: 2026-11-28T10:00:00Z\nCompleted At: 2026-11-28T10:00:03Z\nCommand exited with code 0.\n\nCommand output:\nCreating pull request for feat into main in o/r\n\nhttps://github.com/o/r/pull/12\n'
    expect(findPrUrls(out)).toEqual([
      { url: 'https://github.com/o/r/pull/12', owner: 'o', repo: 'r', number: 12 }
    ])
  })
  it('ignores files views and issues, and dedupes', () => {
    expect(
      findPrUrls('https://github.com/o/r/pull/12/files https://github.com/o/r/issues/3')
    ).toEqual([])
    expect(
      findPrUrls('https://github.com/o/r/pull/5 and https://github.com/o/r/pull/5.')
    ).toHaveLength(1)
  })
})

describe('prCreatedTags', () => {
  it('extracts a PR URL', () => {
    expect(prCreatedTags('done\n<pr-created>https://github.com/o/r/pull/7</pr-created>\n')).toEqual(
      ['https://github.com/o/r/pull/7']
    )
  })
  it('ignores tags that do not hold a GitHub PR URL', () => {
    expect(prCreatedTags('<pr-created>https://evil.example/o/r/pull/7</pr-created>')).toEqual([])
    expect(prCreatedTags('<pr-created>see https://github.com/o/r/pull/7</pr-created>')).toEqual([])
  })
})

describe('isGhPrCreate', () => {
  it('matches real invocations', () => {
    expect(isGhPrCreate('gh pr create --draft --base main')).toBe(true)
    expect(isGhPrCreate('cd x && gh pr create')).toBe(true)
  })
  it('rejects other gh commands and quoted mentions', () => {
    expect(isGhPrCreate('gh pr view')).toBe(false)
    expect(isGhPrCreate('echo "gh pr create"')).toBe(false)
    expect(isGhPrCreate("echo 'gh pr create'")).toBe(false)
  })
})
