/** Measure the real controls before React commits a selection or queue reorder. */
export function trackMotion(): () => void {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const playing = new Set<Animation>()
  const pending = new Set<number>()

  function cancel(): void {
    pending.forEach(cancelAnimationFrame)
    pending.clear()
    playing.forEach((animation) => animation.cancel())
    playing.clear()
  }

  function afterLayout(draw: () => void): void {
    const frame = requestAnimationFrame(() => {
      pending.delete(frame)
      if (!reduced.matches && document.documentElement.dataset.motion === 'on') draw()
    })
    pending.add(frame)
  }

  function travel(el: HTMLElement, delta: number, indicator = false): void {
    if (!el.isConnected || Math.abs(delta) < 1) return
    const animation = el.animate([{ translate: `0 ${delta}px` }, { translate: '0 0' }], {
      duration: indicator ? 190 : 210,
      easing: 'cubic-bezier(.22,.72,.26,1)',
      pseudoElement: indicator ? '::before' : undefined
    })
    playing.add(animation)
    animation.onfinish = animation.oncancel = () => playing.delete(animation)
  }

  function select(event: MouseEvent): void {
    if (reduced.matches || !(event.target instanceof Element)) return
    const tab = event.target.closest<HTMLElement>('.settings-nav [role="tab"]')
    const previous = tab?.parentElement?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!tab || !previous || tab === previous) return
    const from = previous.offsetTop
    afterLayout(() => {
      if (tab.getAttribute('aria-selected') === 'true') travel(tab, from - tab.offsetTop, true)
    })
  }

  function reorder(event: DragEvent): void {
    if (reduced.matches || !(event.target instanceof Element)) return
    const list = event.target.closest('.queue-list')
    if (!list) return
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.queue-row'))
    const tops = rows.map((row) => row.getBoundingClientRect().top)
    afterLayout(() => {
      const deltas = rows.map((row, index) => tops[index] - row.getBoundingClientRect().top)
      rows.forEach((row, index) => travel(row, deltas[index]))
    })
  }

  reduced.addEventListener('change', cancel)
  document.addEventListener('click', select, true)
  document.addEventListener('drop', reorder, true)
  return () => {
    reduced.removeEventListener('change', cancel)
    document.removeEventListener('click', select, true)
    document.removeEventListener('drop', reorder, true)
    cancel()
  }
}
