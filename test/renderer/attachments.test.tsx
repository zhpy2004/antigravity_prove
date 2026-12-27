import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chat } from '../../src/renderer/src/components/Chat'
import { Composer } from '../../src/renderer/src/components/Composer'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import {
  hasDraft,
  readDraftAttachments,
  writeDraftAttachments
} from '../../src/renderer/src/drafts'
import { applyHostEvent, emptyView } from '../../src/shared/transcript'
import type { QueuedPrompt } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const png = (name = 'shot.png'): File =>
  new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' })
const txt = (name = 'notes.txt'): File => new File(['hello'], name, { type: 'text/plain' })

function composer(api = fakeApi(), imagesAllowed = true, audioAllowed = false) {
  render(
    <Composer
      view={turn1View()}
      sessionId="s1"
      api={api}
      queue={[]}
      imagesAllowed={imagesAllowed}
      audioAllowed={audioAllowed}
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
  render(<Chat view={v} api={fakeApi()} />)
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

test('when audio is allowed, picked, dropped, and pasted audio files become audio attachments and send with empty text', async () => {
  const api = fakeApi()
  api.pickFiles.mockResolvedValue(['C:\\p\\voice.mp3', 'C:\\p\\song.flac'])
  api.saveAttachment.mockResolvedValue({
    kind: 'audio',
    path: 'C:\\att\\pasted.ogg',
    name: 'pasted.ogg',
    mimeType: 'audio/ogg'
  })
  composer(api, true, true)

  await userEvent.click(screen.getByRole('button', { name: 'Attach files' }))
  await within(tray()).findByText('song.flac')

  const wav = new File([new Uint8Array([82, 73, 70, 70])], 'note.wav', { type: 'audio/wav' })
  fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { files: [wav] } })
  await within(tray()).findByText('note.wav')

  const ogg = new File([new Uint8Array([79, 103, 103, 83])], 'pasted.ogg', { type: 'audio/ogg' })
  fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), {
    clipboardData: { files: [ogg] }
  })
  await within(tray()).findByText('pasted.ogg')

  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(api.send).toHaveBeenCalledWith('s1', '', [
    { kind: 'audio', path: 'C:\\p\\voice.mp3', name: 'voice.mp3', mimeType: 'audio/mpeg' },
    { kind: 'audio', path: 'C:\\p\\song.flac', name: 'song.flac', mimeType: 'audio/flac' },
    { kind: 'audio', path: 'C:\\drop\\note.wav', name: 'note.wav', mimeType: 'audio/wav' },
    { kind: 'audio', path: 'C:\\att\\pasted.ogg', name: 'pasted.ogg', mimeType: 'audio/ogg' }
  ])
})

test('when audio is unsupported, dropped and picked audio files degrade to file attachments', async () => {
  const api = fakeApi()
  api.pickFiles.mockResolvedValue(['C:\\p\\voice.m4a'])
  composer(api, true, false)

  await userEvent.click(screen.getByRole('button', { name: 'Attach files' }))
  await within(tray()).findByText('voice.m4a')
  const opus = new File([new Uint8Array([1, 2])], 'clip.opus', { type: 'audio/opus' })
  fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { files: [opus] } })
  await within(tray()).findByText('clip.opus')

  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(api.send).toHaveBeenCalledWith('s1', '', [
    { kind: 'file', path: 'C:\\p\\voice.m4a', name: 'voice.m4a' },
    { kind: 'file', path: 'C:\\drop\\clip.opus', name: 'clip.opus' }
  ])
})

test('welcome screen sends an empty-text audio-only message', async () => {
  const api = fakeApi()
  api.newSession.mockResolvedValue({ sessionId: 'n2', configOptions: [] })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  render(<Welcome api={api} onCreated={vi.fn()} audioAllowed={true} />)
  const aac = new File([new Uint8Array([1, 2, 3])], 'memo.aac', { type: 'audio/aac' })
  fireEvent.drop(screen.getByTestId('composer'), { dataTransfer: { files: [aac] } })
  await screen.findByText('memo.aac')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() =>
    expect(api.send).toHaveBeenCalledWith('n2', '', [
      { kind: 'audio', path: 'C:\\drop\\memo.aac', name: 'memo.aac', mimeType: 'audio/aac' }
    ])
  )
})

test('draft attachments persist audio clips across switches and count as a draft', () => {
  const clip = {
    kind: 'audio' as const,
    path: 'C:\\drop\\voice.ogg',
    name: 'voice.ogg',
    mimeType: 'audio/ogg'
  }
  writeDraftAttachments('s-audio', [clip])
  expect(readDraftAttachments('s-audio')).toEqual([clip])
  expect(hasDraft('s-audio')).toBe(true)
})
