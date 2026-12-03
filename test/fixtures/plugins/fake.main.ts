import type { MainHost, MainPlugin } from '../../../src/main/plugins/types'

/** What the fake plugins did, for assertions. Call `resetFakeCalls()` between tests. */
export const fakeCalls: { activate: number; deactivate: number; host: MainHost | null } = {
  activate: 0,
  deactivate: 0,
  host: null
}

export function resetFakeCalls(): void {
  fakeCalls.activate = 0
  fakeCalls.deactivate = 0
  fakeCalls.host = null
}

export const fakeMain: MainPlugin = {
  manifest: {
    id: 'fake',
    name: { zh: '测试插件', en: 'Fake' },
    version: '0.0.0',
    description: { zh: '只用于测试', en: 'For tests only' }
  },
  activate(host) {
    fakeCalls.activate++
    fakeCalls.host = host
  },
  deactivate() {
    fakeCalls.deactivate++
  },
  methods: {
    echo: (x) => x,
    boom: () => {
      throw new Error('boom')
    }
  },
  features: [
    {
      id: 'note',
      label: { zh: '笔记', en: 'Note' },
      defaultOn: () => false,
      prompt: 'FAKE_NOTE_PROMPT',
      tools: [{ name: 'note', description: 'x', inputSchema: { type: 'object' } }]
    }
  ],
  tools: {
    note: (args, ctx) => ({ got: args, sessionId: ctx.sessionId })
  }
}

/** A plugin whose `activate` throws. */
export const badMain: MainPlugin = {
  manifest: {
    id: 'bad',
    name: { zh: '坏插件', en: 'Bad' },
    version: '0.0.0',
    description: { zh: '启动就出错', en: 'Throws on activate' }
  },
  activate() {
    throw new Error('activate exploded')
  }
}
