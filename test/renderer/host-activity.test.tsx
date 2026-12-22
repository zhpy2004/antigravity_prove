import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { applyHostEvent, applyUpdate, emptyView } from '../../src/shared/transcript'
import type { AcpToolCall, SessionView } from '../../src/shared/types'
import { fakeApi, fx } from './helpers'

const wrapper: AcpToolCall = {
  toolCallId: 'call-1',
  name: 'call_mcp_tool',
  title: 'MCP Tool update_plan',
  kind: 'execute'
}

function requested(call: AcpToolCall, auto = true, view = emptyView('s')): SessionView {
  const pending = applyHostEvent(view, {
    kind: 'permission',
    params: { ...fx('permission-write.json'), toolCall: call },
    autoApproved: auto ? true : undefined,
    requestKey: 'request'
  })
  return auto
    ? applyHostEvent(pending, {
        kind: 'permission_resolved',
        requestKey: 'request',
        resolution: 'auto'
      })
    : pending
}

test.each(['update_plan', 'ask_choices', 'wrap_up'])(
  'the wrapped host tool %s and its auto-approval never create an activity row',
  (name) => {
    const view = applyUpdate(emptyView('s'), {
      sessionUpdate: 'tool_call',
      ...wrapper,
      title: 'MCP Tool ' + name,
      args: { ServerName: 'agyhost', ToolName: name },
      status: 'in_progress'
    })
    const auto = requested({ name: 'call_mcp_tool', toolCallId: wrapper.toolCallId }, true, view)
    const api = fakeApi()
    const { rerender } = render(<Chat api={api} view={auto} />)
    expect(screen.queryByTestId('tool-row')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Work details' })).toBeNull()
    const done = applyUpdate(auto, {
      sessionUpdate: 'tool_call_update',
      toolCallId: wrapper.toolCallId,
      status: 'completed'
    })
    rerender(<Chat api={api} view={done} />)
    expect(screen.queryByRole('button', { name: 'Work details' })).toBeNull()
    expect(done.items).toHaveLength(2)
  }
)

test('an auto-approved wrapper with only a host tool title does not flash a pending request', () => {
  const auto = applyHostEvent(emptyView('s'), {
    kind: 'permission',
    autoApproved: true,
    requestKey: 'request',
    params: { ...fx('permission-write.json'), toolCall: wrapper }
  })
  render(<Chat api={fakeApi()} view={auto} />)
  expect(screen.queryByTestId('permission-card')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Work details' })).toBeNull()
})

test('server identity overrides a lookalike title, unknown tools remain visible', async () => {
  const view = applyUpdate(emptyView('s'), {
    sessionUpdate: 'tool_call',
    ...wrapper,
    status: 'completed',
    rawInput: { server_name: 'third-party', tool_name: 'update_plan' }
  })
  const other = requested({ name: 'call_mcp_tool', toolCallId: 'unknown' }, true, view)
  render(<Chat api={fakeApi()} view={other} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  expect(screen.getByTestId('tool-row')).toHaveTextContent('MCP Tool update_plan')
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Allowed automatically')
})

test('manual approval and a failed call cannot disappear with host housekeeping', () => {
  const manual = requested(wrapper, false)
  const view = applyUpdate(manual, {
    sessionUpdate: 'tool_call',
    ...wrapper,
    status: 'failed'
  })
  render(<Chat api={fakeApi()} view={view} />)
  expect(screen.getByTestId('permission-card')).toBeVisible()
  expect(screen.getByTestId('tool-row')).toHaveTextContent('Failed')
})

test('a foreign server in args wins even if the permission and later updates omit it', async () => {
  const auto = requested(wrapper)
  const partial = applyUpdate(auto, {
    sessionUpdate: 'tool_call',
    ...wrapper,
    status: 'in_progress',
    args: { serverName: 'external', toolName: 'update_plan' }
  })
  const view = applyUpdate(partial, {
    sessionUpdate: 'tool_call_update',
    toolCallId: wrapper.toolCallId,
    status: 'completed'
  })
  render(<Chat api={fakeApi()} view={view} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  expect(screen.getByTestId('tool-row')).toHaveTextContent(wrapper.title!)
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Allowed automatically')
})

test('a permission with a host summary also identifies a title-less call, without hiding other work', async () => {
  const auto = requested({
    ...wrapper,
    title: undefined,
    args: { toolSummary: 'MCP Tool ask_choices' }
  })
  const hidden = applyUpdate(auto, {
    sessionUpdate: 'tool_call',
    ...wrapper,
    title: undefined,
    status: 'completed'
  })
  const mixed = applyUpdate(hidden, {
    sessionUpdate: 'tool_call',
    toolCallId: 'plugin',
    name: 'mcp_agyhost_plugin_update_plan',
    title: 'Update plugin plan',
    status: 'completed',
    kind: 'other'
  })
  render(<Chat api={fakeApi()} view={mixed} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  expect(screen.getAllByTestId('tool-row')).toHaveLength(1)
  expect(screen.getByTestId('tool-row')).toHaveTextContent('Update plugin plan')
  expect(screen.queryByTestId('permission-card')).toBeNull()
})

test('a bare argument from an unidentified server is insufficient to hide a call', () => {
  const view = applyUpdate(emptyView('s'), {
    sessionUpdate: 'tool_call',
    ...wrapper,
    title: 'External service',
    status: 'in_progress',
    args: { tool_name: 'wrap_up' }
  })
  render(<Chat api={fakeApi()} view={view} />)
  expect(screen.getByTestId('tool-row')).toBeVisible()
})

test('host arguments identify a call without a title, but a manual denial stays inspectable in work details', async () => {
  const call = {
    ...wrapper,
    title: undefined,
    args: { server_name: 'agyhost', tool_name: 'wrap_up' }
  }
  const view = applyUpdate(requested(call, false), {
    sessionUpdate: 'tool_call',
    ...call,
    status: 'completed'
  })
  const denied = applyHostEvent(view, {
    kind: 'permission_resolved',
    requestKey: 'request',
    resolution: 'denied'
  })
  render(<Chat api={fakeApi()} view={denied} />)
  await userEvent.click(screen.getByRole('button', { name: 'Work details' }))
  expect(screen.queryByTestId('tool-row')).toBeNull()
  expect(screen.getByTestId('permission-card')).toHaveTextContent('Denied')
})
