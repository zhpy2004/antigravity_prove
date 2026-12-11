import { useEffect, useRef, useState } from 'react'
import { WorkspaceDesign, type DesignVersion } from '../design/WorkspaceDesign'
import { readLocal, saveLocal } from './native'
import './comparison-controls.css'

const versions = {
  original: '原版',
  study: '光影稿',
  motion: '动画稿',
  pointer: '鼠标稿',
  scroll: '滚动稿',
  type: '排印稿',
  layout: '布局稿',
  ux: 'UX 模式稿',
  visual: '视觉风格稿'
} as const satisfies Record<DesignVersion, string>
type Version = keyof typeof versions
const storageKey = 'comparison-with-visual'

/** Sits in the caption-button space of the browser prototype, outside the app tree. */
export function MaterialComparison({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [version, select] = useState<Version>(() => {
    const saved = readLocal<Version>(storageKey, 'visual')
    return Object.hasOwn(versions, saved) ? saved : 'visual'
  })
  const controls = useRef<HTMLDivElement>(null)
  useEffect(() => {
    saveLocal(storageKey, version)
  }, [version])
  useEffect(() => {
    // The app has document-level outside-click handlers, including capture listeners.
    // Comparing the two materials should leave the open menu and text caret in place.
    const keepScene = (event: Event): void => {
      if (!(event.target instanceof Node) || !controls.current?.contains(event.target)) return
      event.stopPropagation()
      if (event.type === 'mousedown' && !(event.target instanceof HTMLSelectElement))
        event.preventDefault()
    }
    const shortcut = (event: KeyboardEvent): void => {
      if (
        event.code !== 'KeyL' ||
        !event.altKey ||
        !event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing
      )
        return
      event.preventDefault()
      if (!event.repeat) select((current) => (current === 'visual' ? 'ux' : 'visual'))
    }
    window.addEventListener('pointerdown', keepScene, true)
    window.addEventListener('mousedown', keepScene, true)
    window.addEventListener('keydown', shortcut, true)
    return () => {
      window.removeEventListener('pointerdown', keepScene, true)
      window.removeEventListener('mousedown', keepScene, true)
      window.removeEventListener('keydown', shortcut, true)
    }
  }, [])

  return (
    <>
      <WorkspaceDesign version={version}>{children}</WorkspaceDesign>
      <div
        ref={controls}
        className="proto-compare"
        role="group"
        aria-label="原型版本对照"
        title="UX 模式稿与视觉风格稿对照 · Alt + Shift + L"
      >
        {(Object.keys(versions) as Version[]).map((v) => (
          <button key={v} type="button" aria-pressed={version === v} onClick={() => select(v)}>
            {versions[v]}
          </button>
        ))}
        <select
          aria-label="选择原型版本"
          value={version}
          onChange={(event) => select(event.target.value as Version)}
        >
          {(Object.keys(versions) as Version[]).map((v) => (
            <option key={v} value={v}>
              {versions[v]}
            </option>
          ))}
        </select>
      </div>
    </>
  )
}
