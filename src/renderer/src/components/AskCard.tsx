import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { AskAnswers, AskQuestion, TranscriptItem } from '../../../shared/types'
import { Icon } from './Icon'
import { useI18n } from '../i18n'

type AskItem = Extract<TranscriptItem, { type: 'ask' }>
interface Draft {
  selected: number[]
  text: string
}

/** Keep the original option labels in the protocol, including any recommendation suffix. */
function answer(q: AskQuestion, draft: Draft): string | string[] | undefined {
  const values = draft.selected.map((i) => q.options[i]?.label ?? draft.text.trim())
  if (!values.length || values.some((value) => !value)) return undefined
  return q.multiSelect ? [...new Set(values)] : values[0]
}

function Choices({
  question,
  draft,
  change,
  disabled,
  labelId,
  onNext
}: {
  question: AskQuestion
  draft: Draft
  change: (draft: Draft) => void
  disabled: boolean
  labelId: string
  onNext?: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const uid = useId()
  const { selected, text } = draft
  const other = question.options.length
  const custom = selected.includes(other)
  const toggle = (i: number): void => {
    const next = selected.includes(i) ? selected.filter((n) => n !== i) : [...selected, i]
    change({ text, selected: question.multiSelect ? next : [i] })
  }
  return (
    <fieldset className="ask-question" disabled={disabled} aria-labelledby={labelId}>
      <div className="ask-options">
        {[...question.options, { label: t('askOther'), description: undefined }].map((o, i) => {
          const recommended = /\s*[（(](推荐|recommended)[)）]\s*$/i.exec(o.label)
          const id = `${uid}-${i}`
          return (
            <label className="ask-option" key={i}>
              <input
                type={question.multiSelect ? 'checkbox' : 'radio'}
                name={uid}
                checked={selected.includes(i)}
                aria-labelledby={id}
                aria-describedby={o.description ? id + '-desc' : undefined}
                aria-controls={i === other && custom ? uid + '-text' : undefined}
                onChange={() => toggle(i)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && onNext && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    if (!event.repeat) onNext()
                  }
                }}
              />
              <span className="ask-choice" id={id}>
                {recommended ? o.label.slice(0, recommended.index) : o.label}
                {recommended && <span className="ask-recommended">{recommended[1]}</span>}
              </span>
              {o.description && (
                <span className="ask-desc" id={id + '-desc'}>
                  {o.description}
                </span>
              )}
            </label>
          )
        })}
      </div>
      {custom && (
        <div className="ask-custom">
          <textarea
            id={uid + '-text'}
            className="ask-text"
            rows={2}
            autoFocus
            aria-label={t('askInput', { question: question.question })}
            placeholder={t('askPlaceholder')}
            value={text}
            onChange={(e) => change({ selected, text: e.target.value })}
          />
        </div>
      )}
    </fieldset>
  )
}

export function AskCard({
  item,
  sessionId,
  api
}: {
  item: AskItem
  sessionId: string
  api: AgyApi
}): React.JSX.Element | null {
  const { t } = useI18n()
  const { questions, answers } = item
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    questions.map(() => ({ selected: [], text: '' }))
  )
  const [page, setPage] = useState(0)
  const [review, setReview] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const receipt = useRef<HTMLButtonElement>(null)
  const current = answers ? review : page
  const previous = useRef(current)
  useLayoutEffect(() => {
    // Don't steal focus when the agent first asks or a transcript is replayed.
    if (previous.current === current) return
    previous.current = current
    const target = current === null ? receipt.current : title.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'nearest' })
  }, [current])
  const count = questions.length
  if (!count) return null
  if (answers === 'cancelled') {
    return (
      <div className="card ask-card ask-cancelled" data-testid="ask-card">
        <Icon name="question" />
        {count > 1 ? t('questions', { count }) : t('question')} · {t('cancelled')}
      </div>
    )
  }
  const i = current ?? 0
  const q = questions[i]
  // De-emphasize a trailing note visually, preserving the entire question as the answer key.
  const parts = /^([\s\S]+?[？?])\s*([（(][\s\S]+[)）])\s*$/.exec(q.question)
  const draft = drafts[i]
  const ready = answer(q, draft) !== undefined
  const last = i === count - 1
  const move = (next: number): void => {
    setFailed(false)
    if (answers) setReview(next)
    else setPage(next)
  }
  const submit = async (): Promise<void> => {
    if (sending || answers || !last) return
    const result: AskAnswers = Object.create(null)
    for (const [index, question] of questions.entries()) {
      const value = answer(question, drafts[index])
      if (value === undefined) return
      result[question.question] = value
    }
    setSending(true)
    setFailed(false)
    try {
      await api.answerAsk(sessionId, item.id, result)
    } catch {
      setFailed(true)
    } finally {
      setSending(false)
    }
  }
  const next = (): void => {
    if (!last && (answers || ready)) move(i + 1)
  }
  const value = answers?.[q.question]
  const hint =
    !ready && draft.selected.includes(q.options.length)
      ? t('askMissing')
      : q.multiSelect
        ? t('askSelected', { count: draft.selected.length })
        : count === 1
          ? ''
          : last
            ? t('askCanReview')
            : t('askTogether', { count })
  return (
    <div className="card ask-card" data-testid="ask-card">
      {answers && (
        <button
          type="button"
          className="ask-receipt"
          aria-expanded={review !== null}
          ref={receipt}
          onClick={() => setReview(review === null ? 0 : null)}
        >
          <Icon name="checked" size={18} />
          {count === 1 ? t('askAnsweredOne') : t('askAnswered', { count })}
          <span>{review === null ? t('askView') : t('askClose')}</span>
          <Icon name={review === null ? 'chevronRight' : 'chevronDown'} />
        </button>
      )}
      {current !== null && (
        <div className="ask-page">
          <div className="ask-heading">
            <div className="ask-subject">
              <Icon name="question" size={19} />
              <strong>{q.header || t('question')}</strong>
              <span className="ask-kind">{t(q.multiSelect ? 'askMulti' : 'askSingle')}</span>
            </div>
            {count > 1 && (
              <div className="ask-progress" role="status">
                <span className="ask-segments" aria-hidden="true">
                  {questions.map((_, j) => (
                    <span key={j} className={j < i ? 'past' : j === i ? 'current' : ''} />
                  ))}
                </span>
                <span>
                  <strong>{i + 1}</strong> / {count}
                </span>
              </div>
            )}
          </div>
          <h3 className="ask-title" id={titleId} tabIndex={-1} ref={title}>
            {parts ? parts[1] : q.question}
            {parts && <span className="ask-context">{parts[2]}</span>}
          </h3>
          {answers ? (
            <div className="ask-answer">
              <Icon name="check" />
              {Array.isArray(value) ? value.join(t('askSeparator')) : value}
            </div>
          ) : (
            <Choices
              key={i}
              question={q}
              draft={draft}
              change={(updated) => {
                setDrafts((prev) => prev.map((d, index) => (index === i ? updated : d)))
                setFailed(false)
              }}
              disabled={sending}
              labelId={titleId}
              onNext={last ? undefined : next}
            />
          )}
          {item.deferred && !answers && (
            <div className="card-sub ask-deferred">{t('askDeferred')}</div>
          )}
          {(!answers || count > 1) && (
            <div className="ask-actions">
              {!answers && (
                <span className="ask-hint" role="status">
                  {failed ? t('askFailed') : hint}
                </span>
              )}
              <div className="ask-nav">
                {i > 0 && (
                  <button
                    type="button"
                    className="btn ask-back"
                    disabled={sending}
                    onClick={() => move(i - 1)}
                  >
                    <Icon name="chevronLeft" size={15} />
                    {t('askPrevious')}
                  </button>
                )}
                {!last ? (
                  <button
                    type="button"
                    className={answers ? 'btn' : 'btn primary'}
                    disabled={!answers && !ready}
                    onClick={next}
                  >
                    {t('askNext')}
                    <Icon name="arrowRight" size={15} />
                  </button>
                ) : answers ? (
                  <button type="button" className="btn" onClick={() => setReview(null)}>
                    {t('askClose')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={!ready || sending}
                    onClick={() => void submit()}
                  >
                    {count === 1 ? t('submit') : t('askSubmitAll', { count })}
                    <Icon name="check" size={15} />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
