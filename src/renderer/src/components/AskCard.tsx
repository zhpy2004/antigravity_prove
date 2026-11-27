import { useId, useState } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import type { AskAnswers, TranscriptItem } from '../../../shared/types'
import { Icon } from './Icon'
import { useI18n } from '../i18n'

type AskItem = Extract<TranscriptItem, { type: 'ask' }>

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
  const [draft, setDraft] = useState<AskAnswers>({})
  const uid = useId()
  const done = item.answers !== undefined
  const shown: AskAnswers = item.answers && item.answers !== 'cancelled' ? item.answers : draft

  const answered = (q: AskItem['questions'][number]): boolean => {
    const a = draft[q.question]
    return Array.isArray(a) ? a.length > 0 : typeof a === 'string'
  }
  const complete = item.questions.every(answered)

  const toggle = (question: string, label: string, multi: boolean): void =>
    setDraft((prev) => {
      if (!multi) return { ...prev, [question]: label }
      const cur = Array.isArray(prev[question]) ? (prev[question] as string[]) : []
      return {
        ...prev,
        [question]: cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]
      }
    })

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
        const value = shown[q.question]
        return (
          <fieldset key={qi} className="ask-question" disabled={done}>
            <legend>
              {q.header && <span className="ask-header">{q.header}</span>}
              {q.question}
            </legend>
            {q.options.map((o, oi) => {
              const id = `${uid}-${qi}-${oi}`
              const checked = multi
                ? Array.isArray(value) && value.includes(o.label)
                : value === o.label
              return (
                <div className="ask-option" key={o.label}>
                  <input
                    id={id}
                    type={multi ? 'checkbox' : 'radio'}
                    name={`${uid}-${qi}`}
                    checked={checked}
                    onChange={() => toggle(q.question, o.label, multi)}
                  />
                  <label htmlFor={id}>{o.label}</label>
                  {o.description && <span className="ask-desc">{o.description}</span>}
                </div>
              )
            })}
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
          <button
            type="button"
            className="btn primary"
            disabled={!complete}
            onClick={() => void api.answerAsk(sessionId, item.id, draft)}
          >
            {t('submit')}
          </button>
        </div>
      )}
    </div>
  )
}
