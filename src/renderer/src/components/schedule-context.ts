import { createContext } from 'react'
import type { SessionSummary } from '../../../shared/types'
import type { Dock } from './dev-dock'

export const ScheduleContext = createContext<{
  dock: Dock
  rows: SessionSummary[]
  select(row: SessionSummary): void
} | null>(null)
