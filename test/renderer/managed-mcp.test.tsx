import { act, render, screen, within, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { Composer } from '../../src/renderer/src/components/Composer'
import { fakeApi, turn1View } from './helpers'

// jsdom lacks the native dialog methods. Chromium covers focus trapping and Escape.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

const sample = {
  id: 'docs',
  command: 'C:\\Tools\\node.exe',
  args: ['server file.js'],
  env: ['DOCS_KEY'],
  enabled: false,
  defaultOn: false
}

async function setup() {
  const api = fakeApi()
  api.managedMcp.mockResolvedValue([sample])
  const user = userEvent.setup()
  render(<App api={api} />)
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  await user.click(screen.getByRole('tab', { name: 'Extensions' }))
  await user.click(screen.getByRole('tab', { name: 'MCP' }))
  await screen.findByText('docs')
  return { api, user }
}

test('assistant changes refresh the open settings inventory without reopening the tab', async () => {
  const { api } = await setup()
  api.managedMcp.mockResolvedValue([{ ...sample, id: 'added-by-assistant' }])
  act(() => {
    for (const [listener] of api.onHost.mock.calls) listener({ type: 'mcp' })
  })
  expect(await screen.findByText('added-by-assistant')).toBeInTheDocument()
  expect(screen.queryByText('docs')).toBeNull()
  api.extension.mockClear()
  act(() => {
    for (const [listener] of api.onHost.mock.calls) listener({ type: 'extensions-changed' })
  })
  await waitFor(() =>
    expect(api.extension).toHaveBeenCalledWith(expect.objectContaining({ kind: 'catalog' }))
  )
})

test('local stdio form keeps arguments separate, never enables on save, and surfaces launch errors', async () => {
  const { api, user } = await setup()
  expect(screen.queryByText('DOCS_KEY')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Add server' }))
  const form = within(screen.getByRole('dialog'))
  fireEvent.change(form.getByLabelText('Server ID'), { target: { value: 'new' } })
  fireEvent.change(form.getByLabelText(/^Executable/), { target: { value: sample.command } })
  fireEvent.change(form.getByLabelText(/^Arguments/), {
    target: { value: 'file with spaces.js\n--stdio' }
  })
  fireEvent.change(form.getByLabelText(/^Environment/), { target: { value: 'DOCS_KEY' } })
  await user.click(form.getByRole('button', { name: 'Save' }))
  expect(api.changeMcp).toHaveBeenCalledWith({
    kind: 'save',
    editing: false,
    draft: {
      id: 'new',
      command: sample.command,
      args: ['file with spaces.js', '--stdio'],
      env: ['DOCS_KEY'],
      defaultOn: false
    }
  })
  api.changeMcp.mockRejectedValueOnce(new Error('MCP_CONFLICT'))
  await user.click(screen.getByRole('switch', { name: 'docs' }))
  expect(await screen.findByText(/conflicts with another service/)).toBeInTheDocument()
  expect(screen.getByRole('switch', { name: 'docs' })).not.toBeChecked()
})

test('managed servers are searchable and deletion requires a second action', async () => {
  const { api, user } = await setup()
  await user.type(screen.getByRole('searchbox', { name: /Search servers/ }), 'NODE')
  expect(screen.getByText('docs')).toBeInTheDocument()
  expect(screen.queryByText('agyhost')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Manage docs' }))
  const form = within(screen.getByRole('dialog'))
  expect(form.getByLabelText(/^Arguments/)).toHaveValue('server file.js')
  await user.click(form.getByRole('button', { name: 'Remove' }))
  expect(api.changeMcp).not.toHaveBeenCalled()
  await user.click(form.getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(api.changeMcp).toHaveBeenCalledWith({ kind: 'remove', id: 'docs' }))
})

test('mode menu targets only the active session and reports deferred choices', async () => {
  const api = fakeApi()
  api.sessionMcp
    .mockResolvedValueOnce([{ id: 'docs', on: false, state: 'off' }])
    .mockResolvedValue([{ id: 'docs', on: true, state: 'pending' }])
  api.setSessionMcp.mockResolvedValue('deferred')
  const user = userEvent.setup()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const mode = screen.getByRole('button', { name: 'Permission mode' })
  await user.click(mode)
  await user.click(await screen.findByRole('menuitemcheckbox', { name: /docs/ }))
  expect(api.setSessionMcp).toHaveBeenCalledWith('s1', 'docs', true)
  await user.click(mode)
  expect(
    await screen.findByRole('menuitemcheckbox', { name: /docs.*after this turn/i })
  ).toBeChecked()
})

test('a blocked server retries removal and unsupported switches explain why they are unavailable', async () => {
  const api = fakeApi()
  api.sessionMcp
    .mockResolvedValueOnce([{ id: 'docs', on: true, state: 'blocked', issue: 'MCP_REVOKED' }])
    .mockResolvedValueOnce([
      { id: 'docs', on: false, state: 'off', disabled: true, issue: 'MCP_NO_LOAD' }
    ])
  const user = userEvent.setup()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const mode = screen.getByRole('button', { name: 'Permission mode' })
  await user.click(mode)
  await user.click(await screen.findByRole('menuitemcheckbox', { name: /docs.*Retry removal/ }))
  expect(api.setSessionMcp).toHaveBeenCalledWith('s1', 'docs', false)
  await user.click(mode)
  const disabled = await screen.findByRole('menuitemcheckbox', { name: /docs.*cannot reload/ })
  expect(disabled).toHaveAttribute('aria-disabled', 'true')
  await user.click(disabled)
  expect(api.setSessionMcp).toHaveBeenCalledTimes(1)
})

test('HTTP saves environment names only and saved connections expose tool controls', async () => {
  const { api, user } = await setup()
  await user.click(screen.getByRole('button', { name: 'Add server' }))
  let d = within(screen.getByRole('dialog'))
  await user.selectOptions(d.getByLabelText('Transport'), 'http')
  fireEvent.change(d.getByLabelText('Server ID'), { target: { value: 'remote' } })
  fireEvent.change(d.getByLabelText('Endpoint URL'), {
    target: { value: 'https://example.org/mcp' }
  })
  await user.selectOptions(d.getByLabelText('Authentication'), 'bearer')
  fireEvent.change(d.getByLabelText('Bearer token environment variable'), {
    target: { value: 'SERVER_TOKEN' }
  })
  await user.click(d.getByRole('button', { name: 'Save' }))
  expect(api.changeMcp).toHaveBeenCalledWith({
    kind: 'save',
    editing: false,
    draft: {
      id: 'remote',
      transport: 'http',
      command: 'https://example.org/mcp',
      auth: 'bearer',
      env: ['SERVER_TOKEN'],
      args: [],
      defaultOn: false
    }
  })
  api.managedMcp.mockResolvedValue([{ ...sample, enabled: true }])
  api.inspectMcp.mockResolvedValue({
    inventory: {
      checkedAt: 123,
      tools: [{ name: 'export_report' }],
      resources: [],
      prompts: [],
      templates: []
    }
  })
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(screen.getByRole('switch', { name: 'docs' })).toBeChecked())
  await user.click(screen.getByRole('button', { name: 'Manage docs' }))
  d = within(screen.getByRole('dialog'))
  await user.click(d.getByRole('button', { name: 'Test connection' }))
  expect(api.inspectMcp).toHaveBeenCalledWith({ id: 'docs', kind: 'inspect' })
  await user.click(await d.findByRole('checkbox', { name: /export_report/ }))
  await user.click(d.getByRole('button', { name: 'Save' }))
  expect(api.changeMcp).toHaveBeenLastCalledWith(
    expect.objectContaining({
      draft: expect.objectContaining({ disabledTools: ['export_report'] })
    })
  )
})
test('skill viewer reads files by opaque key and native plugin operations reach the typed bridge', async () => {
  const api = fakeApi()
  api.extension.mockImplementation(async (a) =>
    a.kind === 'catalog'
      ? {
          skills: [
            {
              scope: 'personal',
              key: 'opaque',
              path: 'C:/test/report/SKILL.md',
              name: 'report',
              description: 'Organize documents',
              enabled: true
            }
          ]
        }
      : a.kind === 'read'
        ? {
            detail: {
              text: 'Sample instructions',
              revision: 'rev',
              files: ['SKILL.md', 'references/help.md']
            }
          }
        : {}
  )
  api.agyCli.mockImplementation(async (command) => ({
    command,
    ok: true,
    text: '',
    data:
      command === 'plugins' ? [{ name: 'sample-plugin', enabled: true, skills: ['report'] }] : [],
    fetchedAt: 1
  }))
  const user = userEvent.setup()
  render(<App api={api} />)
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  await user.click(screen.getByRole('tab', { name: 'Extensions' }))
  await user.click(await screen.findByText('report'))
  await user.click(screen.getByRole('button', { name: 'Instructions & files' }))
  const d = within(screen.getByRole('dialog'))
  await d.findByText('Sample instructions')
  await user.selectOptions(d.getByLabelText('File'), 'references/help.md')
  expect(api.extension).toHaveBeenLastCalledWith(
    expect.objectContaining({ kind: 'read', key: 'opaque', file: 'references/help.md' })
  )
  await user.click(d.getByRole('button', { name: 'Close' }))
  await user.click(screen.getByRole('tab', { name: 'Plugins' }))
  await user.click(await screen.findByRole('button', { name: 'Disable' }))
  expect(api.extension).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'plugin', op: 'disable', target: 'sample-plugin' })
  )
})
