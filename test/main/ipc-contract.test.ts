import { IPC, isAgyMethod } from '../../src/shared/ipc-contract'

test('whitelisted methods pass', () => {
  for (const m of [
    'newSession',
    'forkSession',
    'loadSession',
    'resumeSession',
    'setAdditionalDirectories',
    'sessionSnapshot',
    'closeSession',
    'loadedIds',
    'listSessions',
    'send',
    'cancel',
    'sendNow',
    'resolvePermission',
    'answerAsk',
    'setConfig',
    'queueOp',
    'queueList',
    'pickFolder',
    'restartAgent',
    'getSettings',
    'updateSettings',
    'agentInfo',
    'agyCli',
    'agyChangelog',
    'usageLog',
    'usageSnapshots',
    'logout',
    'authenticate',
    'openExternal',
    'authSelected',
    'appInfo',
    'runtimeCatalog',
    'refreshRuntimeCatalog',
    'refreshAccountQuota',
    'setCatalogSurface',
    'agyUpgradeState',
    'acknowledgeAgyVersion',
    'saveAttachment',
    'pickFiles',
    'searchFiles',
    'loginWithGoogle',
    'gitChanges',
    'gitDiff',
    'gitBranches',
    'gitSetCompare',
    'gitPr',
    'openCompare',
    'revealPath',
    'openPath',
    'previewPathInfo',
    'explorePath',
    'previewFile',
    'archiveSession',
    'unarchiveSession',
    'repoInfo',
    'createWorktree',
    'cancelWorktree',
    'attachWorktreeSession',
    'pluginList',
    'setPluginEnabled',
    'pluginCall',
    'sessionFeatures',
    'setSessionFeature'
  ])
    expect(isAgyMethod(m)).toBe(true)
})

test('prototype and arbitrary properties are rejected', () => {
  for (const m of [
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    'emit',
    'on',
    'handleBridgeCall',
    '',
    'send ',
    42,
    null,
    undefined,
    {}
  ])
    expect(isAgyMethod(m)).toBe(false)
})

test('channel names', () => {
  expect(IPC).toEqual({ invoke: 'agy:invoke', event: 'agy:event', host: 'agy:host' })
})
