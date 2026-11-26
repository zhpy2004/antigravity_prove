import type { AgyApi } from '../shared/ipc-contract'

declare global {
  interface Window {
    agy: AgyApi
  }
}
