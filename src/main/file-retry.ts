// Windows: antivirus / the search indexer briefly lock files. Retry those, fail on anything else.
const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES'])
const ATTEMPTS = 5
const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
export function retryFileOp<T>(fn: () => T): T {
  for (let i = 1; ; i++) {
    try {
      return fn()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code
      if (i >= ATTEMPTS || !code || !TRANSIENT.has(code)) throw e
      sleepSync(15 * i)
    }
  }
}
