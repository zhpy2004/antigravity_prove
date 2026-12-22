import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueueList } from '../../src/renderer/src/components/QueueList'
import { SessionCard } from '../../src/renderer/src/components/RailCards'
import { withComments } from '../../src/shared/review-comments'
import type { ChangesSummary, ReviewComment } from '../../src/shared/git-types'
import type { QueuedPrompt } from '../../src/shared/types'
import { fakeApi, turn1View } from './helpers'

const comment: ReviewComment = {
  id: 'c1',
  path: 'src/a.ts',
  startLine: 3,
  endLine: 3,
  side: 'new',
  kind: 'addition',
  code: 'const a = 1',
  body: 'rename this',
  outdated: false
} as ReviewComment

const queued = (text: string): QueuedPrompt => ({ id: 'q1', sessionId: 's1', text, createdAt: 1 })

describe('queued messages with review comments', () => {
  test('show the comment count and the text, not the XML, and cannot be edited away', async () => {
    const api = fakeApi()
    const onEdit = vi.fn()
    render(
      <QueueList
        sessionId="s1"
        api={api}
        onEdit={onEdit}
        items={[queued(withComments([comment], 'please fix'))]}
      />
    )
    const row = screen.getByTestId('queue-row')
    expect(row).toHaveTextContent('1 comment + please fix')
    expect(row).not.toHaveTextContent('<review-comments>')
    // Editing would drop the comment block, so it is not offered.
    expect(screen.queryByRole('button', { name: 'Edit in composer' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Send now' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(api.queueOp).toHaveBeenCalledWith({ kind: 'remove', id: 'q1' })
  })

  test('a plain queued message keeps Edit', () => {
    render(<QueueList sessionId="s1" api={fakeApi()} items={[queued('later')]} />)
    expect(screen.getByRole('button', { name: 'Edit in composer' })).toBeInTheDocument()
  })
})

describe('session card', () => {
  test('a detached HEAD shows the short commit id as the branch', async () => {
    const summary = {
      repo: {
        kind: 'repo',
        root: 'C:/w',
        commonDir: 'x',
        branch: null,
        head: 'abcdef0123456789abcdef0123456789abcdef01'
      },
      files: [],
      additions: 0,
      deletions: 0,
      dirty: false
    } as ChangesSummary
    render(<SessionCard view={turn1View()} summary={summary} />)
    await userEvent.click(screen.getByRole('button', { name: 'Session' }))
    expect(screen.getByText('abcdef0')).toBeInTheDocument()
  })
})
