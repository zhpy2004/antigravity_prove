import { wordDiff } from '../../src/shared/word-diff'

const changedText = (parts: { text: string; changed: boolean }[]): string[] =>
  parts.filter((p) => p.changed).map((p) => p.text)

describe('wordDiff', () => {
  it('marks only the differing token', () => {
    const r = wordDiff('const b = 2', 'const b = 3')
    expect(changedText(r.a)).toEqual(['2'])
    expect(changedText(r.b)).toEqual(['3'])
    expect(r.a.map((p) => p.text).join('')).toBe('const b = 2')
    expect(r.b.map((p) => p.text).join('')).toBe('const b = 3')
  })

  it('marks nothing for identical strings', () => {
    const r = wordDiff('same line', 'same line')
    expect(changedText(r.a)).toEqual([])
    expect(changedText(r.b)).toEqual([])
  })

  it('marks everything when one side is empty', () => {
    const r = wordDiff('', 'new text')
    expect(r.a).toEqual([])
    expect(r.b).toEqual([{ text: 'new text', changed: true }])
    const r2 = wordDiff('old', '')
    expect(r2.a).toEqual([{ text: 'old', changed: true }])
    expect(r2.b).toEqual([])
  })

  it('marks whole lines changed past 500 characters', () => {
    const long = 'x '.repeat(300)
    const r = wordDiff(long, long + 'y')
    expect(r.a).toEqual([{ text: long, changed: true }])
    expect(r.b).toEqual([{ text: long + 'y', changed: true }])
  })
})
