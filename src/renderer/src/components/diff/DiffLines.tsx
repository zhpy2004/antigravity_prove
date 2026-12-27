import { Fragment, memo, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { DiffFile, DiffLine, ReviewComment } from '../../../../shared/git-types'
import { lineSelection } from '../../../../shared/review-comments'
import type { WordPart } from '../../../../shared/word-diff'
import { CodeInkContext, fileLanguage, type Painter } from '../../code-ink-context'
import { rangeLabel, requestSubmitComments, type CommentActions } from '../../comments-store'
import { useI18n } from '../../i18n'
import { CommentBox, CommentCard } from './CommentBox'
import { splitRows, wordParts } from './diff-rows'

const MARK = { add: '+', del: '-', ctx: ' ' } as const

type Selection = ReturnType<typeof lineSelection>
type Item = { kind: 'comment'; comment: ReviewComment } | { kind: 'draft'; sel: Selection }
/** What the lines need to write, edit and send comments. */
export type LineActions = Pick<CommentActions, 'add' | 'update' | 'remove'> & { sessionId: string }

interface Gesture {
  down(line: DiffLine): void
  up(line: DiffLine): void
  plus(line: DiffLine): void
}

interface SideInk {
  paint: Painter
  ranges: Map<DiffLine, [number, number]>
}

function paintSide(
  lines: DiffLine[],
  language: string,
  tokenize: (text: string, language: string) => Painter
): SideInk {
  const ranges = new Map<DiffLine, [number, number]>()
  const chunks: string[] = []
  let offset = 0
  for (const line of lines) {
    ranges.set(line, [offset, offset + line.text.length])
    chunks.push(line.text)
    offset += line.text.length + 1
  }
  return { paint: tokenize(chunks.join('\n'), language), ranges }
}

function Text({
  line,
  ink,
  parts
}: {
  line: DiffLine
  ink: SideInk
  parts?: WordPart[]
}): React.JSX.Element {
  const range = ink.ranges.get(line)
  let content: React.ReactNode
  if (!range) {
    content = parts
      ? parts.map((p, i) => (p.changed ? <mark key={i}>{p.text}</mark> : p.text))
      : line.text
  } else if (!parts) {
    content = ink.paint(range[0], range[1])
  } else {
    let cursor = range[0]
    content = parts.map((p, i) => {
      const next = Math.min(range[1], cursor + p.text.length)
      const slice = ink.paint(cursor, next)
      cursor = next
      return p.changed ? <mark key={i}>{slice}</mark> : <Fragment key={i}>{slice}</Fragment>
    })
  }
  return <span className="dp-text">{content}</span>
}

/** A line-number cell: press here and release on another cell to select a range; + comments one line. */
function Gutter({
  line,
  side,
  plus,
  gesture
}: {
  line: DiffLine
  side: 'old' | 'new'
  plus: boolean
  gesture: Gesture
}): React.JSX.Element {
  const { t } = useI18n()
  const no = side === 'old' ? line.oldNo : line.newNo
  return (
    <span
      className="dp-no"
      onPointerDown={() => gesture.down(line)}
      onPointerUp={() => gesture.up(line)}
    >
      {plus && (
        <button
          type="button"
          className="dp-plus"
          aria-label={t(side === 'old' ? 'commentOnOldLine' : 'commentOnLine', { n: no ?? '' })}
          onClick={() => gesture.plus(line)}
        />
      )}
      {no ?? ''}
    </span>
  )
}

function Cell({
  side,
  line,
  ink,
  parts,
  gesture
}: {
  side: 'left' | 'right'
  line?: DiffLine
  ink: SideInk
  parts?: WordPart[]
  gesture: Gesture
}): React.JSX.Element {
  if (!line) return <div className={`dp-cell ${side} empty`} />
  return (
    <div className={`dp-cell ${side} ${line.kind}`}>
      <Gutter
        line={line}
        side={side === 'left' ? 'old' : 'new'}
        plus={side === 'right' || line.kind === 'del'}
        gesture={gesture}
      />
      <Text line={line} ink={ink} parts={parts} />
    </div>
  )
}

/**
 * The hunks of one file. Unified: old and new line numbers, a +/- column, the text.
 * Split: old on the left, new on the right. Word highlight marks the changed words of paired lines.
 * Comments sit under the line they end on; drafts and saved comments share that spot.
 */
export const DiffLines = memo(function DiffLines({
  file,
  layout = 'unified',
  wordHighlight = false,
  activeHunkIndex,
  comments,
  actions
}: {
  file: DiffFile
  layout?: 'unified' | 'split'
  wordHighlight?: boolean
  activeHunkIndex?: number
  /** This file's comments that still match the diff (keep the array stable between renders). */
  comments: ReviewComment[]
  actions: LineActions
}): React.JSX.Element {
  const { t } = useI18n()
  const tokenize = useContext(CodeInkContext)
  const hunks = useMemo(() => {
    const language = fileLanguage(file.path)
    return file.hunks.map((h) => ({
      h,
      oldInk: paintSide(
        h.lines.filter((l) => l.kind !== 'add'),
        language,
        tokenize
      ),
      newInk: paintSide(
        h.lines.filter((l) => l.kind !== 'del'),
        language,
        tokenize
      ),
      parts: wordHighlight ? wordParts(h.lines) : new Map<DiffLine, WordPart[]>(),
      rows: layout === 'split' ? splitRows(h.lines) : []
    }))
  }, [file, layout, wordHighlight, tokenize])

  const [draft, setDraft] = useState<Selection | null>(null)
  const from = useRef<DiffLine | null>(null)
  useEffect(() => {
    const reset = (): void => {
      from.current = null
    }
    window.addEventListener('pointerup', reset)
    return () => window.removeEventListener('pointerup', reset)
  }, [])
  const gesture: Gesture = {
    down: (l) => {
      from.current = l
    },
    up: (l) => {
      const start = from.current
      from.current = null
      if (start && start !== l) setDraft(lineSelection(file, start, l))
    },
    plus: (l) => setDraft(lineSelection(file, l, l))
  }

  // Which line each comment (and the draft) hangs under: the line its range ends on.
  const under = useMemo(() => {
    const byNo = { new: new Map<number, DiffLine>(), old: new Map<number, DiffLine>() }
    for (const h of file.hunks)
      for (const l of h.lines) {
        if (l.newNo !== undefined) byNo.new.set(l.newNo, l)
        if (l.oldNo !== undefined) byNo.old.set(l.oldNo, l)
      }
    const map = new Map<DiffLine, Item[]>()
    const put = (side: 'new' | 'old', no: number, item: Item): void => {
      const l = byNo[side].get(no)
      if (!l) return
      const list = map.get(l)
      if (list) list.push(item)
      else map.set(l, [item])
    }
    for (const c of comments) put(c.side, c.endLine, { kind: 'comment', comment: c })
    if (draft) put(draft.side, draft.endLine, { kind: 'draft', sel: draft })
    return map
  }, [file, comments, draft])

  const renderItem = (it: Item): React.JSX.Element => {
    if (it.kind === 'comment')
      return <CommentCard key={it.comment.id} comment={it.comment} actions={actions} />
    const { sel } = it
    const save = (body: string): void => actions.add({ ...sel, path: file.path, body })
    return (
      <CommentBox
        key="draft"
        label={rangeLabel(t, sel.startLine, sel.endLine)}
        onSave={(body) => {
          save(body)
          setDraft(null)
        }}
        onSaveAndSend={(body) => {
          save(body)
          setDraft(null)
          requestSubmitComments(actions.sessionId)
        }}
        onCancel={() => setDraft(null)}
      />
    )
  }
  const sideOf = (it: Item): 'left' | 'right' =>
    (it.kind === 'comment' ? it.comment.side : it.sel.side) === 'old' ? 'left' : 'right'

  return (
    <div className={`dp-body ${layout}`}>
      {hunks.map(({ h, oldInk, newInk, parts, rows }, hi) => (
        <div
          key={hi}
          data-hunk-key={`${file.path}#${hi}`}
          className={activeHunkIndex === hi ? 'dp-hunk active-hunk' : 'dp-hunk'}
        >
          <div className="dp-hunk-bar" role="separator" aria-label={h.header}>
            {h.header}
          </div>
          {layout === 'split'
            ? rows.map((r, ri) => {
                const items = [
                  ...(r.left ? (under.get(r.left) ?? []) : []),
                  ...(r.right && r.right !== r.left ? (under.get(r.right) ?? []) : [])
                ]
                return (
                  <Fragment key={ri}>
                    <div className="dp-row">
                      <Cell
                        side="left"
                        line={r.left}
                        ink={oldInk}
                        parts={r.left && parts.get(r.left)}
                        gesture={gesture}
                      />
                      <Cell
                        side="right"
                        line={r.right}
                        ink={newInk}
                        parts={r.right && parts.get(r.right)}
                        gesture={gesture}
                      />
                    </div>
                    {items.length > 0 && (
                      <div className="dp-row dp-comment-row">
                        {(['left', 'right'] as const).map((s) => (
                          <div key={s} className={`dp-slot ${s}`}>
                            {items.filter((it) => sideOf(it) === s).map(renderItem)}
                          </div>
                        ))}
                      </div>
                    )}
                  </Fragment>
                )
              })
            : h.lines.map((l, li) => (
                <Fragment key={li}>
                  <div className={`dp-line ${l.kind}`}>
                    <Gutter line={l} side="old" plus={l.newNo === undefined} gesture={gesture} />
                    <Gutter line={l} side="new" plus={l.newNo !== undefined} gesture={gesture} />
                    <span className="dp-mark" aria-hidden="true">
                      {MARK[l.kind]}
                    </span>
                    <Text line={l} ink={l.kind === 'del' ? oldInk : newInk} parts={parts.get(l)} />
                  </div>
                  {under.get(l)?.map(renderItem)}
                </Fragment>
              ))}
        </div>
      ))}
    </div>
  )
})
