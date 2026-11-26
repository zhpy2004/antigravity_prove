import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => {
  cleanup()
  // Layout flags and the remembered folder live in localStorage; don't leak them between tests.
  localStorage.clear()
})
