import { createContext, useContext } from 'react'

/**
 * UI strings in English and Chinese. No i18n library: two flat dictionaries, `{name}`
 * placeholders, and a context. English is the source; `zh` must have every key (the type
 * enforces it, a test checks the placeholders). Text from agy itself (model names, agent
 * replies, tool output) is shown as agy sends it; only known mode / thinking values are
 * translated (see `optionName`).
 */
const en = {
  // shell
  newSession: 'New session',
  newSessionTip: 'New session (Ctrl+N)',
  hideSidebar: 'Hide sidebar',
  showSidebar: 'Show sidebar',
  hideSidebarTip: 'Hide sidebar (Ctrl+B)',
  showSidebarTip: 'Show sidebar (Ctrl+B)',
  hideRail: 'Hide session rail',
  showRail: 'Show session rail',
  viewLabel: 'Transcript view',
  viewNormalTip: 'Normal: messages, replies and one-line tool summaries (Ctrl+O switches views)',
  viewThinkingTip: "Thinking: also shows the model's reasoning (Ctrl+O switches views)",
  viewVerboseTip:
    'Verbose: every tool call expanded with its input and output (Ctrl+O switches views)',
  viewNormal: 'Normal',
  viewThinking: 'Thinking',
  viewVerbose: 'Verbose',
  switchLang: '切换到中文',
  langShort: '中',
  running: 'Running',
  loading: 'Loading',
  // sidebar
  sessions: 'Sessions',
  filterSessions: 'Filter sessions',
  noMatch: 'No sessions match “{query}”',
  loadingSessions: 'Loading sessions…',
  noFolder: 'No folder',
  conversations: 'Conversations',
  newSessionIn: 'New session in {name}',
  resizeSidebar: 'Resize sidebar',
  resizeTip: 'Drag to resize (double-click resets)',
  // welcome
  welcomeTitle: 'What should we work on?',
  welcomePlaceholder: 'Describe a task, ask a question…',
  folderLabel: 'Folder: {name}',
  chooseFolder: 'Choose folder',
  chooseFolderTip: 'Choose the project folder',
  recentFolders: 'Recent folders',
  // composer
  message: 'Message',
  replyPlaceholder: 'Reply to Antigravity…',
  queuePlaceholder: 'Queue a message… (Esc to interrupt)',
  permissionMode: 'Permission mode',
  mode: 'Mode',
  model: 'Model',
  thinking: 'Thinking',
  send: 'Send',
  sendTip: 'Send (Enter)',
  queueTip: 'Queue (Enter)',
  stop: 'Stop',
  stopTip: 'Stop (Esc)',
  queuedMessages: 'Queued messages',
  queuedWhileRunning: '{count} queued, sent in order when this turn ends',
  queuedWhileGone: '{count} queued, sent in order when the agent is back',
  editInComposer: 'Edit in composer',
  sendNow: 'Send now',
  remove: 'Remove',
  // transcript
  desktopNote:
    "This conversation was created in the Antigravity desktop app. agy only replays its title, so its earlier history can't be shown here.",
  loadingSession: 'Loading session…',
  working: 'Working',
  workingDots: 'Working…',
  workingFor: 'Working… {time}',
  seconds: '{s}s',
  minutesSeconds: '{m}m {s}s',
  agentExited: 'Agent exited',
  restart: 'Restart',
  restarting: 'Restarting…',
  interrupted: 'Interrupted',
  errorNotice: 'Error: {message}',
  plan: 'Plan',
  planProgress: '{done} of {total} done',
  stepCompleted: 'completed',
  stepInProgress: 'in progress',
  stepPending: 'pending',
  // tools and approvals
  readFile: 'Read {file}',
  editFile: 'Edit {file}',
  writeFile: 'Write {file}',
  deleteFile: 'Delete {file}',
  moveFile: 'Move {file}',
  runCommand: 'Run command',
  toolCall: 'Tool call',
  permissionRequest: 'Permission request',
  deny: 'Deny',
  allowSession: 'Allow for this session',
  allowOnce: 'Allow once',
  allowed: 'Allowed',
  denied: 'Denied',
  cancelled: 'Cancelled',
  allowedAuto: 'Allowed automatically',
  question: 'Question',
  questions: '{count} questions',
  answered: 'Answered',
  askDeferred:
    'The agent stopped waiting and ended its turn. Your answer will be sent as a new message.',
  submit: 'Submit',
  // rail
  sessionRail: 'Session rail',
  context: 'Context',
  contextPct: 'Context · {pct}%',
  tokens: '{used} / {size} tokens',
  tokensLeft: '{left} tokens left',
  compactTip: 'Ask Antigravity to compact the conversation',
  session: 'Session',
  folder: 'Folder',
  id: 'ID',
  copyFolder: 'Copy folder path',
  copyId: 'Copy session id',
  copied: 'Copied',
  files: 'Files',
  edited: 'Edited',
  deleted: 'Deleted',
  moved: 'Moved',
  read: 'Read',
  noFiles: 'No files touched yet',
  // settings
  settings: 'Settings',
  settingsTip: 'Settings (Ctrl+,)',
  back: 'Back',
  secGeneral: 'General',
  secAccount: 'Account',
  secUsage: 'Usage',
  secAgy: 'agy settings',
  secAbout: 'About',
  language: 'Language',
  followSystem: 'Follow system',
  theme: 'Theme',
  themeLight: 'Light',
  themeDark: 'Dark',
  defaultView: 'Default transcript view',
  newSessionDefaults: 'New sessions',
  optionsAfterSession: 'Open any session to load the model list',
  notificationsLabel: 'System notifications while the window is in the background',
  notifyPermission: 'Approval needed',
  notifyAsk: 'Agent asks a question',
  notifyTurnEnd: 'Turn finished',
  // account
  loginMethods: 'Login methods',
  current: 'Current',
  useThis: 'Use this',
  tier: 'Plan',
  upgrade: 'Upgrade',
  seenAt: 'Seen {time}',
  tierAfterSession: 'Shown after you open any session',
  aiCredits: 'AI credits',
  noEmail: "agy does not report the account email, so it isn't shown here.",
  logOut: 'Log out',
  cancel: 'Cancel',
  logoutConfirm:
    'Log agy out? This logs out every place on this computer that uses agy, including the Antigravity desktop app and the CLI.',
  switchTitle: 'Switch login method',
  switchConfirm:
    'Switch agy to "{name}"? agy starts its own sign-in, and the change affects every place on this computer that uses agy.',
  switch: 'Switch',
  loggedOutTitle: 'agy is not logged in',
  loggedOutBody: 'agy is not logged in. Log in again to send messages.',
  logIn: 'Log in',
  // relative time
  timeNow: 'now',
  timeMinutes: '{n}m',
  timeHours: '{n}h',
  timeDays: '{n}d',
  timeWeeks: '{n}w'
}

export type MessageKey = keyof typeof en

const zh: Record<MessageKey, string> = {
  newSession: '新建会话',
  newSessionTip: '新建会话 (Ctrl+N)',
  hideSidebar: '隐藏侧栏',
  showSidebar: '显示侧栏',
  hideSidebarTip: '隐藏侧栏 (Ctrl+B)',
  showSidebarTip: '显示侧栏 (Ctrl+B)',
  hideRail: '隐藏右栏',
  showRail: '显示右栏',
  viewLabel: '对话视图',
  viewNormalTip: '普通：只显示消息、回复和一行工具摘要（Ctrl+O 切换）',
  viewThinkingTip: '思考：另外显示模型的思考过程（Ctrl+O 切换）',
  viewVerboseTip: '详细：展开每个工具调用的参数和输出（Ctrl+O 切换）',
  viewNormal: '普通',
  viewThinking: '思考',
  viewVerbose: '详细',
  switchLang: 'Switch to English',
  langShort: 'EN',
  running: '运行中',
  loading: '加载中',
  sessions: '会话',
  filterSessions: '筛选会话',
  noMatch: '没有匹配“{query}”的会话',
  loadingSessions: '正在加载会话…',
  noFolder: '无文件夹',
  conversations: '对话',
  newSessionIn: '在 {name} 中新建会话',
  resizeSidebar: '调整侧栏宽度',
  resizeTip: '拖动调整宽度（双击恢复）',
  welcomeTitle: '要做点什么？',
  welcomePlaceholder: '描述一个任务，或者问个问题…',
  folderLabel: '文件夹：{name}',
  chooseFolder: '选择文件夹',
  chooseFolderTip: '选择项目文件夹',
  recentFolders: '最近的文件夹',
  message: '消息',
  replyPlaceholder: '回复 Antigravity…',
  queuePlaceholder: '排队一条消息…（Esc 中断）',
  permissionMode: '权限模式',
  mode: '模式',
  model: '模型',
  thinking: '思考强度',
  send: '发送',
  sendTip: '发送 (Enter)',
  queueTip: '加入队列 (Enter)',
  stop: '停止',
  stopTip: '停止 (Esc)',
  queuedMessages: '排队的消息',
  queuedWhileRunning: '{count} 条排队中，本回合结束后按顺序发出',
  queuedWhileGone: '{count} 条排队中，agent 恢复后按顺序发出',
  editInComposer: '放回输入框编辑',
  sendNow: '立即发送',
  remove: '移除',
  desktopNote:
    '这个对话是在 Antigravity 桌面版里创建的。agy 只回放它的标题，所以这里看不到之前的历史。',
  loadingSession: '正在加载会话…',
  working: '运行中',
  workingDots: '运行中…',
  workingFor: '运行中… {time}',
  seconds: '{s} 秒',
  minutesSeconds: '{m} 分 {s} 秒',
  agentExited: 'Agent 已退出',
  restart: '重启',
  restarting: '正在重启…',
  interrupted: '已中断',
  errorNotice: '出错：{message}',
  plan: '计划',
  planProgress: '已完成 {done}/{total}',
  stepCompleted: '已完成',
  stepInProgress: '进行中',
  stepPending: '待办',
  readFile: '读取 {file}',
  editFile: '编辑 {file}',
  writeFile: '写入 {file}',
  deleteFile: '删除 {file}',
  moveFile: '移动 {file}',
  runCommand: '运行命令',
  toolCall: '工具调用',
  permissionRequest: '权限请求',
  deny: '拒绝',
  allowSession: '本会话内允许',
  allowOnce: '允许一次',
  allowed: '已允许',
  denied: '已拒绝',
  cancelled: '已取消',
  allowedAuto: '已自动允许',
  question: '问题',
  questions: '{count} 个问题',
  answered: '已回答',
  askDeferred: 'Agent 已停止等待并结束了本回合。你的回答会作为一条新消息发给它。',
  submit: '提交',
  sessionRail: '会话右栏',
  context: '上下文',
  contextPct: '上下文 · {pct}%',
  tokens: '{used} / {size} tokens',
  tokensLeft: '剩余 {left} tokens',
  compactTip: '让 Antigravity 压缩对话',
  session: '会话',
  folder: '文件夹',
  id: 'ID',
  copyFolder: '复制文件夹路径',
  copyId: '复制会话 ID',
  copied: '已复制',
  files: '文件',
  edited: '已修改',
  deleted: '已删除',
  moved: '已移动',
  read: '已读取',
  noFiles: '还没有涉及文件',
  settings: '设置',
  settingsTip: '设置 (Ctrl+,)',
  back: '返回',
  secGeneral: '通用',
  secAccount: '账户',
  secUsage: '用量',
  secAgy: 'agy 配置',
  secAbout: '关于',
  language: '语言',
  followSystem: '跟随系统',
  theme: '主题',
  themeLight: '浅色',
  themeDark: '深色',
  defaultView: '默认对话视图',
  newSessionDefaults: '新会话默认',
  optionsAfterSession: '打开任意会话后可选',
  notificationsLabel: '窗口在后台时发系统通知',
  notifyPermission: '需要审批',
  notifyAsk: 'Agent 提问',
  notifyTurnEnd: '回合完成',
  loginMethods: '登录方式',
  current: '当前',
  useThis: '使用这个',
  tier: '套餐',
  upgrade: '升级',
  seenAt: '获取于 {time}',
  tierAfterSession: '打开任意会话后显示',
  aiCredits: 'AI 积分',
  noEmail: 'agy 不提供账户邮箱，所以这里不显示。',
  logOut: '退出登录',
  cancel: '取消',
  logoutConfirm: '退出 agy 登录？这会让本机所有使用 agy 的地方一起退出，包括反重力桌面端和命令行。',
  switchTitle: '切换登录方式',
  switchConfirm: '把 agy 切换为「{name}」？agy 会开始自己的登录流程，影响本机所有使用 agy 的地方。',
  switch: '切换',
  loggedOutTitle: 'agy 未登录',
  loggedOutBody: 'agy 未登录，重新登录后才能发消息。',
  logIn: '登录',
  timeNow: '刚刚',
  timeMinutes: '{n} 分钟',
  timeHours: '{n} 小时',
  timeDays: '{n} 天',
  timeWeeks: '{n} 周'
}

export type Lang = 'en' | 'zh'
export const dictionaries: Record<Lang, Record<MessageKey, string>> = { en, zh }

/** agy's own option names are English; these values are known and get a Chinese name. */
const OPTION_NAMES_ZH: Record<string, Record<string, string>> = {
  mode: { default: '默认', 'accept-edits': '自动接受编辑', auto: '自动', plan: '计划' },
  thought_level: { low: '低', medium: '中', high: '高', xhigh: '极高' }
}

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export function translate(lang: Lang): Translate {
  const dict = dictionaries[lang]
  return (key, params) =>
    params
      ? dict[key].replace(/\{(\w+)\}/g, (m, name: string) =>
          name in params ? String(params[name]) : m
        )
      : dict[key]
}

/** A saved choice wins; otherwise Chinese for a Chinese system language, else English. */
export function initialLang(systemLang: string | undefined, saved: string | null): Lang {
  if (saved === 'en' || saved === 'zh') return saved
  return systemLang?.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export interface I18n {
  lang: Lang
  t: Translate
  setLang: (lang: Lang) => void
  /** Display name for a config option value (mode / thinking level), else agy's name. */
  optionName: (configId: string, value: string | undefined, name: string | undefined) => string
}

export const makeI18n = (lang: Lang, setLang: (l: Lang) => void): I18n => ({
  lang,
  t: translate(lang),
  setLang,
  optionName: (configId, value, name) =>
    (lang === 'zh' && value ? OPTION_NAMES_ZH[configId]?.[value] : undefined) ?? name ?? value ?? ''
})

// Components rendered without a provider (tests, previews) get English.
export const I18nContext = createContext<I18n>(makeI18n('en', () => {}))

export function useI18n(): I18n {
  return useContext(I18nContext)
}
