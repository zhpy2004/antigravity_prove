import { useEffect, useLayoutEffect } from 'react'
import './material.css'
import './motion.css'
import { trackMotion } from './motion'
import { trackPointer } from './pointer'
import './pointer.css'
import { scrollToolTabs } from './scroll'
import './scroll.css'
import './type.css'
import './layout.css'
import './ux.css'
import './visual.css'
import './themes.css'
import { UxStudyContext } from '../ux-study-context'
import { CodeInkContext, plainPainter } from '../code-ink-context'
import { codePainter } from './code-ink'

export type DesignVersion =
  'original' | 'study' | 'motion' | 'pointer' | 'scroll' | 'type' | 'layout' | 'ux' | 'visual'

export function WorkspaceDesign({
  children,
  version = 'visual'
}: {
  children: React.ReactNode
  version?: DesignVersion
}): React.JSX.Element {
  const hasMaterial = version !== 'original'
  const hasUx = version === 'ux' || version === 'visual'
  const hasLayout = version === 'layout' || hasUx
  const hasType = version === 'type' || hasLayout
  const hasScroll = version === 'scroll' || hasType
  const hasPointer = version === 'pointer' || hasScroll
  const hasMotion = version === 'motion' || hasPointer
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.material = hasMaterial ? 'study' : 'original'
    root.dataset.motion = hasMotion ? 'on' : 'off'
    root.dataset.pointer = hasPointer ? 'on' : 'off'
    root.dataset.scroll = hasScroll ? 'on' : 'off'
    root.dataset.typography = hasType ? 'on' : 'off'
    root.dataset.layout = hasLayout ? 'on' : 'off'
    root.dataset.visual = version === 'visual' ? 'on' : 'off'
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
      <svg className="glass-filters" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="glass-rim" colorInterpolationFilters="sRGB">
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
