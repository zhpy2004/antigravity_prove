import { parseUnifiedDiff } from '../../src/shared/diff-parse'
import {
  lineSelection,
  reanchor,
  serializeComments,
  splitReviewComments,
  withComments
} from '../../src/shared/review-comments'
import type { DiffFile, ReviewComment } from '../../src/shared/git-types'

function rc(over: Partial<ReviewComment>): ReviewComment {
  return {
    id: 'x',
    path: 'a.ts',
    startLine: 1,
    endLine: 1,
    side: 'new',
    kind: 'addition',
    code: 'x',
    body: 'b',
    ...over
  }
}

function fileOf(lines: string[], start = 1): DiffFile {
  const n = lines.length
  const patch = [
    'diff --git a/a.ts b/a.ts',
    'index 1111111..2222222 100644',
    '--- a/a.ts',
    '+++ b/a.ts',
    `@@ -${start},${n} +${start},${n} @@`,
    ...lines.map((l) => ` ${l}`)
  ].join('\n')
  return parseUnifiedDiff(patch)[0]
}

describe('serializeComments', () => {
  it('serializes grouped by file and sorted by line', () => {
    const out = serializeComments([
      rc({ path: 'src/b.ts', startLine: 5, endLine: 5, code: 'five', body: 'second b' }),
      rc({
        path: 'src/diff.ts',
        startLine: 13,
        endLine: 14,
        code: 'const b = 3\nconst c = 4',
        body: '这里为什么改成 3？'
      }),
      rc({ path: 'src/b.ts', startLine: 2, endLine: 2, code: 'two', body: 'first b' })
    ])
    expect(out).toBe(
      [
        '<review-comments>',
        '<file path="src/b.ts">',
        '<comment lines="2" side="new" kind="addition">',
        '<code>',
        'two',
        '</code>',
        'first b',
        '</comment>',
        '<comment lines="5" side="new" kind="addition">',
        '<code>',
        'five',
        '</code>',
        'second b',
        '</comment>',
        '</file>',
        '<file path="src/diff.ts">',
        '<comment lines="13-14" side="new" kind="addition">',
        '<code>',
        'const b = 3',
        'const c = 4',
        '</code>',
        '这里为什么改成 3？',
        '</comment>',
        '</file>',
        '</review-comments>'
      ].join('\n')
    )
  })

  it('returns empty string for no comments', () => {
    expect(serializeComments([])).toBe('')
  })
})

describe('withComments / splitReviewComments', () => {
  it('escapes and restores', () => {
    const c = rc({
      path: 'a&b/<x>"q".ts',
      code: 'if (a < b && c > d) </code>',
      body: 'use </comment> & </file> & </review-comments> &amp; here'
    })
    const out = serializeComments([c])
    expect(out.split('</code>').length).toBe(2)
    expect(out).toContain('path="a&amp;b/&lt;x&gt;&quot;q&quot;.ts"')
    const parsed = splitReviewComments(withComments([c], 'hi'))
    expect(parsed).not.toBeNull()
    const { id: _id, ...expected } = c
    void _id
    expect(parsed!.comments).toEqual([expected])
    expect(parsed!.rest).toBe('hi')
  })

  it('round trip with CRLF', () => {
    const cs = [
      rc({ path: 'a.ts', startLine: 3, endLine: 4, code: 'l1\nl2', body: 'line one\nline two' }),
      rc({ path: 'b.ts', side: 'old', kind: 'deletion', code: 'gone', body: 'why' })
    ]
    const lf = withComments(cs, 'text\nmore')
    const a = splitReviewComments(lf)!
    const b = splitReviewComments(lf.replace(/\n/g, '\r\n'))!
    expect(b.comments).toEqual(a.comments)
    expect(b.rest).toBe('text\nmore')
    expect(a.comments.map((c) => c.side)).toEqual(['new', 'old'])
    expect(a.comments[0].endLine).toBe(4)
    expect(a.comments[1].endLine).toBe(1)
  })

  it('handles empty body and empty text', () => {
    const c = rc({ body: '', code: '' })
    const p = splitReviewComments(withComments([c], ''))!
    expect(p.comments[0].body).toBe('')
    expect(p.comments[0].code).toBe('')
    expect(p.rest).toBe('')
  })

  it('tolerates trailing spaces/tabs on tag lines', () => {
    const c = rc({ code: 'a\nb', body: 'hi' })
    const noisy = withComments([c], 'rest').replace(/(<[^>\n]+>)\n/g, '$1 \t\n')
    const p = splitReviewComments(noisy)!
    expect(p).not.toBeNull()
    expect(p.comments[0]).toMatchObject({ code: 'a\nb', body: 'hi', path: 'a.ts' })
    expect(p.rest).toBe('rest')
  })

  it('withComments passes text through when there are no comments', () => {
    expect(withComments([], 'hi')).toBe('hi')
  })

  it('returns null for plain text and malformed blocks', () => {
    expect(splitReviewComments('hello')).toBeNull()
    expect(splitReviewComments(' \n<review-comments>\n</review-comments>')).toBeNull()
    const ok = serializeComments([rc({})])
    expect(splitReviewComments(ok.replace('</review-comments>', ''))).toBeNull()
    expect(splitReviewComments(ok.replace('</comment>', ''))).toBeNull()
    expect(splitReviewComments(ok.replace('side="new"', 'side="x"'))).toBeNull()
  })
})

describe('lineSelection', () => {
  const file = parseUnifiedDiff(
    [
      'diff --git a/a.ts b/a.ts',
      'index 1111111..2222222 100644',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -10,4 +10,4 @@',
      ' ctx',
      '-old1',
      '-old2',
      '+new1',
      ' tail',
      '@@ -40,1 +40,2 @@',
      ' far',
      '+added'
    ].join('\n')
  )[0]
  const L = file.hunks.flatMap((h) => h.lines)

  it('addition -> new side, newNo', () => {
    const r = lineSelection(file, L[3], L[3])
    expect(r).toEqual({ startLine: 11, endLine: 11, side: 'new', kind: 'addition', code: 'new1' })
  })

  it('only deletions -> old side, oldNo', () => {
    const r = lineSelection(file, L[2], L[1])
    expect(r).toEqual({
      startLine: 11,
      endLine: 12,
      side: 'old',
      kind: 'deletion',
      code: 'old1\nold2'
    })
  })

  it('context start spanning additions -> context, joined code', () => {
    const r = lineSelection(file, L[3], L[0])
    expect(r.kind).toBe('context')
    expect(r.side).toBe('new')
    expect(r.startLine).toBe(10)
    expect(r.endLine).toBe(11)
    expect(r.code).toBe('ctx\nold1\nold2\nnew1')
  })

  it('mixed deletion + addition keeps both in code', () => {
    const r = lineSelection(file, L[2], L[3])
    expect(r).toEqual({
      startLine: 11,
      endLine: 11,
      side: 'new',
      kind: 'deletion',
      code: 'old2\nnew1'
    })
  })

  it('spans hunks in display order', () => {
    const r = lineSelection(file, L[4], L[6])
    expect(r.startLine).toBe(12)
    expect(r.endLine).toBe(41)
    expect(r.code).toBe('tail\nfar\nadded')
  })
})

describe('reanchor', () => {
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)
  const c = rc({
    startLine: 10,
    endLine: 11,
    side: 'new',
    kind: 'context',
    code: 'line 10\nline 11'
  })

  it('unchanged position returns as is', () => {
    expect(reanchor(c, [fileOf(lines)])).toEqual(c)
  })

  it('snippet moved down 5 lines gets new numbers and clears outdated', () => {
    const moved = [...Array.from({ length: 5 }, (_, i) => `ins ${i}`), ...lines]
    const r = reanchor({ ...c, outdated: true }, [fileOf(moved)])
    expect(r.startLine).toBe(15)
    expect(r.endLine).toBe(16)
    expect(r.outdated).toBeUndefined()
  })

  it('moved 25 lines -> outdated, numbers kept', () => {
    const moved = [...Array.from({ length: 25 }, (_, i) => `ins ${i}`), ...lines]
    const r = reanchor(c, [fileOf(moved)])
    expect(r.outdated).toBe(true)
    expect(r.startLine).toBe(10)
    expect(r.endLine).toBe(11)
  })

  it('missing file or changed code -> outdated', () => {
    expect(reanchor(c, [])).toMatchObject({ outdated: true, startLine: 10 })
    const changed = lines.map((l) => (l === 'line 10' ? 'edited' : l))
    expect(reanchor(c, [fileOf(changed)]).outdated).toBe(true)
  })

  it('cross-hunk comment reanchors in place', () => {
    const f = parseUnifiedDiff(
      [
        'diff --git a/a.ts b/a.ts',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -10,2 +10,2 @@',
        ' keep',
        ' tail',
        '@@ -40,1 +40,2 @@',
        ' far',
        '+added'
      ].join('\n')
    )
    const all = f[0].hunks.flatMap((h) => h.lines)
    const sel = lineSelection(f[0], all[1], all[3])
    const cm = rc({ ...sel })
    expect(sel).toMatchObject({ startLine: 11, endLine: 41 })
    expect(reanchor(cm, f)).toEqual(cm)
  })

  describe('mixed selection', () => {
    const build = (pad: number): DiffFile =>
      parseUnifiedDiff(
        [
          'diff --git a/a.ts b/a.ts',
          '--- a/a.ts',
          '+++ b/a.ts',
          `@@ -1,${pad + 2} +1,${pad + 2} @@`,
          ...Array.from({ length: pad }, (_, i) => ` pad ${i}`),
          '-old',
          '+new',
          ' end'
        ].join('\n')
      )[0]
    const sel = (f: DiffFile): ReviewComment => {
      const l = f.hunks[0].lines
      return rc({ ...lineSelection(f, l[l.length - 3], l[l.length - 2]) })
    }

    it('code holds both lines and reanchors in place', () => {
      const f = build(3)
      const cm = sel(f)
      expect(cm.code).toBe('old\nnew')
      expect(reanchor(cm, [f])).toEqual(cm)
    })

    it('moved by 5 lines reanchors', () => {
      const cm = sel(build(3))
      const r = reanchor(cm, [build(8)])
      expect(r.startLine).toBe(cm.startLine + 5)
      expect(r.outdated).toBeUndefined()
    })
  })

  it('nearest of several matches wins', () => {
    const dup = ['dup', 'x', 'x', 'x', 'dup', 'x', 'x', 'x', 'dup']
    const d = rc({ startLine: 4, endLine: 4, code: 'dup' })
    expect(reanchor(d, [fileOf(dup)]).startLine).toBe(5)
  })
})
