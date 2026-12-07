import { mcpResult, resultBudget } from '../../src/main/mcp-result'
import { mcpTimelineUpdate } from '../../src/main/mcp-preview'
import { applyUpdate, emptyView } from '../../src/shared/transcript'
import type { ToolImage } from '../../src/shared/types'

const png: ToolImage = {
  type: 'image',
  mimeType: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
}

test('both screenshot shapes survive merge, links remain inert and output secrets are masked before IPC', () => {
  const update = mcpTimelineUpdate(
    {
      toolCallId: 't',
      name: 'mcp_preview_web',
      content: [
        png,
        { type: 'content', content: png },
        { type: 'content', content: { type: 'text', text: '{"access_token":"DUMMY"}' } },
        { type: 'resource_link', uri: 'https://user:DUMMY@host/path?query=DUMMY' }
      ],
      rawOutput: { exit_code: 0 }
    },
    'tool_call'
  )
  expect(JSON.stringify(update)).not.toContain('DUMMY')
  const v = applyUpdate(emptyView('session'), update)
  const final = applyUpdate(v, {
    sessionUpdate: 'tool_call_update',
    toolCallId: 't',
    status: 'completed'
  })
  expect(final.items[0]).toMatchObject({
    images: [png, png],
    output: expect.stringContaining('host/path'),
    exitCode: 0
  })
})

test('invalid, oversized, or unsupported screenshots do not cross IPC', () => {
  const huge = Buffer.from(png.data, 'base64')
  huge.writeUInt32BE(999999, 16)
  for (const bad of [
    { mimeType: 'image/svg+xml' },
    { mimeType: 'image/jpeg' },
    { data: huge.toString('base64') },
    { data: 'data:image/png;base64,abcd' },
    { data: 'A'.repeat(5 * 1024 * 1024) }
  ]) {
    expect(mcpResult({ toolCallId: 'x', content: [{ ...png, ...bad }] })).toEqual({
      imagesOmitted: true
    })
  }
})

test('a call and the whole replay have independent budgets and never pass on raw metadata', () => {
  const budget = resultBudget()
  budget.count = 5
  budget.text = 256 * 1024 + 3
  const first = mcpResult(
    {
      toolCallId: 'a',
      content: Array(8).fill(png),
      rawOutput: { output: 'X'.repeat(300000), exit_code: 1, ...{ unused: 'DUMMY' } }
    },
    budget
  )
  expect(first.content).toHaveLength(4)
  expect(first.imagesOmitted).toBe(true)
  expect(first.outputTruncated).toBe(true)
  expect(first.rawOutput?.output).toHaveLength(256 * 1024)
  expect(JSON.stringify(first)).not.toContain('DUMMY')
  const next = mcpResult(
    { toolCallId: 'b', content: [png, png, { type: 'text', text: 'hello' }] },
    budget
  )
  expect(next.content).toHaveLength(1)
  expect(next.rawOutput?.output).toBe('hel')
  expect(next.outputTruncated).toBe(true)
  expect(mcpResult({ toolCallId: 'c', content: [png] }, budget)).toEqual({ imagesOmitted: true })
})

test('raw output wins over duplicate text, preserving bounded diffs and exit code', () => {
  const diff = { type: 'diff' as const, path: 'file', oldText: 'previous', newText: 'after' }
  const out = mcpResult({
    toolCallId: 'a',
    rawOutput: { output: 'Bearer DUMMY', exit_code: 2 },
    content: [{ type: 'text', text: 'DUMMY' }, diff]
  })
  expect(out.content).toEqual([diff])
  expect(out.rawOutput?.exit_code).toBe(2)
  expect(JSON.stringify(out)).not.toContain('DUMMY')
})

test('a text limit cutting through a JSON credential does not expose a prefix', () => {
  const budget = { ...resultBudget(), text: 19 }
  const result = mcpResult(
    { toolCallId: 't', rawOutput: { output: '{"token":"DUMMY-STILL-GOING"}' } },
    budget
  )
  expect(result.outputTruncated).toBe(true)
  expect(result.rawOutput?.output).not.toContain('DUMMY')
})
