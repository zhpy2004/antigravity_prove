import { render, screen, act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import { fileTarget } from '../../src/renderer/src/file-links'
import type { ManagerEvent } from '../../src/shared/types'
import type { FilePreview } from '../../src/shared/ipc-contract'
import { fakeApi } from './helpers'

test('recognizes file URLs, Windows paths and relative line references without handling external URLs', () => {
  expect(fileTarget('file:///C:/a%20b/foo.ts#L8-L12')).toEqual({ path: 'C:\\a b\\foo.ts', line: 8 })
  expect(fileTarget('/E:/test.ts:4:2')).toEqual({ path: 'E:\\test.ts', line: 4 })
  expect(fileTarget('src/a.ts:4')).toEqual({ path: 'src/a.ts', line: 4 })
  expect(fileTarget('notes.md', 'docs/topic.md')?.path).toBe('docs/notes.md')
  for (const link of [
    '#heading',
    'https://example.com',
    'javascript:alert(1)',
    'data:text/plain,abc',
    '%zz'
  ]) {
    expect(fileTarget(link)).toBeNull()
  }
})

test('links and rail open the same preview, ignore stale reads, and consume Escape before cancel', async () => {
  const api = fakeApi()
  const user = userEvent.setup()
  let emit: (event: ManagerEvent) => void
  api.onEvent.mockImplementation((cb) => {
    emit = cb
    return () => {}
  })
  api.listSessions.mockResolvedValue([{ sessionId: 's', title: 'Project', cwd: 'C:\\work' }])
  const delayed = Promise.withResolvers<FilePreview>()
  api.previewFile
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce({ kind: 'text', text: 'one\ntwo\nthree' })
    .mockResolvedValueOnce({ kind: 'markdown', text: '# Hello\n\n[Code](code.ts#L2)' })
  render(<App api={api} />)
  await user.click(await screen.findByRole('button', { name: 'Project' }))
  act(() => {
    emit({ sessionId: 's', type: 'host', event: { kind: 'turn_start', text: 'go' } })
    emit({
      sessionId: 's',
      type: 'update',
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: '[Notes](docs/notes.md) [Code](C:/work/code.ts:2)' }
      }
    })
    emit({
      sessionId: 's',
      type: 'update',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 't',
        kind: 'read',
        title: 'Read',
        locations: [{ path: 'C:\\work\\notes.md' }]
      }
    })
  })
  await user.click(await screen.findByRole('link', { name: 'Notes' }))
  expect(api.previewFile).toHaveBeenCalledWith('s', 'docs/notes.md')
  await user.click(screen.getByRole('link', { name: 'Code' }))
  expect(api.previewFile).toHaveBeenCalledWith('s', 'C:\\work\\code.ts')
  expect(await screen.findByText('two', { selector: 'mark' })).toBeInTheDocument()
  await act(async () => delayed.resolve({ kind: 'text', text: 'stale' }))
  expect(screen.queryByText('stale')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Expand preview' }))
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: 'Expand preview' })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(api.cancel).not.toHaveBeenCalled()
  expect(screen.queryByRole('complementary', { name: 'File preview' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'notes.md' }))
  const preview = within(screen.getByRole('complementary', { name: 'File preview' }))
  expect(await preview.findByRole('heading', { name: 'Hello' })).toBeInTheDocument()
  await user.click(preview.getByRole('button', { name: 'View source' }))
  expect(preview.getByText(/# Hello/)).toBeInTheDocument()
  await user.keyboard('{Escape}{Escape}')
  expect(api.cancel).toHaveBeenCalledTimes(1)
})
