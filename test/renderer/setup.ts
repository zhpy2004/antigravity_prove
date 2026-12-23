import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { resetSessionContinuity } from '../../src/renderer/src/session-continuity'

afterEach(() => {
  cleanup()
  // Layout flags and the remembered folder live in localStorage; don't leak them between tests.
  localStorage.clear()
  resetSessionContinuity()
})
