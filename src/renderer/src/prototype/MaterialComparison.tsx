import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { readLocal, saveLocal } from './native'
import './material-comparison.css'
import './motion-study.css'
import { trackMotion } from './motion-study'
import { trackPointer } from './pointer-study'
import './pointer-study.css'
import { scrollToolTabs } from './scroll-study'
import './scroll-study.css'
import './type-study.css'
import './layout-study.css'
import './ux-study.css'
import './visual-study.css'
import { UxStudyContext } from '../ux-study-context'
import { CodeInkContext, plainPainter } from '../code-ink-context'
import { codePainter } from './code-ink'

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
} as const
type Version = keyof typeof versions
const storageKey = 'comparison-with-visual'

/** Sits in the caption-button space of the browser prototype, outside the app tree. */
export function MaterialComparison({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [version, select] = useState<Version>(() => {
    const saved = readLocal<Version>(storageKey, 'visual')
    return Object.hasOwn(versions, saved) ? saved : 'visual'
  })
  const hasMaterial = version !== 'original'
  const hasUx = version === 'ux' || version === 'visual'
  const hasLayout = version === 'layout' || hasUx
  const hasType = version === 'type' || hasLayout
  const hasScroll = version === 'scroll' || hasType
  const hasPointer = version === 'pointer' || hasScroll
  const hasMotion = version === 'motion' || hasPointer
  const controls = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.material = hasMaterial ? 'study' : 'original'
    root.dataset.motion = hasMotion ? 'on' : 'off'
    root.dataset.pointer = hasPointer ? 'on' : 'off'
    root.dataset.scroll = hasScroll ? 'on' : 'off'
    root.dataset.typography = hasType ? 'on' : 'off'
    root.dataset.layout = hasLayout ? 'on' : 'off'
    root.dataset.visual = version === 'visual' ? 'on' : 'off'
    saveLocal(storageKey, version)
    return () => {
      delete root.dataset.material
      delete root.dataset.motion
      delete root.dataset.pointer
      delete root.dataset.scroll
      delete root.dataset.typography
      delete root.dataset.layout
      delete root.dataset.visual
    }
  }, [hasMaterial, hasMotion, hasPointer, hasScroll, hasType, hasLayout, version])

  useEffect(() => (hasMotion ? trackMotion() : undefined), [hasMotion])
  const wholeCardLight = version === 'visual'
  useEffect(
    () => (hasPointer ? trackPointer(wholeCardLight) : undefined),
    [hasPointer, wholeCardLight]
  )
  useEffect(() => (hasScroll ? scrollToolTabs() : undefined), [hasScroll])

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

  useEffect(() => {
    if (!hasMaterial) return
    const follow = matchMedia(
      '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'
    )
    let pending = 0
    let lastCard: HTMLElement | null = null
    const track = (event: PointerEvent): void => {
      if (!follow.matches || event.pointerType === 'touch' || !(event.target instanceof Element))
        return
      const card = event.target.closest<HTMLElement>('.usage-overview')
      if (!card) return
      cancelAnimationFrame(pending)
      const { clientX, clientY } = event
      pending = requestAnimationFrame(() => {
        const bounds = card.getBoundingClientRect()
        card.style.setProperty('--spot-x', clientX - bounds.left + 'px')
        card.style.setProperty('--spot-y', clientY - bounds.top + 'px')
        lastCard = card
      })
    }
    document.addEventListener('pointermove', track, { passive: true })
    return () => {
      document.removeEventListener('pointermove', track)
      cancelAnimationFrame(pending)
      lastCard?.style.removeProperty('--spot-x')
      lastCard?.style.removeProperty('--spot-y')
    }
  }, [hasMaterial])

  return (
    <>
      <CodeInkContext.Provider value={hasType ? codePainter : plainPainter}>
        <UxStudyContext.Provider value={hasUx}>{children}</UxStudyContext.Provider>
      </CodeInkContext.Provider>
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
      <svg
        className="proto-material-filters"
        width="0"
        height="0"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <filter id="proto-glass-rim" colorInterpolationFilters="sRGB">
            <feTurbulence baseFrequency=".032" numOctaves="1" seed="4" result="surface" />
            <feDisplacementMap
              in="SourceGraphic"
              in2="surface"
              scale="4"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
    </>
  )
}
