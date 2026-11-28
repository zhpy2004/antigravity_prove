import { parseUnifiedDiff } from '../../src/shared/diff-parse'

const FOUR_FILES = [
  'diff --git a/src/mod.ts b/src/mod.ts',
  'index 1111111..2222222 100644',
  '--- a/src/mod.ts',
  '+++ b/src/mod.ts',
  '@@ -1,2 +1,2 @@',
  ' keep',
  '-old',
  '+new',
  'diff --git a/src/added.ts b/src/added.ts',
  'new file mode 100644',
  'index 0000000..3333333',
  '--- /dev/null',
  '+++ b/src/added.ts',
  '@@ -0,0 +1,2 @@',
  '+one',
  '+two',
  'diff --git a/src/gone.ts b/src/gone.ts',
  'deleted file mode 100644',
  'index 4444444..0000000',
  '--- a/src/gone.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-bye',
  'diff --git a/src/before.ts b/src/after.ts',
  'similarity index 90%',
  'rename from src/before.ts',
  'rename to src/after.ts',
  'index 5555555..6666666 100644',
  '--- a/src/before.ts',
  '+++ b/src/after.ts',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  ''
].join('\n')

describe('parseUnifiedDiff', () => {
  it('parses modified, added, deleted and renamed files', () => {
    const files = parseUnifiedDiff(FOUR_FILES)
    expect(files.map((f) => f.status)).toEqual(['M', 'A', 'D', 'R'])
    expect(files.map((f) => f.path)).toEqual([
      'src/mod.ts',
      'src/added.ts',
      'src/gone.ts',
      'src/after.ts'
    ])
    expect(files[3].oldPath).toBe('src/before.ts')
    expect(files[0].oldPath).toBeUndefined()
    expect(files[1]).toMatchObject({ additions: 2, deletions: 0 })
    expect(files[2]).toMatchObject({ additions: 0, deletions: 1 })
  })

  it('parses a rename without content changes', () => {
    const patch = [
      'diff --git a/old name.txt b/new name.txt',
      'similarity index 100%',
      'rename from old name.txt',
      'rename to new name.txt',
      ''
    ].join('\n')
    const [f] = parseUnifiedDiff(patch)
    expect(f).toMatchObject({
      status: 'R',
      path: 'new name.txt',
      oldPath: 'old name.txt',
      hunks: [],
      binary: false
    })
  })

  it('numbers lines', () => {
    const patch = [
      'diff --git a/f.ts b/f.ts',
      '--- a/f.ts',
      '+++ b/f.ts',
      '@@ -10,3 +10,4 @@ function x() {',
      ' ctx',
      '-removed',
      '+added1',
      '+added2',
      ' tail',
      ''
    ].join('\n')
    const [f] = parseUnifiedDiff(patch)
    const h = f.hunks[0]
    expect(h).toMatchObject({ oldStart: 10, oldLines: 3, newStart: 10, newLines: 4 })
    expect(h.header).toBe('@@ -10,3 +10,4 @@ function x() {')
    expect(h.lines[0]).toEqual({ kind: 'ctx', text: 'ctx', oldNo: 10, newNo: 10 })
    expect(h.lines[1]).toEqual({ kind: 'del', text: 'removed', oldNo: 11 })
    expect(h.lines[2]).toEqual({ kind: 'add', text: 'added1', newNo: 11 })
    expect(h.lines[3]).toEqual({ kind: 'add', text: 'added2', newNo: 12 })
    expect(h.lines[4]).toEqual({ kind: 'ctx', text: 'tail', oldNo: 12, newNo: 13 })
    expect(f.additions).toBe(2)
    expect(f.deletions).toBe(1)
  })

  it('handles CRLF and no-newline markers', () => {
    const patch = [
      'diff --git a/f.txt b/f.txt',
      '--- a/f.txt',
      '+++ b/f.txt',
      '@@ -1 +1 @@',
      '-old\r',
      '\\ No newline at end of file',
      '+new\r',
      '\\ No newline at end of file',
      ''
    ].join('\n')
    const [f] = parseUnifiedDiff(patch)
    const lines = f.hunks[0].lines
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ kind: 'del', text: 'old', noNewline: true })
    expect(lines[1]).toMatchObject({ kind: 'add', text: 'new', noNewline: true })
    expect(JSON.stringify(lines)).not.toContain('\\r')
  })

  it('parses quoted and non-ASCII paths', () => {
    const quoted = String.raw`diff --git "a/docs/\350\256\276 x.md" "b/docs/\350\256\276 x.md"`
    const p1 = [
      quoted,
      '--- "a/docs/\\350\\256\\276 x.md"',
      '+++ "b/docs/\\350\\256\\276 x.md"',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      ''
    ].join('\n')
    expect(parseUnifiedDiff(p1)[0].path).toBe('docs/设 x.md')
    const p2 = [
      'diff --git a/docs/设计 稿.md b/docs/设计 稿.md',
      '--- a/docs/设计 稿.md',
      '+++ b/docs/设计 稿.md',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      ''
    ].join('\n')
    expect(parseUnifiedDiff(p2)[0].path).toBe('docs/设计 稿.md')
  })

  it('marks binary files', () => {
    const patch = [
      'diff --git a/x.png b/x.png',
      'index 1..2 100644',
      'Binary files a/x.png and b/x.png differ',
      ''
    ].join('\n')
    const [f] = parseUnifiedDiff(patch)
    expect(f).toMatchObject({ path: 'x.png', binary: true, hunks: [], status: 'M' })
  })

  it('parses a submodule entry', () => {
    const patch = [
      'diff --git a/vendor/lib b/vendor/lib',
      'index abc..def 160000',
      '--- a/vendor/lib',
      '+++ b/vendor/lib',
      '@@ -1 +1 @@',
      '-Subproject commit abc1234',
      '+Subproject commit def5678',
      ''
    ].join('\n')
    const [f] = parseUnifiedDiff(patch)
    expect(f).toMatchObject({ submodule: true, additions: 1, deletions: 1 })
  })

  it('reports patchBytes as the UTF-8 size of each file section', () => {
    const files = parseUnifiedDiff(FOUR_FILES)
    const sections = FOUR_FILES.split(/^(?=diff --git )/m)
    expect(files.map((f) => f.patchBytes)).toEqual(
      sections.map((s) => Buffer.byteLength(s, 'utf8'))
    )
    const cn = [
      'diff --git a/中.md b/中.md',
      '--- a/中.md',
      '+++ b/中.md',
      '@@ -1 +1 @@',
      '-甲',
      '+乙',
      ''
    ].join('\n')
    expect(parseUnifiedDiff(cn)[0].patchBytes).toBe(Buffer.byteLength(cn, 'utf8'))
  })

  it('returns an empty list for an empty patch', () => {
    expect(parseUnifiedDiff('')).toEqual([])
  })
})
