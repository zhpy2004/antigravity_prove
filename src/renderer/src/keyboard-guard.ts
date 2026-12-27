const OPEN_MODAL_SELECTOR = 'dialog[open], [role="dialog"][aria-modal="true"]'
const OPEN_OVERLAY_SELECTOR =
  'dialog[open], [role="dialog"][aria-modal="true"], [role="menu"], [role="listbox"]'
const EDITABLE_OR_POPUP_SELECTOR =
  'input, textarea, select, [role="dialog"], [role="menu"], [role="listbox"]'

function isVisibleOverlay(el: Element): boolean {
  return !el.closest('dialog:not([open]), [hidden]')
}

/** True when any native modal dialog, ARIA modal dialog, menu, or listbox is visibly open. */
export function hasOpenOverlay(): boolean {
  for (const el of document.querySelectorAll(OPEN_OVERLAY_SELECTOR)) {
    if (isVisibleOverlay(el)) return true
  }
  return false
}

/** True when focus is inside an editable control, popup, or while a modal/palette dialog is open. */
export function isEditableOrModal(target: EventTarget | null): boolean {
  for (const el of document.querySelectorAll(OPEN_MODAL_SELECTOR)) {
    if (isVisibleOverlay(el)) return true
  }
  if (!(target instanceof Element)) return false
  if (target.closest(EDITABLE_OR_POPUP_SELECTOR)) return true
  if (target.closest('[contenteditable]:not([contenteditable="false"])')) return true
  return target instanceof HTMLElement && target.isContentEditable
}
