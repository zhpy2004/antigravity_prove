import { useId, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { AskAnswers, TranscriptItem } from '../../../shared/types'
import { Icon } from './Icon'
import { useI18n } from '../i18n'

type AskItem = Extract<TranscriptItem, { type: 'ask' }>
interface Draft {
  selected: number[]
  text: string
}

export function AskCard({
  item,
  sessionId,
  api
}: {
  item: AskItem
  sessionId: string
  api: AgyApi
}): React.JSX.Element {
  const { t } = useI18n()
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    item.questions.map(() => ({ selected: [], text: '' }))
  )
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const uid = useId()
  const done = item.answers !== undefined
  const answers: AskAnswers = Object.create(null)
  let completed = 0
  let missingText = false
  item.questions.forEach((q, index) => {
    const { selected, text } = drafts[index]
    if (!selected.length) return
    if (selected.includes(q.options.length) && !text.trim()) {
      missingText = true
      return
    }
    const values = selected.map((i) => q.options[i]?.label ?? text.trim())
    answers[q.question] = q.multiSelect ? [...new Set(values)] : values[0]
    completed++
  })
  const complete = completed === item.questions.length

  const change = (index: number, patch: Partial<Draft>): void => {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)))
    setFailed(false)
  }
  const submit = async (): Promise<void> => {
    setSending(true)
    try {
      await api.answerAsk(sessionId, item.id, answers)
    } catch {
      setFailed(true)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="card ask-card" data-testid="ask-card">
      <div className="card-head">
        <Icon name="question" />
        <span className="card-title">
          {item.questions.length > 1
            ? t('questions', { count: item.questions.length })
            : t('question')}
        </span>
      </div>
      {item.questions.map((q, qi) => {
        const multi = !!q.multiSelect
        const { selected, text } = drafts[qi]
        const other = q.options.length
        const custom = selected.includes(other)
        const name = `${uid}-${qi}`
        const value =
          item.answers && item.answers !== 'cancelled' ? item.answers[q.question] : undefined
        const toggle = (i: number): void => {
          const next = selected.includes(i) ? selected.filter((n) => n !== i) : [...selected, i]
          change(qi, { selected: multi ? next : [i] })
        }
        return (
          <fieldset key={qi} className="ask-question" disabled={done || sending}>
            <legend>
              <span className="ask-header">{t(multi ? 'askMulti' : 'askSingle')}</span>
              {q.header && <span className="ask-header">{q.header}</span>}
              {q.question}
            </legend>
            {done ? (
              <div className="ask-answer">
                {Array.isArray(value) ? value.join(t('askSeparator')) : value}
              </div>
            ) : (
              <>
                {[...q.options, { label: t('askOther'), description: undefined }].map((o, oi) => (
                  <label className="ask-option" key={oi}>
                    <input
                      type={multi ? 'checkbox' : 'radio'}
                      name={name}
                      checked={selected.includes(oi)}
                      aria-controls={oi === other && custom ? name + '-text' : undefined}
                      onChange={() => toggle(oi)}
                    />
                    <span>{o.label}</span>
                    {o.description && <span className="ask-desc">{o.description}</span>}
                  </label>
                ))}
                {custom && (
                  <textarea
                    id={name + '-text'}
                    className="ask-text"
                    rows={2}
                    autoFocus
                    aria-label={t('askInput', { question: q.question })}
                    placeholder={t('askPlaceholder')}
                    value={text}
                    onChange={(e) => change(qi, { text: e.target.value })}
                  />
                )}
              </>
            )}
          </fieldset>
        )
      })}
      {item.deferred && !done && <div className="card-sub ask-deferred">{t('askDeferred')}</div>}
      {done ? (
        <div className="card-result">
          {item.answers === 'cancelled' ? t('cancelled') : t('answered')}
        </div>
      ) : (
        <div className="card-actions">
          <span className="card-sub spacer" role="status">
            {failed
              ? t('askFailed')
              : missingText
                ? t('askMissing')
                : t('askProgress', { count: completed, total: item.questions.length })}
          </span>
          <button
            type="button"
            className="btn primary"
            disabled={!complete || sending}
            onClick={() => void submit()}
          >
            {t('submit')}
          </button>
        </div>
      )}
    </div>
  )
}
