import { describe, expect, it } from 'vitest'
import { worktreeSlug } from '../../src/shared/slug'

const rand = (): string => 'a1b2'
const now = new Date(2026, 10, 28)

describe('worktreeSlug', () => {
  it('cuts to 30 chars and appends the suffix', () => {
    expect(worktreeSlug('Fix the login button on Windows!', rand, now)).toBe(
      'fix-the-login-button-on-window-a1b2'
    )
  })
  it('trims a trailing dash left by the cut', () => {
    // 29 chars + '-' lands on char 30
    const s = worktreeSlug('aaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbb', rand, now)
    expect(s).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaa-a1b2')
  })
  it('falls back to session-MMDD for non-English text', () => {
    expect(worktreeSlug('修一下登录按钮', rand, now)).toBe('session-1128-a1b2')
  })
  it('drops punctuation', () => {
    expect(worktreeSlug('v2 API: add /users', rand, now)).toBe('v2-api-add-users-a1b2')
  })
})
