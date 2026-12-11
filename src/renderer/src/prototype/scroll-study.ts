/** A vertical mouse wheel can browse overflowing tabs. Native horizontal gestures take precedence. */
export function scrollToolTabs(): () => void {
  let tabs: HTMLElement | null = null
  function wheel(e: WheelEvent): void {
    if (
      !tabs ||
      !e.cancelable ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.altKey ||
      e.deltaX ||
      !e.deltaY
    )
      return
    const unit =
      e.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? tabs.clientWidth
        : e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : 1
    const end = tabs.scrollWidth - tabs.clientWidth
    if (end === 0 || (e.deltaY > 0 ? tabs.scrollLeft >= end - 1 : tabs.scrollLeft <= 0)) return
    e.preventDefault()
    tabs.scrollLeft += e.deltaY * unit
  }
  function bind(next: HTMLElement | null): void {
    if (tabs === next) return
    tabs?.removeEventListener('wheel', wheel)
    tabs = next
    tabs?.addEventListener('wheel', wheel, { passive: false })
  }
  function enter(e: Event): void {
    if (e.target instanceof Element) bind(e.target.closest<HTMLElement>('.tools-tabs'))
  }
  bind(document.querySelector('.tools-tabs'))
  document.addEventListener('pointerover', enter)
  return () => {
    document.removeEventListener('pointerover', enter)
    bind(null)
  }
}
