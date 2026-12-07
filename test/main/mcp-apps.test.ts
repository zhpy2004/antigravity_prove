import { McpApps } from '../../src/main/mcp-apps'
import { WidgetPreview } from '../../src/main/widget-preview'
const tool = (name: string, ui: Record<string, unknown>) => ({
  name,
  inputSchema: { type: 'object' as const },
  _meta: { ui }
})
const uri = 'ui://demo/app.html'
function fixture() {
  const apps = new McpApps('demo', ['off'])
  const rows = apps.index(
    [
      tool('view', { resourceUri: uri }),
      tool('model', { visibility: ['model'] }),
      tool('edit', { visibility: ['app'] }),
      tool('off', {})
    ],
    true
  )
  apps.capture('view', { a: 1 }, { content: [{ type: 'text', text: 'demo' }] })
  const widgets = new WidgetPreview()
  const request = vi.fn(async (method: string) =>
    method === 'resources/read'
      ? {
          contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: '<button>test</button>' }]
        }
      : { content: [] }
  )
  const confirm = vi.fn(async () => true)
  const id = apps.cards()[0].id
  return { apps, rows, id, widgets, request, confirm }
}
test('app-only tools stay off the model, only advertised app-visible tools can be called after opening', async () => {
  const { apps, rows, id, widgets, request, confirm } = fixture()
  expect(rows.map((t) => t.name)).toEqual(['view', 'model'])
  apps.capture('view', { a: 1 }, { content: [{ type: 'text', text: 'demo' }] })
  expect(apps.cards()).toHaveLength(1)
  expect(apps.modelAllowed('edit')).toBe(false)
  expect(apps.modelAllowed('unknown')).toBe(false)
  expect(apps.modelAllowed('off')).toBe(false)
  const call = (name: string) =>
    apps.act({ kind: 'call', id, name, args: {} }, widgets, request, confirm, () => true)
  await expect(call('edit')).rejects.toThrow()
  const { view } = await apps.act({ kind: 'open', id }, widgets, request, confirm, () => true)
  expect(view?.input).toEqual({ a: 1 })
  expect(await widgets.serve(view!.url).text()).toContain('<button>test</button>')
  for (const name of ['model', 'off', 'forged']) await expect(call(name)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(1)
  expect(await call('edit')).toEqual({ result: { content: [] } })
  expect(confirm).toHaveBeenCalledTimes(2)
  apps.clear()
  await expect(call('edit')).rejects.toThrow()
})
test('revocation during approval, forged handles and wrong MIME never publish an app', async () => {
  const { apps, id, widgets, request, confirm } = fixture()
  let live = true
  confirm.mockImplementationOnce(async () => {
    live = false
    return true
  })
  const open = (key: string) =>
    apps.act({ kind: 'open', id: key }, widgets, request, confirm, () => live)
  await expect(open(id)).rejects.toThrow()
  live = true
  await expect(open('unknown')).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce({ contents: [{ uri, mimeType: 'text/html', text: 'wrong' }] })
  await expect(open(id)).rejects.toThrow()
})

test('declared app entrypoints call the tool with empty input, scope callbacks and allow only approved origins', async () => {
  const { apps, widgets } = fixture()
  const entries = [
    { type: 'aux_pane', title: 'Tasks' },
    { type: 'global' },
    { type: 'fake' },
    { type: 'global' }
  ]
  const ext = { 'com.google.antigravity/ui': { entrypoints: entries } }
  const t = tool('board', { resourceUri: uri, visibility: ['app'] })
  expect(
    apps
      .index(
        [
          { ...t, _meta: { ...t._meta, ...ext } },
          { ...tool('ignored', {}), _meta: ext }
        ],
        true
      )
      .map((t) => t.name)
  ).toEqual(['ignored'])
  const [pane, global] = apps.entries()
  expect(apps.entries().map((x) => x.title)).toEqual(['Tasks', 'board'])
  const request = vi.fn(async (method: string) =>
    method === 'tools/call'
      ? { content: [] }
      : {
          contents: [
            {
              uri,
              mimeType: 'text/html;profile=mcp-app',
              text: '<main>Hi</main>',
              _meta: {
                ui: {
                  prefersBorder: false,
                  csp: {
                    connectDomains: [
                      'https://example.org',
                      'https://x.com; script-src *',
                      'https://127.0.0.1:5000/path',
                      'file://bad',
                      "'unsafe-eval'"
                    ],
                    resourceDomains: ['https://*.example.org']
                  }
                }
              }
            }
          ]
        }
  )
  const confirm = vi.fn(async () => true)
  const host = {
    message: vi.fn(async () => 'child'),
    file: vi.fn(async () => 'file'),
    link: vi.fn(async () => {})
  }
  const act = (a: Parameters<typeof apps.act>[0]) =>
    apps.act(a, widgets, request, confirm, () => true, host)
  const v = (await act({ kind: 'launch', id: pane.id })).view!
  expect(request).toHaveBeenCalledWith('tools/call', { name: 'board', arguments: {} })
  expect(v.border).toBe(false)
  const policy = widgets.serve(v.url).headers.get('Content-Security-Policy')!
  expect(policy).toContain('connect-src https://example.org')
  expect(policy).toContain('https://*.example.org')
  expect(policy).not.toMatch(/127\.0|unsafe-eval|x\.com|file:/)
  expect(confirm).toHaveBeenCalledWith(
    'mcpAppNetwork',
    expect.stringContaining('https://example.org')
  )
  const id = v.id!
  await expect(act({ kind: 'link', id, url: 'file:///private' })).rejects.toThrow()
  await act({ kind: 'link', id, url: 'https://example.com' })
  expect(host.link).toHaveBeenCalledWith('https://example.com/')
  await expect(act({ kind: 'context', id, blocks: [{ type: 'image' }] })).rejects.toThrow()
  expect(await act({ kind: 'context', id, blocks: [{ type: 'text', text: 'note' }] })).toEqual({
    context: 'note'
  })
  expect(await act({ kind: 'context', id, blocks: [] })).toEqual({ context: '' })
  expect(await act({ kind: 'message', id, text: 'Hi', newConversation: true })).toEqual({
    conversationId: 'child'
  })
  const g = (await act({ kind: 'launch', id: global.id })).view!
  for (const action of [
    { kind: 'message', text: 'Hi' },
    { kind: 'context', blocks: [] },
    { kind: 'file', url: 'file:///file' }
  ] as const) {
    await expect(act({ ...action, id: g.id! } as Parameters<typeof act>[0])).rejects.toThrow()
  }
  expect(host.message).toHaveBeenCalledTimes(1)
  await act({ kind: 'close', id })
  await expect(act({ kind: 'message', id, text: 'again' })).rejects.toThrow()
  expect(apps.owns(id)).toBe(false)
})

test('large tool output keeps input and omits result, closing interrupts an in-flight tool', async () => {
  const { apps, widgets, confirm, request } = fixture()
  apps.capture('view', { ok: true }, { content: 'x'.repeat(1024 * 1024) })
  const id = apps.cards().at(-1)!.id
  const { view } = await apps.act({ kind: 'open', id }, widgets, request, confirm, () => true)
  expect(view?.input).toEqual({ ok: true })
  expect(view?.result).toBeUndefined()
  let entered!: () => void
  const started = new Promise<void>((r) => {
    entered = r
  })
  const pending = apps.act(
    { kind: 'call', id, name: 'edit', args: {} },
    widgets,
    (_m, _p, signal) =>
      new Promise((_ok, reject) => {
        signal?.addEventListener('abort', () => reject(Error('closed')))
        entered()
      }),
    confirm,
    () => true
  )
  await started
  await apps.act({ kind: 'close', id }, widgets, request, confirm, () => true)
  await expect(pending).rejects.toThrow('closed')
})

test('open auxiliary view receives a newer tool result once without a duplicate chat card', async () => {
  const { apps, widgets, request, confirm } = fixture()
  const t = tool('pane', { resourceUri: uri })
  apps.index(
    [
      {
        ...t,
        _meta: { ...t._meta, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane' }] } }
      }
    ],
    true
  )
  const act = (a: Parameters<typeof apps.act>[0]) =>
    apps.act(a, widgets, request, confirm, () => true)
  const v = await act({ kind: 'launch', id: apps.entries()[0].id })
  const id = v.view!.id!
  apps.capture('pane', { n: 2 }, { content: [], structuredContent: { n: 2 } })
  expect(apps.cards().some((c) => c.tool === 'pane')).toBe(false)
  expect(await act({ kind: 'sync', id, revision: 0 })).toMatchObject({
    update: { input: { n: 2 }, revision: 1, result: { structuredContent: { n: 2 } } }
  })
  expect(await act({ kind: 'sync', id, revision: 1 })).toEqual({})
  await act({ kind: 'close', id })
  await expect(act({ kind: 'sync', id, revision: 0 })).rejects.toThrow()
})
