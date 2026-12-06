import { useState, type MouseEvent } from 'react'
import type { AgyApi } from '../../../shared/ipc-contract'
import { folderName } from '../../../shared/paths'
import { useI18n } from '../i18n'
import { copyText, runPluginItem } from '../menu-actions'
import { SlotBoundary, usePlugins, useToast } from '../plugins/PluginProvider'
import { Icon } from './Icon'
import { ContextMenu, type ContextMenuItem } from './SelectionMenu'

interface PathMenuState {
  sessionId: string
  path: string
  x: number
  y: number
  directory?: boolean
  resolved?: string
}

/** Shared by chat links, the files card and the preview, including nested directory entries. */
export function usePathMenu(
  api: AgyApi,
  sessionId: string,
  plugins = false
): {
  context(e: MouseEvent<HTMLElement>, fallback?: string): void
  show(e: MouseEvent<HTMLElement>, path: string): void
  explore(path: string): void
  popup: React.JSX.Element | null
  active?: string
} {
  const { t, lang } = useI18n()
  const toast = useToast()
  const { enabled } = usePlugins()
  const [menu, setMenu] = useState<PathMenuState | null>(null)
  if (menu && menu.sessionId !== sessionId) setMenu(null)
  const explore = (path: string): void => {
    void api.explorePath(sessionId, path).catch(() => toast({ text: t('exploreFailed') }))
  }
  function show(e: MouseEvent<HTMLElement>, path: string): void {
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const pointer = e.type === 'contextmenu' && (e.clientX !== 0 || e.clientY !== 0)
    const next = {
      sessionId,
      path,
      x: pointer ? e.clientX : rect.left,
      y: pointer ? e.clientY : rect.bottom
    }
    setMenu(next)
    // A late lookup must not reopen a dismissed menu or change a different target.
    void api
      .previewPathInfo(sessionId, path)
      .then((info) => {
        if (info.kind !== 'error') {
          setMenu((current) =>
            current === next
              ? { ...next, directory: info.kind === 'directory', resolved: info.path }
              : current
          )
        }
      })
      .catch(() => {})
  }
  function context(e: MouseEvent<HTMLElement>, fallback?: string): void {
    if (e.defaultPrevented) return
    const path =
      (e.target as Element).closest<HTMLElement>('[data-local-path]')?.dataset.localPath ?? fallback
    if (path) show(e, path)
  }
  function popup(): React.JSX.Element | null {
    if (!menu || menu.sessionId !== sessionId) return null
    const { path } = menu
    const items: ContextMenuItem[] = [
      {
        id: 'explore',
        label: t(menu.directory ? 'openInExplorer' : 'revealInFolder'),
        icon: <Icon name="folder" size={14} />,
        run: () => explore(path)
      },
      {
        id: 'copy',
        label: t('copyPath'),
        icon: <Icon name="copy" size={14} />,
        run: () =>
          void copyText(menu.resolved ?? path).then((ok) =>
            toast({ text: t(ok ? 'copied' : 'copyFailed') })
          )
      }
    ]
    if (plugins) {
      for (const p of enabled) {
        for (const it of p.slots.fileMenuItems ?? []) {
          items.push({
            id: p.manifest.id + ':' + it.id,
            label: it.label[lang],
            icon: it.icon ? (
              <SlotBoundary pluginId={p.manifest.id}>{it.icon}</SlotBoundary>
            ) : undefined,
            run: () => runPluginItem(p.manifest.id, () => it.run({ sessionId, path }))
          })
        }
      }
    }
    return (
      <ContextMenu
        items={items}
        position={menu}
        label={t('fileMenuFor', { name: folderName(path) })}
        onClose={() => setMenu(null)}
      />
    )
  }
  return { context, show, explore, popup: popup(), active: menu?.path }
}
