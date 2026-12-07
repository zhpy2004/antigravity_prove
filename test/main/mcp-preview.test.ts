import { permissionView, mcpInputPreview } from '../../src/main/mcp-preview'
import type { RequestPermissionParams } from '../../src/shared/types'

const request: RequestPermissionParams = {
  sessionId: 's',
  toolCall: { toolCallId: 'call', name: 'mcp_demo_post' },
  options: [{ kind: 'allow_once', name: 'Allow', optionId: 'a' }]
}

test('preview merges both inputs, surfaces conflicts and excludes metadata', () => {
  const preview = mcpInputPreview({
    toolCallId: 'call',
    args: { url: 'https://b.invalid', method: 'POST', toolSummary: 'secret metadata' },
    rawInput: { url: 'https://a.invalid', limit: 5 }
  })
  expect(preview.args).toMatchObject({
    url: { args: 'https://b.invalid', rawInput: 'https://a.invalid' },
    method: 'POST',
    limit: 5
  })
  expect(preview.conflict).toBe(true)
  expect(preview.args).not.toHaveProperty('toolSummary')
})
test('sensitive values are masked recursively before IPC, even in URLs and auth headers', () => {
  const data = {
    url: 'https://user:DUMMY@a.invalid/path?access_token=DUMMY&offset=2',
    headers: { Authorization: 'DUMMY', 'X-Api-Key': 'DUMMY', Cookie: 'DUMMY' },
    rows: [{ accessToken: 'DUMMY', client_secret: 'DUMMY', password: 'DUMMY' }],
    body: 'DUMMY',
    extra: 'Bearer DUMMY'
  }
  const view = permissionView(
    {
      ...request,
      toolCall: { ...request.toolCall, rawInput: data, title: 'Open https://a.invalid/?key=DUMMY' }
    },
    null
  )
  expect(JSON.stringify(view)).not.toContain('DUMMY')
  expect(view.toolCall.args?.url).toContain('a.invalid/path')
  expect(view.toolCall.rawInput).toBeUndefined()
  expect(view.canRemember).toBe(false)
  expect(view.preview?.redacted).toBe(true)
})
test('large or deeply nested arguments have bounded previews and a visible truncation flag', () => {
  const huge = Array.from({ length: 1000 }, () => ({ value: 'x'.repeat(1000) }))
  const view = mcpInputPreview({ toolCallId: 'id', args: { huge } })
  expect(view.truncated).toBe(true)
  expect(JSON.stringify(view).length).toBeLessThan(30000)
  let nested: unknown = 'DUMMY'
  for (let i = 0; i < 10000; i++) nested = { nested }
  expect(mcpInputPreview({ toolCallId: 'id', args: { nested } }).truncated).toBe(true)
})
test('ordinary edits remain rememberable, protected paths and deny-only calls do not', () => {
  const ordinary = {
    ...request,
    toolCall: { toolCallId: 't', name: 'edit_file', args: { path: 'README.md' } }
  }
  expect(permissionView(ordinary, 'C:/p').canRemember).toBe(true)
  expect(permissionView({ ...ordinary, options: [] }, 'C:/p').canRemember).toBe(false)
  expect(permissionView(ordinary, 'C:/p/.git').canRemember).toBe(false)
})
