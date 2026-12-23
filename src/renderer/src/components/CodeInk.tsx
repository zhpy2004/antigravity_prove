import { memo } from 'react'
import { useCodeInk } from '../code-ink-context'

export const CodeInk = memo(function CodeInk({
  text,
  language
}: {
  text: string
  language: string
}): React.JSX.Element {
  return <>{useCodeInk(text, language)()}</>
})
