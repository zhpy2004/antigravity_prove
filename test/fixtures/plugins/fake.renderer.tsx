import type { RendererPlugin } from '@renderer/plugins/api'
import { toolNameFor } from '../../../src/shared/plugin-api'

/**
 * The test plugin's renderer half: every slot gets a minimal implementation carrying
 * `data-testid="fake-<slot>"`. Slots that hold data rather than components (menu items, message
 * actions) put the test id on their icon.
 */
export const fakeRenderer: RendererPlugin = {
  manifest: {
    id: 'fake',
    name: { zh: '测试插件', en: 'Fake' },
    version: '0.0.0',
    description: { zh: '只用于测试', en: 'For tests only' }
  },
  slots: {
    titlebarItems: [() => <span data-testid="fake-titlebarItems" />],
    messageActions: [
      {
        id: 'fake-action',
        label: { zh: '测试动作', en: 'Fake action' },
        icon: <span data-testid="fake-messageActions" />,
        run: () => {}
      }
    ],
    selectionMenuItems: [
      {
        id: 'fake-selection',
        label: { zh: '测试选区', en: 'Fake selection' },
        icon: <span data-testid="fake-selectionMenuItems" />,
        run: () => {}
      }
    ],
    fileMenuItems: [
      {
        id: 'fake-file',
        label: { zh: '测试文件', en: 'Fake file' },
        icon: <span data-testid="fake-fileMenuItems" />,
        run: () => {}
      }
    ],
    composerBanners: [() => <div data-testid="fake-composerBanners" />],
    promptBlocks: [
      {
        tag: 'fake-note',
        render: ({ label, text }) => (
          <div data-testid="fake-promptBlocks">
            {label}: {text}
          </div>
        )
      }
    ],
    toolCards: {
      [toolNameFor('fake', 'note')]: () => <div data-testid="fake-toolCards" />
    },
    settingsSection: () => <div data-testid="fake-settingsSection">Fake settings</div>
  }
}

/** A plugin whose title-bar component throws while rendering. */
export const throwingRenderer: RendererPlugin = {
  manifest: {
    id: 'bad',
    name: { zh: '坏插件', en: 'Bad' },
    version: '0.0.0',
    description: { zh: '渲染时出错', en: 'Throws while rendering' }
  },
  slots: {
    titlebarItems: [
      () => {
        throw new Error('slot exploded')
      }
    ]
  }
}
