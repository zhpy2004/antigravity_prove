import { useCodeInk } from '../code-ink-context'

export function CodeInk({ text, language }: { text: string; language: string }): React.ReactNode {
  return useCodeInk(text, language)()
}
