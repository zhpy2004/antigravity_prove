import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import type { ManagerEvent, SessionInit } from '../../src/shared/types'
import { fakeApi } from './helpers'

test('cold-open with local snapshot renders immediately in non-sendable connecting state until session/resume completes', async () => {
  const api = fakeApi()
  api.agentInfo.mockResolvedValue({
    info: {
      name: 'agy',
      version: '1.6.3',
      authMethods: [],
      promptCapabilities: { image: true, embeddedContext: true },
      canLoadSession: true,
      canResumeSession: true,
      canLogout: false
    },
    loggedOut: false
  })
  api.listSessions.mockResolvedValue([
    { sessionId: '55034738-98fb-4242-9a37-74cd79f2d118', title: 'Hist', cwd: 'C:\\repo' }
  ])
  api.sessionSnapshot.mockResolvedValue({
    sessionId: '55034738-98fb-4242-9a37-74cd79f2d118',
    items: [
      { type: 'user', id: 'snap-u-0', text: 'Earlier prompt' },
      { type: 'agent', id: 'snap-a-1', text: 'Earlier reply' }
    ],
    truncated: false
  })
  let finishResume: (init: SessionInit) => void = () => {}
  api.resumeSession.mockImplementation(
    () =>
      new Promise<SessionInit>((resolve) => {
        finishResume = resolve
      })
  )

  render(<App api={api} />)
  const row = await screen.findByRole('button', { name: 'Hist' })
  await userEvent.click(row)

  expect(await screen.findByText('Earlier prompt')).toBeInTheDocument()
  expect(screen.getByText('Earlier reply')).toBeInTheDocument()
  const status = screen.getByRole('status')
  expect(status).toHaveTextContent('Connecting session…')
  expect(status).toHaveClass('resume-bar', 'connecting')
  expect(api.loadSession).not.toHaveBeenCalled()

  const textbox = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(textbox, 'Follow up')
  const sendBtn = screen.getByRole('button', { name: 'Send' })
  expect(sendBtn).toBeDisabled()
  await userEvent.keyboard('{Enter}')
  expect(api.send).not.toHaveBeenCalled()

  await act(async () => {
    finishResume({
      sessionId: '55034738-98fb-4242-9a37-74cd79f2d118',
      configOptions: []
    })
  })

  expect(screen.queryByText('Connecting session…')).toBeNull()
  expect(sendBtn).toBeEnabled()
  await userEvent.click(sendBtn)
  await waitFor(() =>
    expect(api.send).toHaveBeenCalledWith('55034738-98fb-4242-9a37-74cd79f2d118', 'Follow up')
  )
})

test('cold-open without snapshot renders loading skeleton shimmer and falls back to session/load', async () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  api.agentInfo.mockResolvedValue({
    info: {
      name: 'agy',
      version: '1.6.3',
      authMethods: [],
      promptCapabilities: { image: true, embeddedContext: true },
      canLoadSession: true,
      canResumeSession: true,
      canLogout: false
    },
    loggedOut: false
  })
  api.listSessions.mockResolvedValue([
    { sessionId: '66034738-98fb-4242-9a37-74cd79f2d118', title: 'NoSnap', cwd: 'C:\\repo' }
  ])
  api.sessionSnapshot.mockResolvedValue(null)
  let finishLoad: (init: SessionInit) => void = () => {}
  api.loadSession.mockImplementation(
    () =>
      new Promise<SessionInit>((resolve) => {
        finishLoad = resolve
      })
  )

  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'NoSnap' }))

  await waitFor(() => expect(api.loadSession).toHaveBeenCalledTimes(1))
  expect(api.resumeSession).not.toHaveBeenCalled()
  expect(screen.getByText('Loading session…')).toBeInTheDocument()
  expect(document.querySelector('.skeleton-wrap')).not.toBeNull()
  expect(document.querySelectorAll('.skeleton-wrap .skel').length).toBeGreaterThanOrEqual(5)

  await act(async () => {
    push({
      sessionId: '66034738-98fb-4242-9a37-74cd79f2d118',
      type: 'update',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Replayed!' } }
    })
    finishLoad({ sessionId: '66034738-98fb-4242-9a37-74cd79f2d118', configOptions: [] })
  })

  expect(await screen.findByText('Replayed!')).toBeInTheDocument()
  expect(document.querySelector('.skeleton-wrap')).toBeNull()
  expect(screen.queryByText('Loading session…')).toBeNull()
})

test('resume-mode hot reload keeps visible transcript and displays applying status', async () => {
  const api = fakeApi()
  let push: (e: ManagerEvent) => void = () => {}
  api.onEvent.mockImplementation((cb: (e: ManagerEvent) => void) => {
    push = cb
    return () => {}
  })
  api.listSessions.mockResolvedValue([
    { sessionId: '77034738-98fb-4242-9a37-74cd79f2d118', title: 'Live', cwd: 'C:\\repo' }
  ])
  api.loadSession.mockResolvedValue({
    sessionId: '77034738-98fb-4242-9a37-74cd79f2d118',
    configOptions: []
  })

  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Live' }))
  await act(async () => {
    push({
      sessionId: '77034738-98fb-4242-9a37-74cd79f2d118',
      type: 'host',
      event: { kind: 'turn_start', text: 'Keep me visible' }
    })
  })
  expect(await screen.findByText('Keep me visible')).toBeInTheDocument()

  await act(async () => {
    push({
      sessionId: '77034738-98fb-4242-9a37-74cd79f2d118',
      type: 'host',
      event: { kind: 'reload', phase: 'start', mode: 'resume' }
    })
  })
  expect(screen.getByText('Keep me visible')).toBeInTheDocument()
  expect(screen.getByText('Applying settings…')).toHaveAttribute('role', 'status')
  expect(document.querySelector('.skeleton-wrap')).toBeNull()

  await act(async () => {
    push({
      sessionId: '77034738-98fb-4242-9a37-74cd79f2d118',
      type: 'host',
      event: { kind: 'reload', phase: 'done', configOptions: [] }
    })
  })
  expect(screen.getByText('Keep me visible')).toBeInTheDocument()
  expect(screen.queryByText('Applying settings…')).toBeNull()
})

test('cold-open truncated snapshot displays a subtle truncation notice even after session/resume completes', async () => {
  const sidTrunc = '88034738-98fb-4242-9a37-74cd79f2d118'
  const api = fakeApi()
  api.agentInfo.mockResolvedValue({
    info: {
      name: 'agy',
      version: '1.6.3',
      authMethods: [],
      promptCapabilities: { image: true, embeddedContext: true },
      canLoadSession: true,
      canResumeSession: true,
      canLogout: false
    },
    loggedOut: false
  })
  api.listSessions.mockResolvedValue([{ sessionId: sidTrunc, title: 'LongHist', cwd: 'C:\\proj' }])
  api.sessionSnapshot.mockResolvedValue({
    sessionId: sidTrunc,
    items: [{ type: 'user', id: 'snap-u-0', text: 'Latest tail' }],
    truncated: true
  })
  api.resumeSession.mockResolvedValue({ sessionId: sidTrunc, configOptions: [] })

  render(<App api={api} />)
  await userEvent.click(await screen.findByRole('button', { name: 'LongHist' }))
  expect(await screen.findByText('Latest tail')).toBeInTheDocument()
  expect(screen.getByText(/Showing only the most recent portion/i)).toBeInTheDocument()
})
