import { useCallback, useEffect, useState } from 'react'
import type { DevAction, DevSnapshot } from '../../../shared/dev-workspace'
import type { Dock } from './dev-dock'
import { useI18n } from '../i18n'
export function useWorkspace(
  { id, api }: Dock,
  profiles = false
): {
  state: DevSnapshot
  act: (a: DevAction) => Promise<DevSnapshot | undefined>
  error: string
  zh: boolean
} {
  const zh = useI18n().lang === 'zh'
  const [state, set] = useState<DevSnapshot>({ terminals: [] })
  const [error, fail] = useState('')
  const act = useCallback(
    async (a: DevAction) => {
      try {
        const next = await api.dev(id, a)
        if (!['bounds', 'hide', 'list', 'profiles', 'resize', 'input'].includes(a.kind)) fail('')
        if (!['bounds', 'hide', 'resize', 'input', 'capture'].includes(a.kind))
          set((old) => ({ ...old, ...next }))
        return next
      } catch (e) {
        const value = String(e)
        const reason = Object.entries({
          DEV_URL: ['仅允许本地 HTTP 或安全的 HTTPS 地址', 'Use local HTTP or HTTPS'],
          DEV_PORT: [
            '指定端口已被占用，请更换端口或直接输入地址。',
            'Port in use. Choose another port or enter the address.'
          ],
          DEV_RUNNING: ['服务已在运行', 'Server already running'],
          DEV_CONFIG: [
            '请检查 launch.json 的目录、命令和参数',
            'Check launch.json, folder and arguments'
          ],
          DEV_LIMIT: ['本会话最多保留 12 个终端或服务', 'Limit of 12 terminals and servers'],
          DEV_SHELL: ['无法启动，请检查程序和工作目录', 'Cannot start. Check program and folder'],
          DEV_PAGE: ['页面尚未就绪', 'Page is not ready']
        }).find(([k]) => value.includes(k))?.[1]
        fail(
          reason?.[zh ? 0 : 1] ??
            (zh ? '操作失败，请检查配置或进程状态。' : 'Check configuration or process state.')
        )
        return undefined
      }
    },
    [api, id, zh]
  )
  useEffect(() => {
    let alive = true
    const refresh = (): void => {
      if (alive) void act({ kind: 'list' })
    }
    const off = api.onHost((e) => {
      if (e.type === 'dev' && e.sessionId === id && e.event === 'changed') refresh()
    })
    queueMicrotask(() => {
      if (alive) void act({ kind: profiles ? 'profiles' : 'list' })
    })
    return () => {
      alive = false
      off()
    }
  }, [act, api, id, profiles])
  return { state, act, error, zh }
}
