/* eslint-disable react-refresh/only-export-components -- dev-only preview entry, never hot-reloaded */
// Dev-only: every plugin slot filled by the test plugin (test/fixtures/plugins), with its menus
// open, for screenshots. Opened from preview.tsx as ?page=plugins (&empty=1: no plugins, &lang=zh).
import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { AgyApi } from '../../shared/ipc-contract'
import type { PluginInfo, SessionFeatureInfo } from '../../shared/plugin-api'
import type { RendererPlugin } from './plugins/api'
import { Icon } from './components/Icon'
import { toolNameFor } from '../../shared/plugin-api'
import { emptyView } from '../../shared/transcript'
import type { ConfigOption, SessionView, TranscriptItem } from '../../shared/types'
import { fakeRenderer } from '../../../test/fixtures/plugins/fake.renderer'
import { I18nProvider } from './I18nProvider'
import { Chat } from './components/Chat'
import { Composer } from './components/Composer'
import { FilesCard } from './components/RailCards'
import { TitleBar } from './components/TitleBar'
import { PluginProvider } from './plugins/PluginProvider'
import { addReference } from './plugins/references-store'
import { PluginsSection } from './settings/PluginsSection'

const SID = 'preview-plugins'
const FILE = 'E:\\demo-workspace\\src\\parser.ts'

const ITEMS: TranscriptItem[] = [
  {
    type: 'user',
    id: 'u1',
    text: '<fake-note label="notes.md">\nThe parser should accept empty files.\n</fake-note>\n\nPlease fix the parser.'
  },
  {
    type: 'tool',
    id: 't1',
    name: 'Edit',
    kind: 'edit',
    status: 'completed',
    title: 'Edit parser.ts',
    paths: [FILE],
    diffs: []
  },
  {
    type: 'tool',
    id: 't2',
    name: `mcp_agyhost_${toolNameFor('fake', 'note')}`,
    kind: 'other',
    status: 'completed',
    title: 'note',
    paths: [],
    diffs: [],
    rawInput: { text: 'remember the empty-file case', toolSummary: 'Saving a note' }
  },
  {
    type: 'agent',
    id: 'a1',
    text: 'Fixed: `parse("")` now returns an empty document instead of throwing. Select this text to see the menu.'
  }
]

// The test plugin draws empty placeholders; give the visible slots some content for the shot.
const shown: RendererPlugin = {
  ...fakeRenderer,
  slots: {
    ...fakeRenderer.slots,
    titlebarItems: [
      () => (
        <button type="button" className="icon-button" aria-label="Fake" title="Fake">
          <Icon name="sparkle" size={15} />
        </button>
      )
    ],
    composerBanners: [() => <div className="comments-chip">Fake banner: a plugin notice</div>],
    toolCards: {
      [toolNameFor('fake', 'note')]: FakeCard
    }
  }
}

function FakeCard(props: { args: Record<string, unknown> }): React.JSX.Element {
  return <div className="card">Fake card · {String(props.args.text)}</div>
}

const FEATURE: SessionFeatureInfo = {
  key: 'fake.note',
  pluginId: 'fake',
  featureId: 'note',
  label: { zh: '测试笔记', en: 'Fake notes' },
  on: true
}

export function renderPluginsPreview(base: AgyApi, modeOption: ConfigOption | undefined): void {
  const params = new URLSearchParams(location.search)
  const empty = params.get('empty') === '1'
  const lang = params.get('lang') === 'zh' ? 'zh' : 'en'
  const infos: PluginInfo[] = empty ? [] : [{ ...fakeRenderer.manifest, enabled: true }]
  const api: AgyApi = {
    ...base,
    pluginList: async () => infos,
    setPluginEnabled: async () => {},
    sessionFeatures: async () => (empty ? [] : [FEATURE]),
    setSessionFeature: async () => 'reloaded' as const,
    onHost: () => () => {}
  }
  const view: SessionView = {
    ...emptyView(SID),
    cwd: 'E:\\demo-workspace',
    items: ITEMS,
    configOptions: modeOption ? [modeOption] : [],
    applying: !empty
  }
  if (!empty)
    addReference(SID, {
      tag: 'fake-note',
      label: 'design.md',
      text: 'x'.repeat(1234)
    })

  createRoot(document.getElementById('root')!).render(
    <I18nProvider initial={lang}>
      <PluginProvider
        api={api}
        plugins={empty ? [] : [shown]}
        activeSession={() => ({ sessionId: SID, cwd: view.cwd })}
        openSettings={() => {}}
      >
        <Page api={api} view={view} />
      </PluginProvider>
    </I18nProvider>
  )
}

function Page({ api, view }: { api: AgyApi; view: SessionView }): React.JSX.Element {
  const chat = useRef<HTMLDivElement>(null)
  // Open the menus the way a user would, once the plugin list has been read.
  useEffect(() => {
    const timer = setTimeout(() => {
      const reply = chat.current?.querySelector('.msg.agent p')
      if (reply) {
        const sel = window.getSelection()!
        const range = document.createRange()
        range.selectNodeContents(reply)
        sel.removeAllRanges()
        sel.addRange(range)
        const box = reply.getBoundingClientRect()
        reply.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: box.left + 40,
            clientY: box.bottom + 4
          })
        )
      }
      document.querySelector<HTMLButtonElement>('.file-more')?.click()
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'M', ctrlKey: true, shiftKey: true })
      )
      // The mode menu scrolls; show its last group (Skills).
      setTimeout(() => document.querySelector('.composer .menu')?.scrollTo(0, 10000), 50)
    }, 300)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="preview-plugins">
      <style>{`
        .preview-plugins { min-height: 100vh; background: var(--bg); color: var(--text); }
        .preview-plugins .pp-body { display: grid; grid-template-columns: minmax(0, 1fr) 300px;
          gap: 16px; padding: 16px; }
        .preview-plugins .pp-chat { height: 420px; display: flex; flex-direction: column; }
        .preview-plugins .pp-chat .chat { flex: 1; }
        .preview-plugins .pp-composer { position: relative; margin-top: 140px; }
        .preview-plugins .msg-actions { opacity: 1; pointer-events: auto; }
        .preview-plugins .file-more { opacity: 1; }
      `}</style>
      <TitleBar
        title="Fix the parser"
        project="demo-workspace"
        sidebarOpen
        onToggleSidebar={() => {}}
        mode="normal"
        onModeChange={() => {}}
      />
      <div className="pp-body">
        <div>
          <div className="pp-chat" ref={chat}>
            <Chat view={view} mode="normal" api={api} />
          </div>
          <div className="pp-composer">
            <Composer view={view} sessionId={SID} api={api} queue={[]} />
          </div>
        </div>
        <aside className="rail">
          <FilesCard view={view} sessionId={SID} api={api} />
        </aside>
      </div>
      <div style={{ padding: 16 }}>
        <PluginsSection api={api} />
      </div>
    </div>
  )
}
