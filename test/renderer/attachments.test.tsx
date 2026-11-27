import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { QueuedPrompt } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const png = (name = 'shot.png'): File =>
  new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' })
const txt = (name = 'notes.txt'): File => new File(['hello'], name, { type: 'text/plain' })

function composer(api = fakeApi(), imagesAllowed = true) {
  render(
    <Composer
      view={turn1View()}
      sessionId="s1"
      api={api}
      queue={[]}
      imagesAllowed={imagesAllowed}
    />
  )
  return api
}
const tray = () => screen.getByRole('list', { name: 'Attachments' })

test('pasting an image saves it and shows a thumbnail that can be removed', async () => {
  const api = composer()
  fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), {
    clipboardData: { files: [png()] }
  })
  await waitFor(() => expect(api.saveAttachment).toHaveBeenCalled())
  const [name, mime, b64] = api.saveAttachment.mock.calls[0]
  expect([name, mime]).toEqual(['shot.png', 'image/png'])
  expect(b64).toBe(Buffer.from([137, 80, 78, 71]).toString('base64'))
  const item = await within(tray()).findByText('shot.png')
  expect(within(tray()).getByRole('img', { name: 'shot.png' })).toHaveAttribute(
    'src',
    expect.stringMatching(/^data:image\/png;base64,/)
  )
  await userEvent.click(screen.getByRole('button', { name: 'Remove attachment: shot.png' }))
  expect(item).not.toBeInTheDocument()
})

test('a dropped file becomes a link to it; a message with only attachments can be sent', async () => {
  const api = composer()
  fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { files: [txt()] } })
  await within(tray()).findByText('notes.txt')
  expect(api.pathForFile).toHaveBeenCalled()
  const send = screen.getByRole('button', { name: 'Send' })
  expect(send).toBeEnabled()
  await userEvent.click(send)
  expect(api.send).toHaveBeenCalledWith('s1', '', [
    { kind: 'file', path: 'C:\\drop\\notes.txt', name: 'notes.txt' }
  ])
  expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
})

test('the paperclip picks files; image files go as images', async () => {
  const api = fakeApi()
  api.pickFiles.mockResolvedValue(['C:\\p\\a.png', 'C:\\p\\b.md'])
  composer(api)
  await userEvent.click(screen.getByRole('button', { name: 'Attach files' }))
  await within(tray()).findByText('b.md')
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'see{Enter}')
  expect(api.send).toHaveBeenCalledWith('s1', 'see', [
    { kind: 'image', path: 'C:\\p\\a.png', name: 'a.png', mimeType: 'image/png' },
    { kind: 'file', path: 'C:\\p\\b.md', name: 'b.md' }
  ])
})

test('when agy takes no images, pasted images are refused', async () => {
  const api = composer(fakeApi(), false)
  fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), {
    clipboardData: { files: [png()] }
  })
  await new Promise((r) => setTimeout(r, 20))
  expect(api.saveAttachment).not.toHaveBeenCalled()
  expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull()
})

test('sent messages show their attachments; queued ones show a paperclip count', () => {
  const v = applyHostEvent(emptyView('s1'), {
    kind: 'turn_start',
    text: 'look',
    attachments: [{ kind: 'file', path: 'C:\\w\\notes.txt', name: 'notes.txt' }]
  })
  render(<Chat view={v} mode="normal" api={fakeApi()} />)
  expect(screen.getByText('notes.txt')).toBeInTheDocument()

  const queue: QueuedPrompt[] = [
    {
      id: 'q1',
      sessionId: 's1',
      text: 'later',
      createdAt: 1,
      attachments: [
        { kind: 'file', path: 'a', name: 'a' },
        { kind: 'file', path: 'b', name: 'b' }
      ]
    }
  ]
  const running = applyHostEvent(turn1View(), { kind: 'turn_start', text: 'x' })
  render(<Composer view={running} sessionId="s1" api={fakeApi()} queue={queue} />)
  expect(screen.getByLabelText('2 attachments')).toBeInTheDocument()
})

test('the welcome screen sends attachments with the first message', async () => {
  const api = fakeApi()
  api.newSession.mockResolvedValue({ sessionId: 'n1', configOptions: [] })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  render(<Welcome api={api} onCreated={vi.fn()} />)
  fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { files: [txt('spec.md')] } })
  await screen.findByText('spec.md')
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'go{Enter}')
  await waitFor(() =>
    expect(api.send).toHaveBeenCalledWith('n1', 'go', [
      { kind: 'file', path: 'C:\\drop\\spec.md', name: 'spec.md' }
    ])
  )
})
