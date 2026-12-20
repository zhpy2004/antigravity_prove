import { useContext, useMemo, useState } from 'react'
import { fileUrlToPath } from '../../../shared/paths'
import type { ToolItem } from '../../../shared/types'
import { FilePreviewContext } from '../file-links'
import { useI18n } from '../i18n'
import { Diff } from './Diff'
import { Icon } from './Icon'
import { ToolResults } from './ToolResults'
import { summarizeChanges } from './turn-changes'

type RawRecord = Record<string, unknown>

function asRecord(value: unknown): RawRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RawRecord)
    : undefined
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function firstString(obj: RawRecord | undefined, keys: string[]): string | undefined {
  if (!obj) return undefined
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return undefined
}

interface ReadEntry {
  path: string
  display: string
  startLine?: number
  endLine?: number
}

function readEntries(calls: ToolItem[]): ReadEntry[] {
  const seen = new Set<string>()
  const out: ReadEntry[] = []
  for (const call of calls) {
    const raw = asRecord(call.rawInput)
    const startLine = positiveInt(raw?.StartLine ?? raw?.startLine ?? raw?.start_line)
    const endLine = positiveInt(raw?.EndLine ?? raw?.endLine ?? raw?.end_line)
    const fallbackPath = firstString(raw, ['Path', 'path', 'AbsolutePath', 'file_path'])
    const paths = call.paths.length ? call.paths : fallbackPath ? [fallbackPath] : []
    for (const rawPath of paths) {
      const path = fileUrlToPath(rawPath) ?? rawPath
      const key = `${path}\0${startLine ?? ''}\0${endLine ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ path, display: path, startLine, endLine })
    }
  }
  return out
}

function formatLineRange(start?: number, end?: number): string {
  if (start === undefined) return ''
  if (end !== undefined && end > start) return `L${start}–${end}`
  return `L${start}`
}

function FileList({ entries }: { entries: ReadEntry[] }): React.JSX.Element {
  const openPreview = useContext(FilePreviewContext)
  return (
    <ul className="file-list">
      {entries.map((entry) => {
        const range = formatLineRange(entry.startLine, entry.endLine)
        return (
          <li key={`${entry.path}:${entry.startLine ?? ''}:${entry.endLine ?? ''}`}>
            <button
              type="button"
              className="file-link"
              title={entry.path}
              onClick={(e) =>
                openPreview({ path: entry.path, line: entry.startLine }, e.currentTarget)
              }
            >
              <Icon name="file" size={12} />
              <span className="file-link-path">{entry.display}</span>
              {range && <small>{range}</small>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function EditDiffs({ diffs }: { diffs: ToolItem['diffs'] }): React.JSX.Element | null {
  const { t } = useI18n()
  const { edits } = useMemo(() => summarizeChanges(diffs), [diffs])
  if (!edits.length) return null
  return (
    <>
      {edits.map(({ edit, changes }, i) => {
        let added = 0
        let removed = 0
        if (changes?.length) {
          for (const line of changes) {
            if (line.kind === 'add') added++
            else removed++
          }
        }
        return (
          <div className="diff-box" key={`${edit.path}-${i}`}>
            <div className="diff-head">
              <span className="diff-head-path">{edit.path}</span>
              {changes?.length ? (
                <span
                  className="diff-head-counts"
                  role="img"
                  aria-label={t('activityLineCounts', { added, removed })}
                >
                  {added > 0 && <span className="add">+{added}</span>}
                  {removed > 0 && <span className="del">−{removed}</span>}
                </span>
              ) : null}
            </div>
            {changes?.length ? (
              <pre className="diff-body">
                {changes.map((line, n) => (
                  <span key={n} className={`diff-line ${line.kind}`}>
                    {line.text}
                  </span>
                ))}
              </pre>
            ) : (
              <Diff
                path={edit.path}
                oldText={edit.oldText}
                newText={edit.newText}
                showPath={false}
              />
            )}
          </div>
        )
      })}
    </>
  )
}

function cleanCommandOutput(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n')
  const startMarker = 'Command output:\n'
  if (normalized.startsWith(startMarker)) {
    return normalized.slice(startMarker.length).trim()
  }
  const marker = '\nCommand output:\n'
  const idx = normalized.indexOf(marker)
  const body = idx >= 0 ? normalized.slice(idx + marker.length) : normalized
  return body.trim()
}

const PREVIEW_LINES = 4
const PREVIEW_CHARS = 400

function ConciseOutput({ text, prefix }: { text: string; prefix?: string }): React.JSX.Element {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const lines = text.split('\n')
  const clippedLines = lines.slice(0, PREVIEW_LINES).join('\n')
  const preview =
    clippedLines.length > PREVIEW_CHARS ? clippedLines.slice(0, PREVIEW_CHARS) : clippedLines
  const truncated = preview.length < text.length
  return (
    <div className="cmd-out-wrap">
      <div className="cmd-out">
        {prefix && <span className="cmd-out-meta">{prefix}</span>}
        {text && (
          <pre className="cmd-out-text">
            {expanded ? text : preview}
            {truncated && !expanded ? '…' : ''}
          </pre>
        )}
      </div>
      {truncated && (
        <button
          type="button"
          className="raw-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'toolHide' : 'toolShow')}
        </button>
      )}
    </div>
  )
}

function CommandEntries({
  calls,
  onOpenActivity
}: {
  calls: ToolItem[]
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <>
      {calls.map((call) => {
        const raw = asRecord(call.rawInput)
        const command =
          firstString(raw, ['CommandLine', 'commandLine', 'command', 'cmd']) ??
          (call.title || call.summary || call.name)
        const output = call.output !== undefined ? cleanCommandOutput(call.output) : ''
        const exitMeta =
          call.exitCode !== undefined ? t('activityExit', { code: call.exitCode }) : undefined
        const hasMedia = !!(call.images?.length || call.imagesOmitted || call.outputTruncated)
        return (
          <div className="cmd-entry" key={call.id}>
            <div className="cmd-entry-top">
              <code className="cmd-line">{command}</code>
              {onOpenActivity && (
                <button
                  type="button"
                  className="inline-action"
                  onClick={() => onOpenActivity(call)}
                >
                  <span>{t('activityOpenInPanel')}</span>
                  <Icon name="external" size={12} />
                </button>
              )}
            </div>
            {(exitMeta || output) && <ConciseOutput prefix={exitMeta} text={output} />}
            {!exitMeta && !output && !hasMedia && (
              <div className="cmd-out cmd-out-meta">{t('activityNoOutput')}</div>
            )}
            {hasMedia && <ToolResults item={{ ...call, output: undefined }} />}
          </div>
        )
      })}
    </>
  )
}

function SearchEntries({ calls }: { calls: ToolItem[] }): React.JSX.Element {
  const { t } = useI18n()
  return (
    <>
      {calls.map((call) => {
        const raw = asRecord(call.rawInput)
        const query =
          firstString(raw, ['Query', 'query', 'Pattern', 'pattern', 'regex', 'glob']) ??
          (call.summary || call.title || call.name)
        const scope = firstString(raw, [
          'SearchPath',
          'searchPath',
          'search_path',
          'Path',
          'path',
          'Directory',
          'directory'
        ])
        const output =
          call.output !== undefined ? call.output.replace(/\r\n/g, '\n').trim() : undefined
        const nonEmptyLines = output ? output.split('\n').filter((line) => line.trim()) : []
        const noMatch =
          output !== undefined &&
          (nonEmptyLines.length === 0 || /^no (?:results|matches)/i.test(output))
        const hitCount =
          output && !noMatch && !/^[[{]/.test(output) ? nonEmptyLines.length : undefined
        const hitLabel = noMatch
          ? t('activityNoMatches')
          : hitCount === 1
            ? t('activityOneHit')
            : hitCount !== undefined
              ? t('activityHits', { count: hitCount })
              : undefined
        const files = readEntries([{ ...call, rawInput: undefined }])
        const hasMedia = !!(call.images?.length || call.imagesOmitted || call.outputTruncated)
        return (
          <div className="cmd-entry" key={call.id}>
            <div className="cmd-entry-top">
              <code className="cmd-line">{scope ? `${query} (${scope})` : query}</code>
              {hitLabel && <span className="cmd-out-meta">{hitLabel}</span>}
            </div>
            {output && !noMatch && <ConciseOutput text={output} />}
            {files.length > 0 && <FileList entries={files} />}
            {hasMedia && <ToolResults item={{ ...call, output: undefined }} />}
          </div>
        )
      })}
    </>
  )
}

const MAX_RAW_JSON_CHARS = 64 * 1024

function formatRawJson(payload: unknown): string {
  try {
    const text = JSON.stringify(payload, null, 2)
    if (text === undefined) return String(payload)
    return text.length > MAX_RAW_JSON_CHARS ? `${text.slice(0, MAX_RAW_JSON_CHARS)}\n…` : text
  } catch {
    return '[unserializable]'
  }
}

export function RawParamsToggle({ calls }: { calls: ToolItem[] }): React.JSX.Element | null {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const rawCalls = calls.filter((call) => call.rawInput !== undefined)
  if (!rawCalls.length) return null
  const payload =
    rawCalls.length === 1
      ? rawCalls[0].rawInput
      : rawCalls.map((call) => ({ name: call.name, input: call.rawInput }))
  return (
    <>
      <button
        type="button"
        className="raw-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t(open ? 'activityHideRaw' : 'activityViewRaw')}
      </button>
      {open && <pre className="raw-json">{formatRawJson(payload)}</pre>}
    </>
  )
}

/** Direct clean content for an expanded Turn Trail step or same-kind group. */
export function ActivityStepBody({
  calls,
  onOpenActivity
}: {
  calls: ToolItem[]
  onOpenActivity?: (item: ToolItem) => void
}): React.JSX.Element {
  const { t } = useI18n()
  const kind = calls[0]?.kind
  if (kind === 'execute') {
    return (
      <>
        <CommandEntries calls={calls} onOpenActivity={onOpenActivity} />
        <RawParamsToggle calls={calls} />
      </>
    )
  }
  if (kind === 'search') {
    return (
      <>
        <SearchEntries calls={calls} />
        <RawParamsToggle calls={calls} />
      </>
    )
  }
  const subagentCalls = calls.filter((call) => call.name === 'invoke_subagent')
  const diffs = calls.flatMap((call) => call.diffs)
  const entries = kind === 'read' || diffs.length === 0 ? readEntries(calls) : []
  const hasAnyOutput = calls.some(
    (call) =>
      call.output !== undefined ||
      !!call.images?.length ||
      call.imagesOmitted ||
      call.outputTruncated
  )
  return (
    <>
      {diffs.length > 0 && <EditDiffs diffs={diffs} />}
      {entries.length > 0 && <FileList entries={entries} />}
      {subagentCalls.length > 0 && onOpenActivity && (
        <div className="cmd-entry">
          {subagentCalls.map((call) => (
            <div className="cmd-entry-top" key={call.id}>
              <span className="cmd-out-meta">
                {firstString(asRecord(call.rawInput), ['Role', 'role']) ?? call.title}
              </span>
              <button type="button" className="inline-action" onClick={() => onOpenActivity(call)}>
                <span>{t('activityOpenInPanel')}</span>
                <Icon name="external" size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {calls.map((call) => {
        const hasMedia = !!(call.images?.length || call.imagesOmitted || call.outputTruncated)
        const needsOutput =
          hasMedia || (diffs.length === 0 && entries.length === 0 && call.output !== undefined)
        return needsOutput ? <ToolResults key={call.id} item={call} /> : null
      })}
      {kind !== 'read' &&
        kind !== 'edit' &&
        diffs.length === 0 &&
        entries.length === 0 &&
        subagentCalls.length === 0 &&
        !hasAnyOutput && (
          <div className="cmd-out-meta">{calls.map((call) => call.name).join(', ')}</div>
        )}
      <RawParamsToggle calls={calls} />
    </>
  )
}
