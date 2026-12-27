import { withBuiltinCommands, expandSkillCommand } from '../../src/renderer/src/slash'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Markdown } from '../../src/renderer/src/components/Markdown'
import { SkillLibrary } from '../../src/renderer/src/settings/SkillLibrary'
import type { SkillRow } from '../../src/renderer/src/settings/ExtensionActions'
import { readDraft, writeDraft } from '../../src/renderer/src/drafts'
import { fakeApi } from './helpers'

test('only complete local HTML embeds in chat offer a user-initiated sandbox', async () => {
  const api = fakeApi()
  const tag = '<agent-embed src="file:///C:/project/demo.html"></agent-embed>'
  const { rerender } = render(<Markdown api={api} sessionId="test" text={tag} />)
  expect(api.widgetPreview).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /demo.html/ }))
  expect(api.widgetPreview).toHaveBeenCalledWith('test', 'C:\\project\\demo.html')
  expect(await screen.findByTitle('demo.html')).toHaveAttribute('sandbox', 'allow-scripts')
  const frame = screen.getByTitle('demo.html')
  rerender(<Markdown api={api} sessionId="test" text={tag + '\n\nAnother chunk'} />)
  expect(screen.queryByTitle('demo.html')).toBe(frame)
  await userEvent.click(screen.getByRole('button', { name: /Collapse/ }))
  expect(screen.queryByTitle('demo.html')).toBeNull()
  rerender(<Markdown api={api} sessionId="test" text={'~~~html\n' + tag + '\n~~~'} />)
  expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
    'Copy code'
  ])
  expect(screen.queryByRole('button', { name: /demo\.html/ })).toBeNull()
  for (const text of [
    tag.replace('file:///', 'https://'),
    tag.replace('demo.html', 'secret.txt'),
    tag.slice(0, -1)
  ]) {
    rerender(<Markdown api={api} sessionId="test" text={text} />)
    expect(screen.queryByRole('button')).toBeNull()
  }
  rerender(<Markdown text={tag} documentPath="C:\\file.md" />)
  expect(screen.queryByRole('button')).toBeNull()
})
test('only the known swarm panel link dispatches a toggle for the current session', async () => {
  const listener = vi.fn()
  window.addEventListener('agy:swarm', listener)
  try {
    render(
      <Markdown
        api={fakeApi()}
        sessionId="test"
        text="[Board](sidecar://swarm/swarm_board/) [Unknown](sidecar://unknown/)"
      />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Board' }))
    expect(listener).toHaveBeenCalledOnce()
    expect(listener.mock.calls[0][0].detail).toBe('test')
    expect(screen.queryByRole('button', { name: 'Unknown' })).toBeNull()
  } finally {
    window.removeEventListener('agy:swarm', listener)
  }
})
test('system helpers stay collapsed, shared skills only allow reading and native invocation', async () => {
  const api = fakeApi()
  const rows: SkillRow[] = ['agent-reach', 'swarm_monitor', 'generative_ui'].map((name, i) => {
    const record = {
      name,
      path: 'C:/skills/' + name + '/SKILL.md',
      description: 'Sample',
      scope: i ? ('builtin' as const) : ('personal' as const),
      enabled: true,
      shared: i === 0,
      slashInvocable: i !== 1,
      modelInvocable: true,
      key: name
    }
    return { ...record, record, builtin: i !== 0 }
  })
  const props = {
    api,
    sessionId: 'demo',
    all: rows,
    rows,
    commands: ['agent-reach'],
    plugins: [],
    refresh: vi.fn(),
    onUse: vi.fn()
  }
  writeDraft('demo', 'draft')
  const { rerender } = render(<SkillLibrary {...props} reveal={false} />)
  const helper = screen.getByText('swarm_monitor').closest('li')!
  expect(helper.closest('.skill-system')).not.toHaveAttribute('open')
  expect(within(helper).queryByText('Insert into draft')).toBeNull()
  const shared = screen.getByText('agent-reach').closest('li')!
  await userEvent.click(within(shared).getByText('agent-reach'))
  expect(within(shared).getAllByRole('button')).toHaveLength(2)
  await userEvent.click(within(shared).getByRole('button', { name: 'Insert into draft' }))
  expect(readDraft('demo')).toBe('/agent-reach draft')
  expect(props.onUse).toHaveBeenCalledOnce()
  rerender(<SkillLibrary {...props} rows={[rows[1]]} reveal={true} />)
  expect(screen.getByText('swarm_monitor').closest('.skill-system')).toHaveAttribute('open')
  writeDraft('demo', '')
})

test('slash fallback preserves native commands, skips hidden and ambiguous entries and handles typed arguments', () => {
  const rows = ['official', 'swarm', 'swarm', 'swarm_monitor', 'off', 'bad', 'native'].map(
    (name) => ({
      key: name,
      scope: 'builtin' as const,
      path: 'C:/skills/' + name + '/SKILL.md',
      name,
      description: 'Example',
      enabled: name !== 'off',
      slashInvocable: name !== 'swarm_monitor',
      issue: name === 'bad' ? 'invalid' : undefined
    })
  )
  const commands = withBuiltinCommands(
    [{ name: 'native', description: 'Native command' }],
    rows,
    false
  )
  expect(commands.map((c) => c.name)).toEqual(['native', 'official'])
  expect(expandSkillCommand('/official test', commands)).toContain('skill_builtin, id official')
  expect(expandSkillCommand('/official test', commands)).toMatch(/test$/)
  expect(expandSkillCommand('/native test', commands)).toBe('/native test')
})

test('app context replaces only the requesting view and survives an older send completing', async () => {
  const { replaceAppReference, getReferences, dropReferences, clearReferences } =
    await import('../../src/renderer/src/plugins/references-store')
  replaceAppReference('a', 'one', 'Tasks', 'old')
  const sent = getReferences('a')
  replaceAppReference('a', 'two', 'Other', 'note')
  replaceAppReference('a', 'one', 'Tasks', 'new')
  dropReferences('a', sent)
  expect(getReferences('a').map((r) => r.text)).toEqual(['note', 'new'])
  expect(getReferences('b')).toHaveLength(0)
  replaceAppReference('a', 'one', 'Tasks', '')
  expect(getReferences('a').map((r) => r.text)).toEqual(['note'])
  clearReferences('a')
})
