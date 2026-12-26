import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Composer } from '../../src/renderer/src/components/Composer'
import { SessionRail } from '../../src/renderer/src/components/SessionRail'
import { Welcome } from '../../src/renderer/src/components/Welcome'
import { fakeApi, fx, turn1View } from './helpers'

const OPTIONS = fx('session-new.json').configOptions

test('Welcome lets users add and remove additional directories and forwards them to newSession', async () => {
  const api = fakeApi()
  api.pickFolder.mockResolvedValueOnce('D:\\SharedLib').mockResolvedValueOnce('D:\\sharedlib\\')
  api.newSession.mockResolvedValue({
    sessionId: 'ws-1',
    configOptions: OPTIONS,
    additionalDirectories: ['D:\\SharedLib']
  })
  localStorage.setItem('welcome.lastFolder', 'C:\\proj')
  render(<Welcome api={api} onCreated={vi.fn()} configOptions={OPTIONS} />)

  await userEvent.click(screen.getByRole('button', { name: 'Folder: proj' }))
  await userEvent.click(screen.getByRole('button', { name: 'Add additional directory' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Remove SharedLib' })).toBeInTheDocument()
  )
  expect(screen.getByRole('button', { name: /Folder: proj/ })).toHaveTextContent('+1')

  // Adding duplicate (case-insensitive) does not create a second chip.
  await userEvent.click(screen.getByRole('button', { name: 'Add additional directory' }))
  expect(screen.getAllByRole('button', { name: 'Remove SharedLib' })).toHaveLength(1)

  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hello{Enter}')
  await waitFor(() =>
    expect(api.newSession).toHaveBeenCalledWith('C:\\proj', undefined, ['D:\\SharedLib'])
  )
})

test('Composer path menu adds and removes additional directories via setAdditionalDirectories', async () => {
  const api = fakeApi()
  api.pickFolder.mockResolvedValueOnce('D:\\Extra')
  const view = { ...turn1View(), additionalDirectories: ['D:\\Lib'] }
  render(<Composer view={view} sessionId="s1" api={api} queue={[]} />)

  await userEvent.click(screen.getByRole('button', { name: /Folder: proj/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Add additional directory' }))
  await waitFor(() =>
    expect(api.setAdditionalDirectories).toHaveBeenCalledWith('s1', ['D:\\Lib', 'D:\\Extra'])
  )

  await userEvent.click(screen.getByRole('button', { name: 'Remove Lib' }))
  await waitFor(() => expect(api.setAdditionalDirectories).toHaveBeenLastCalledWith('s1', []))
})

test('SessionCard hides Additional directories row on single-folder sessions and shows inline chips when populated', async () => {
  const api = fakeApi()
  api.pickFolder.mockResolvedValueOnce('D:\\More')
  const { rerender } = render(<SessionRail view={turn1View()} api={api} />)
  const card = screen.getByRole('region', { name: 'Session' })
  await userEvent.click(within(card).getByRole('button', { name: 'Session' }))
  expect(within(card).queryByText('Additional directories')).toBeNull()

  rerender(<SessionRail view={{ ...turn1View(), additionalDirectories: ['D:\\Lib'] }} api={api} />)
  expect(within(card).getByText('Additional directories')).toBeInTheDocument()
  expect(within(card).getByText('Lib')).toBeInTheDocument()

  await userEvent.click(within(card).getByRole('button', { name: 'Add additional directory' }))
  await waitFor(() =>
    expect(api.setAdditionalDirectories).toHaveBeenCalledWith('s1', ['D:\\Lib', 'D:\\More'])
  )

  await userEvent.click(within(card).getByRole('button', { name: 'Remove Lib' }))
  await waitFor(() => expect(api.setAdditionalDirectories).toHaveBeenLastCalledWith('s1', []))
})
