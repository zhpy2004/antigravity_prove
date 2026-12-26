import { createContext, useContext, useMemo } from 'react'

/** Paint a slice of a tokenized block so line anchors can wrap the original source. */
export type Painter = (start?: number, end?: number) => React.ReactNode
export const plainPainter =
  (text: string): Painter =>
  (start, end) =>
    text.slice(start, end)
export const CodeInkContext =
  createContext<(text: string, language: string) => Painter>(plainPainter)

export function useCodeInk(text: string, language: string): Painter {
  const tokenize = useContext(CodeInkContext)
  return useMemo(() => tokenize(text, language), [tokenize, text, language])
}

export function fileLanguage(path: string): string {
  return path.split(/[\\/]/).pop()?.split('.').at(-1)?.toLowerCase() ?? ''
}
