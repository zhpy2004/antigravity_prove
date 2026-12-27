import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import { fakeApi, turn1View } from './helpers'

function setup(api = fakeApi()) {
  api.searchFiles.mockImplementation(async (_cwd: string, q: string) =>
    ['src/parser.ts', 'docs/parsing.md'].filter((f) => f.includes(q))
  )
  return api
}

test('@ searches the session folder and inserts the chosen file as a reference', async () => {
  const api = setup()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(box, 'fix @par')
  await waitFor(() => expect(api.searchFiles).toHaveBeenCalledWith('C:\\work\\proj', 'par'))
  const list = await screen.findByRole('listbox', { name: 'Files' })
  expect(list).toHaveTextContent('src/parser.ts')
  await userEvent.keyboard('{Enter}')
  expect(box).toHaveValue('fix @src/parser.ts ')
  await userEvent.type(box, 'please{Enter}')
  expect(api.send).toHaveBeenCalledWith('s1', 'fix @src/parser.ts please', [
    { kind: 'file', path: 'C:\\work\\proj\\src\\parser.ts', name: 'parser.ts' }
  ])
})

test('typing narrows with a short pause between searches', async () => {
  const api = setup()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '@parsing')
  await screen.findByText('docs/parsing.md')
  // one search per pause, not one per keystroke
  expect(api.searchFiles.mock.calls.length).toBeLessThan(8)
})

test('Esc closes the file list without interrupting a running turn', async () => {
  const api = setup()
  const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
  render(<Composer view={running} sessionId="s1" api={api} queue={[]} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '@par')
  await screen.findByRole('listbox', { name: 'Files' })
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('listbox', { name: 'Files' })).toBeNull()
  expect(api.cancel).not.toHaveBeenCalled()
})

test('the welcome screen offers @ only once a folder is chosen', async () => {
  const api = setup()
  render(<Welcome api={api} onCreated={vi.fn()} />)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '@par')
  await new Promise((r) => setTimeout(r, 250))
  expect(api.searchFiles).not.toHaveBeenCalled()
})

test('cursor-aware @ triggers mid-prompt and replaces only the active token', async () => {
  const api = setup()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
  await userEvent.type(box, 'fix  later')
  await userEvent.type(box, '@par', { initialSelectionStart: 4, initialSelectionEnd: 4 })
  await waitFor(() => expect(api.searchFiles).toHaveBeenCalledWith('C:\\work\\proj', 'par'))
  await screen.findByRole('listbox', { name: 'Files' })
  await userEvent.keyboard('{Enter}')
  expect(box).toHaveValue('fix @src/parser.ts later')
  expect(box.selectionStart).toBe('fix @src/parser.ts '.length)
})

test('@ queries Workspace Scope additionalDirectories and keeps absolute extra-dir paths intact', async () => {
  const api = fakeApi()
  api.searchFiles.mockResolvedValue(['C:/work/shared/util.ts'])
  const view = { ...turn1View(), additionalDirectories: ['C:\\work\\shared'] }
  render(<Composer view={view} sessionId="s1" api={api} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(box, 'check @util')
  await waitFor(() =>
    expect(api.searchFiles).toHaveBeenCalledWith('C:\\work\\proj', 'util', ['C:\\work\\shared'])
  )
  await screen.findByRole('listbox', { name: 'Files' })
  await userEvent.keyboard('{Enter}')
  expect(box).toHaveValue('check @C:/work/shared/util.ts ')
  await userEvent.type(box, '{Enter}')
  expect(api.send).toHaveBeenCalledWith('s1', 'check @C:/work/shared/util.ts ', [
    { kind: 'file', path: 'C:\\work\\shared\\util.ts', name: 'util.ts' }
  ])
})

test('deleting inline @ token removes linked chip, and removing linked chip removes inline @ token without touching manual attachments', async () => {
  const api = setup()
  render(<Composer view={turn1View()} sessionId="s1" api={api} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement
  // Add a manual file via file picker
  api.pickFiles.mockResolvedValue(['C:\\work\\proj\\manual.txt'])
  await userEvent.click(screen.getByRole('button', { name: 'Attach files' }))
  expect(await screen.findByRole('button', { name: 'Remove attachment: manual.txt' })).toBeTruthy()

  // Pick a mention-linked file
  await userEvent.type(box, 'fix @par')
  await screen.findByRole('listbox', { name: 'Files' })
  await userEvent.keyboard('{Enter}')
  expect(box).toHaveValue('fix @src/parser.ts ')
  expect(screen.getByRole('button', { name: 'Remove attachment: parser.ts' })).toBeInTheDocument()

  // Deleting inline @src/parser.ts removes its linked chip while leaving manual.txt intact
  await userEvent.type(box, '{Backspace}{Backspace}')
  expect(screen.queryByRole('button', { name: 'Remove attachment: parser.ts' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Remove attachment: manual.txt' })).toBeInTheDocument()

  // Pick again and remove via chip button -> inline @src/parser.ts is removed cleanly
  await userEvent.clear(box)
  await userEvent.type(box, 'fix @par')
  await screen.findByRole('listbox', { name: 'Files' })
  await userEvent.keyboard('{Enter}')
  await userEvent.type(box, 'please')
  expect(box).toHaveValue('fix @src/parser.ts please')
  await userEvent.click(screen.getByRole('button', { name: 'Remove attachment: parser.ts' }))
  expect(box).toHaveValue('fix please')
  expect(screen.getByRole('button', { name: 'Remove attachment: manual.txt' })).toBeInTheDocument()
})

test('changing cwd clears stale @ mention results immediately', async () => {
  const api = fakeApi()
  api.searchFiles.mockImplementation(async (cwd) => (cwd === 'C:\\repo-a' ? ['only-in-a.ts'] : []))
  const viewA = emptyView('s-a', { cwd: 'C:\\repo-a' })
  const viewB = emptyView('s-b', { cwd: 'C:\\repo-b' })
  const { rerender } = render(<Composer view={viewA} sessionId="s-a" api={api} queue={[]} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(box, '@on')
  expect(await screen.findByText('only-in-a.ts')).toBeInTheDocument()

  // Changing cwd to repo-b must never flash repo-a results
  rerender(<Composer view={viewB} sessionId="s-a" api={api} queue={[]} />)
  expect(screen.queryByText('only-in-a.ts')).toBeNull()
})
