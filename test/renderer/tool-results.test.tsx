import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToolRow } from '../../src/renderer/src/components/ToolRow'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import type { ToolItem, HostEvent } from '../../src/shared/types'

const item: ToolItem = {
  type: 'tool',
  id: 't',
  name: 'mcp_test',
  title: 'Preview',
  status: 'completed',
  paths: [],
  diffs: [],
  kind: 'other'
}

test.each(['x'.repeat(15000), 'row\n'.repeat(201)])(
  'bounded output %# expands, collapses and copies retained text',
  async (prefix) => {
    const user = userEvent.setup()
    const output = prefix + 'END'
    const { container } = render(<ToolRow item={{ ...item, output, exitCode: 1 }} />)
    await user.click(screen.getByRole('button', { name: 'Exit code 1 Preview' }))
    const pre = container.querySelector('pre')!
    expect(pre.textContent).not.toContain('END')
    expect(pre.textContent).toContain('[exit 1]')
    await user.click(screen.getByRole('button', { name: 'Show all' }))
    expect(pre.textContent).toContain('END')
    await user.click(screen.getByRole('button', { name: 'Collapse' }))
    expect(pre.textContent).not.toContain('END')
    await user.click(screen.getByRole('button', { name: 'Copy output' }))
    expect(await navigator.clipboard.readText()).toBe(output)
    expect(screen.getByText('Copied')).toBeInTheDocument()
  }
)

test('failed copy and omitted results are visible', async () => {
  const user = userEvent.setup()
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'))
  render(
    <ToolRow
      item={{ ...item, imagesOmitted: true, outputTruncated: true, output: 'x'.repeat(10000) }}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Preview' }))
  await user.click(screen.getByRole('button', { name: 'Copy output' }))
  expect(screen.getByText('Copy failed')).toBeInTheDocument()
  expect(screen.getByText(/Some images/)).toBeInTheDocument()
  expect(screen.getByText(/Result limit/)).toBeInTheDocument()
})

test('image decoding waits for expansion and a broken image shows a fallback', () => {
  render(
    <ToolRow item={{ ...item, images: [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }] }} />
  )
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Images/ }))
  const img = screen.getByRole('img', { name: 'Tool image 1' })
  expect(img.getAttribute('src')).toBe('data:image/png;base64,AAAA')
  fireEvent.error(img)
  expect(screen.getByText('Image unavailable')).toBeInTheDocument()
})

test('only live calls tick, survive partial updates, cross both thresholds and stop at completion', () => {
  vi.useFakeTimers()
  try {
    const start = Date.now()
    const call = {
      sessionUpdate: 'tool_call' as const,
      toolCallId: 't',
      status: 'in_progress' as const
    }
    expect(applyUpdate(emptyView('s'), call, start).items[0]).not.toHaveProperty('startedAt')
    const v = applyUpdate(emptyView('s', { running: true }), call, start)
    const next = applyUpdate(
      v,
      { sessionUpdate: 'tool_call_update', toolCallId: 't', title: 'changed' },
      start + 9000
    )
    const { rerender } = render(<ToolRow item={next.items[0] as ToolItem} />)
    act(() => vi.advanceTimersByTime(30000))
    expect(screen.getByText('30s')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Still waiting')
    act(() => vi.advanceTimersByTime(90000))
    expect(screen.getByRole('status')).toHaveTextContent('External actions may continue')
    const done = applyUpdate(next, { ...call, status: 'completed' }, Date.now())
    rerender(<ToolRow item={done.items[0] as ToolItem} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    const events: HostEvent[] = [
      { kind: 'turn_end', result: { stopReason: 'cancelled' } },
      { kind: 'turn_error', message: 'failed' },
      { kind: 'agent_exit', code: 1 }
    ]
    for (const e of events)
      expect((applyHostEvent(next, e).items[0] as ToolItem).startedAt).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})
