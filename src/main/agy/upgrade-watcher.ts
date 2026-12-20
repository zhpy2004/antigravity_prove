import { stat as fsStat } from 'node:fs/promises'
import type { AgyUpgradeInfo } from '../../shared/types'
import {
  candidateAgyPaths,
  compareVersions,
  locateAgy,
  normalizeAgyPathKey,
  type LocatedAgy
} from './locate'

export interface FileMeta {
  size: number
  mtimeMs: number
}

export interface ActiveAgyFingerprint extends LocatedAgy {
  size: number | null
  mtimeMs: number | null
}

export type UpgradeCheckResult = 'unchanged' | 'banner' | 'reloaded'

export interface AgyUpgradeWatcherDeps {
  env?: NodeJS.ProcessEnv
  stat?: (file: string) => Promise<FileMeta | null>
  locate?: () => Promise<LocatedAgy>
  isIdle: () => boolean
  isRestarting?: () => boolean
  reload: () => Promise<void>
  onUpgrade: (upgrade: AgyUpgradeInfo | null) => void
}

async function defaultStat(file: string): Promise<FileMeta | null> {
  try {
    const st = await fsStat(file)
    if (!st.isFile()) return null
    return { size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return null
  }
}

function sameMeta(a: FileMeta | null | undefined, b: FileMeta | null | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.size === b.size && a.mtimeMs === b.mtimeMs
}

function normalizeMeta(raw: unknown): FileMeta | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { size?: unknown; mtimeMs?: unknown; isFile?: unknown }
  if (typeof r.isFile === 'function' && !r.isFile()) return null
  if (typeof r.size !== 'number' || typeof r.mtimeMs !== 'number') return null
  return { size: r.size, mtimeMs: r.mtimeMs }
}

/**
 * Lazily detects on-disk agy Core changes using file metadata snapshots.
 * Invokes `--version` discovery only when a candidate path appears, disappears, or changes size/mtime.
 */
export class AgyUpgradeWatcher {
  private readonly env: NodeJS.ProcessEnv
  private readonly statFn: (file: string) => Promise<FileMeta | null>
  private readonly locateFn: () => Promise<LocatedAgy>
  private active: ActiveAgyFingerprint | null = null
  private snapshot = new Map<string, FileMeta | null>()
  private pending: AgyUpgradeInfo | null = null
  private inFlight: Promise<UpgradeCheckResult> | null = null
  private recordSeq = 0

  constructor(private readonly deps: AgyUpgradeWatcherDeps) {
    this.env = deps.env ?? process.env
    this.statFn = deps.stat ?? defaultStat
    this.locateFn = deps.locate ?? (() => locateAgy({ env: this.env }))
  }

  activeFingerprint(): ActiveAgyFingerprint | null {
    return this.active ? { ...this.active } : null
  }

  private watchedPaths(): string[] {
    const override = this.env.AGY_PATH?.trim()
    return override ? [override] : candidateAgyPaths(this.env)
  }

  private async readMeta(file: string): Promise<FileMeta | null> {
    try {
      return normalizeMeta(await this.statFn(file))
    } catch {
      return null
    }
  }

  private async snapshotCandidates(): Promise<{
    next: Map<string, FileMeta | null>
    changed: boolean
  }> {
    const paths = this.watchedPaths()
    const next = new Map<string, FileMeta | null>()
    await Promise.all(
      paths.map(async (p) => {
        next.set(normalizeAgyPathKey(p), await this.readMeta(p))
      })
    )
    let changed = next.size !== this.snapshot.size
    if (!changed) {
      for (const [key, meta] of next) {
        if (!this.snapshot.has(key) || !sameMeta(this.snapshot.get(key), meta)) {
          changed = true
          break
        }
      }
    }
    return { next, changed }
  }

  /** Record the currently running agy Core fingerprint and clear any pending upgrade banner. */
  async recordActive(found: LocatedAgy): Promise<void> {
    const { next } = await this.snapshotCandidates()
    const key = normalizeAgyPathKey(found.path)
    const meta = next.has(key) ? next.get(key)! : await this.readMeta(found.path)
    this.recordSeq++
    this.snapshot = next
    this.active = {
      path: found.path,
      version: found.version,
      size: meta?.size ?? null,
      mtimeMs: meta?.mtimeMs ?? null
    }
    this.pending = null
    this.deps.onUpgrade(null)
  }

  private isUpgrade(found: LocatedAgy, active: ActiveAgyFingerprint): boolean {
    const cmp = compareVersions(found.version, active.version)
    if (cmp > 0) return true
    if (cmp === 0 && normalizeAgyPathKey(found.path) !== normalizeAgyPathKey(active.path))
      return true
    return false
  }

  /** Check candidate metadata lazily; reload silently when completely idle or emit an upgrade banner. */
  check(): Promise<UpgradeCheckResult> {
    if (!this.active || this.deps.isRestarting?.()) return Promise.resolve('unchanged')
    if (this.inFlight) return this.inFlight
    const run = this.runCheck().finally(() => {
      if (this.inFlight === run) this.inFlight = null
    })
    this.inFlight = run
    return run
  }

  private async runCheck(): Promise<UpgradeCheckResult> {
    const active = this.active
    if (!active) return 'unchanged'
    const { next, changed } = await this.snapshotCandidates()

    if (!changed) {
      if (!this.pending) return 'unchanged'
      if (this.deps.isIdle()) {
        await this.deps.reload()
        return 'reloaded'
      }
      return 'banner'
    }

    let found: LocatedAgy
    try {
      found = await this.locateFn()
    } catch {
      return this.pending ? 'banner' : 'unchanged'
    }

    if (!this.isUpgrade(found, active)) {
      this.snapshot = next
      if (this.pending) {
        this.pending = null
        this.deps.onUpgrade(null)
      }
      return 'unchanged'
    }

    if (this.deps.isIdle()) {
      const seq = this.recordSeq
      await this.deps.reload()
      if (this.recordSeq === seq) this.snapshot = next
      return 'reloaded'
    }

    this.snapshot = next
    const upgrade: AgyUpgradeInfo = {
      currentVersion: active.version,
      availableVersion: found.version,
      availablePath: found.path
    }
    this.pending = upgrade
    this.deps.onUpgrade(upgrade)
    return 'banner'
  }
}
