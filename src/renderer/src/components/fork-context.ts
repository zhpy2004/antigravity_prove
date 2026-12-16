import { createContext, useContext, useLayoutEffect } from 'react'
import type { ForkOrigin, SessionSummary } from '../../../shared/types'
export type Point = { turn: number; prompt: string }
export type Picker = { kind: 'create' | 'list'; point: Point }
export type Page = {
  rows: Map<string, SessionSummary>
  origin?: ForkOrigin
  worktree: boolean
  shortened: boolean
  childrenOf(parent: string, turn?: number): string[]
  id: string
  returning: boolean
  points: Map<string, Point>
  open(value: Picker): void
  title(id: string): string
  jump(id: string, turn?: number): void
}
export const ForkContext = createContext<Page | null>(null)

// The chat follows the latest message on a normal session switch. Returning to a
// source reply is a reading action, so leave the scroll position to that reply.
export function useReturnPoint(stickRef: { current: boolean }, users: number): void {
  const returning = useContext(ForkContext)?.returning
  useLayoutEffect(() => {
    if (returning) stickRef.current = false
  }, [returning, stickRef, users])
}
