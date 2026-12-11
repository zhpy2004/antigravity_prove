const pressable = '.send-button, .recap .btn, .tools-add, .tools-more, .settings-back'

export function trackPointer(wholeCardLight: boolean): () => void {
  const cards = wholeCardLight ? '.rail-card, .plan-box' : '.rail-card-head, .plan-head'
  const hotspot = '.recent-folders .chip, .swarm-shot, .tools-tab, ' + cards
  const fine = matchMedia(
    '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'
  )
  let active: HTMLElement | null = null
  let pending = 0
  let ripple: Animation | undefined
  function reset(): void {
    cancelAnimationFrame(pending)
    for (const name of ['--point-x', '--point-y', '--lean-x', '--lean-y'])
      active?.style.removeProperty(name)
    active = null
  }
  function move(event: PointerEvent): void {
    if (event.pointerType === 'touch' || !fine.matches || !(event.target instanceof Element)) return
    const el = event.target.closest<HTMLElement>(hotspot)
    if (active !== el) reset()
    if (!el) return
    active = el
    cancelAnimationFrame(pending)
    pending = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect()
      const x = (event.clientX - r.left) / Math.max(1, r.width)
      const y = (event.clientY - r.top) / Math.max(1, r.height)
      el.style.setProperty('--point-x', x * 100 + '%')
      el.style.setProperty('--point-y', y * 100 + '%')
      el.style.setProperty('--lean-x', (0.5 - y) * 6 + 'deg')
      el.style.setProperty('--lean-y', (x - 0.5) * 6 + 'deg')
    })
  }
  function press(event: PointerEvent): void {
    if (
      !fine.matches ||
      event.pointerType === 'touch' ||
      event.button !== 0 ||
      !(event.target instanceof Element)
    )
      return
    const el = event.target.closest<HTMLElement>(pressable)
    if (!el || el.matches(':disabled')) return
    const r = el.getBoundingClientRect()
    el.style.setProperty('--press-x', event.clientX - r.left + 'px')
    el.style.setProperty('--press-y', event.clientY - r.top + 'px')
    ripple?.cancel()
    ripple = el.animate(
      [
        { opacity: 0.65, clipPath: 'circle(0px at var(--press-x) var(--press-y))' },
        { opacity: 0, clipPath: 'circle(60px at var(--press-x) var(--press-y))' }
      ],
      { duration: 260, easing: 'ease-out', pseudoElement: '::after' }
    )
  }
  function leave(event: PointerEvent): void {
    if (active && (!(event.relatedTarget instanceof Node) || !active.contains(event.relatedTarget)))
      reset()
  }
  function clear(): void {
    reset()
    ripple?.cancel()
  }
  document.addEventListener('pointermove', move, { passive: true })
  document.addEventListener('pointerout', leave)
  document.addEventListener('pointerdown', press)
  window.addEventListener('blur', clear)
  fine.addEventListener('change', clear)
  return () => {
    clear()
    document.removeEventListener('pointermove', move)
    document.removeEventListener('pointerout', leave)
    document.removeEventListener('pointerdown', press)
    window.removeEventListener('blur', clear)
    fine.removeEventListener('change', clear)
  }
}
