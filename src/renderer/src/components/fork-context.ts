import { createContext, useContext, useLayoutEffect } from 'react'
import type { Attachment, ForkOrigin, SessionSummary } from '../../../shared/types'
export type Point = { turn: number; prompt: string }
export type Picker = { kind: 'create' | 'list'; point: Point }
export type PendingResend = { sessionId: string; turn: number; baseTurn: number }
export type Page = {
  rows: Map<string, SessionSummary>
  origin?: ForkOrigin
  worktree: boolean
  inRepo: boolean
  canForkNative: boolean
  running: boolean
  latestCompletedTurn: number
  shortened: boolean
  childrenOf(parent: string, turn?: number): string[]
  id: string
  returning: boolean
  points: Map<string, Point>
  userTurns: Map<string, number>
  pendingResend: PendingResend | null
  open(value: Picker): void
  title(id: string): string
  jump(id: string, turn?: number): void
  startEditForkResend(turn: number, text: string): void
  cancelEditForkResend(): void
  executeEditForkResend(text: string, files: Attachment[]): Promise<void>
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
