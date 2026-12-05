import { isSensitivePath, touchesSensitivePath } from '../../src/main/sensitive-paths'
import type { AcpToolCall } from '../../src/shared/types'

const CWD = 'E:\\proj'

describe('isSensitivePath', () => {
  it.each([
    'E:\\proj\\.env',
    'E:\\proj\\.env.local',
    'E:\\proj\\.git\\config',
    'E:\\proj\\.git',
    'E:\\proj\\.vscode\\settings.json',
    'C:\\Users\\me\\.gemini\\settings.json',
    'C:\\Users\\me\\.gemini'
  ])('flags %s', (p) => {
    expect(isSensitivePath(p, CWD)).toBe(true)
  })

  it.each([
    'E:\\proj\\src\\a.ts',
    'E:\\proj\\.gitignore',
    'E:\\proj\\.github\\workflows\\ci.yml',
    'E:\\proj\\.environment\\x',
    'E:\\proj\\docs\\env.md',
    'E:\\proj\\my.git\\x',
    'E:\\proj\\.vscode-test\\x',
    'E:\\proj\\.geminiignore'
  ])('leaves %s alone', (p) => {
    expect(isSensitivePath(p, CWD)).toBe(false)
  })

  it('ignores case', () => {
    expect(isSensitivePath('E:\\proj\\.ENV', CWD)).toBe(true)
    expect(isSensitivePath('E:\\proj\\.Git\\HEAD', CWD)).toBe(true)
    expect(isSensitivePath('E:\\proj\\.VSCode\\launch.json', CWD)).toBe(true)
    expect(isSensitivePath('c:\\users\\me\\.GEMINI\\x', CWD)).toBe(true)
  })

  it('accepts forward slashes, mixed separators and the /C:/ spelling agy uses', () => {
    expect(isSensitivePath('E:/proj/.git/config', CWD)).toBe(true)
    expect(isSensitivePath('E:/proj\\.vscode/settings.json', CWD)).toBe(true)
    expect(isSensitivePath('/C:/Users/me/.gemini/oauth_creds.json', CWD)).toBe(true)
    expect(isSensitivePath('file:///C:/Users/me/.gemini/x', CWD)).toBe(true)
    expect(isSensitivePath('E:\\\\proj\\\\.env', CWD)).toBe(true)
  })

  it('resolves relative paths against the session folder', () => {
    expect(isSensitivePath('.env', CWD)).toBe(true)
    expect(isSensitivePath('./.git/config', CWD)).toBe(true)
    expect(isSensitivePath('.\\.vscode\\tasks.json', CWD)).toBe(true)
    expect(isSensitivePath('sub\\..\\.env', CWD)).toBe(true)
    expect(isSensitivePath('src/a.ts', CWD)).toBe(false)
    // A session that runs inside a protected folder: every relative path is inside it too.
    expect(isSensitivePath('config', 'E:\\proj\\.git')).toBe(true)
    expect(isSensitivePath('x.txt', 'C:\\Users\\me\\.gemini\\antigravity')).toBe(true)
  })

  it('follows .. out of and into protected folders', () => {
    expect(isSensitivePath('..\\..\\.gemini\\settings.json', 'C:\\Users\\me\\proj')).toBe(true)
    expect(isSensitivePath('..\\.git\\config', 'E:\\proj\\src')).toBe(true)
    // Leaving the protected folder lexically still touched its name: stay on the safe side.
    expect(isSensitivePath('.git\\..\\a.txt', CWD)).toBe(true)
  })

  it('expands ~ and the home variables', () => {
    expect(isSensitivePath('~/.gemini/settings.json', CWD)).toBe(true)
    expect(isSensitivePath('~\\.gemini', CWD)).toBe(true)
    expect(isSensitivePath('%USERPROFILE%\\.gemini\\x', CWD)).toBe(true)
    expect(isSensitivePath('$env:USERPROFILE\\.gemini\\x', CWD)).toBe(true)
    expect(isSensitivePath('$HOME/.gemini/x', CWD)).toBe(true)
  })

  it('sees through Windows spellings of the same name', () => {
    // Windows drops trailing dots and spaces, and ::$DATA names the file's main stream.
    expect(isSensitivePath('E:\\proj\\.env.', CWD)).toBe(true)
    expect(isSensitivePath('E:\\proj\\.git \\config', CWD)).toBe(true)
    expect(isSensitivePath('E:\\proj\\.env::$DATA', CWD)).toBe(true)
    expect(isSensitivePath('E:\\proj\\.git:stream', CWD)).toBe(true)
  })

  it('handles quotes and a missing session folder', () => {
    expect(isSensitivePath('"E:\\proj\\.env"', CWD)).toBe(true)
    expect(isSensitivePath('.env', null)).toBe(true)
    expect(isSensitivePath('a.txt', null)).toBe(false)
    expect(isSensitivePath('', CWD)).toBe(false)
  })
})

describe('touchesSensitivePath', () => {
  const tc = (extra: Partial<AcpToolCall>): AcpToolCall => ({ toolCallId: 't', ...extra })

  it('reads the path arguments agy sends', () => {
    expect(touchesSensitivePath(tc({ name: 'write_file', args: { Path: '.env' } }), CWD)).toBe(true)
    expect(
      touchesSensitivePath(
        tc({ name: 'edit_file', args: { TargetFile: 'E:\\proj\\.git\\x' } }),
        CWD
      )
    ).toBe(true)
    expect(
      touchesSensitivePath(tc({ name: 'view_file', rawInput: { AbsolutePath: '.vscode/a' } }), CWD)
    ).toBe(true)
    expect(
      touchesSensitivePath(tc({ name: 'list_dir', args: { DirectoryPath: '~/.gemini' } }), CWD)
    ).toBe(true)
    expect(
      touchesSensitivePath(tc({ name: 'x', args: { Paths: ['src/a.ts', '.env'] } }), CWD)
    ).toBe(true)
  })

  it('reads locations and diff paths', () => {
    expect(touchesSensitivePath(tc({ locations: [{ path: 'E:/proj/.env' }] }), CWD)).toBe(true)
    expect(
      touchesSensitivePath(
        tc({ content: [{ type: 'diff', path: 'E:\\proj\\.vscode\\x.json', newText: '' }] }),
        CWD
      )
    ).toBe(true)
  })

  it('reads the words of a command line and its working folder', () => {
    const cmd = (CommandLine: string, Cwd?: string): AcpToolCall =>
      tc({ name: 'run_command', kind: 'execute', args: { CommandLine, ...(Cwd ? { Cwd } : {}) } })
    expect(touchesSensitivePath(cmd('cat .env'), CWD)).toBe(true)
    expect(touchesSensitivePath(cmd('type "E:\\proj\\.git\\config"'), CWD)).toBe(true)
    expect(touchesSensitivePath(cmd('Get-Content -Path=.vscode/settings.json'), CWD)).toBe(true)
    expect(touchesSensitivePath(cmd('echo x > ~/.gemini/settings.json'), CWD)).toBe(true)
    expect(touchesSensitivePath(cmd('ls', 'E:\\proj\\.git'), CWD)).toBe(true)
    expect(touchesSensitivePath(cmd('npm test'), CWD)).toBe(false)
    expect(touchesSensitivePath(cmd('git status'), CWD)).toBe(false)
    expect(touchesSensitivePath(cmd('git add .gitignore'), CWD)).toBe(false)
  })

  it('does not treat file contents as paths', () => {
    expect(
      touchesSensitivePath(
        tc({
          name: 'write_file',
          args: { Path: 'README.md', Content: 'copy .env.example to .env' }
        }),
        CWD
      )
    ).toBe(false)
  })

  it('is false for an ordinary edit', () => {
    expect(
      touchesSensitivePath(
        tc({
          name: 'write_file',
          title: 'File E:/proj/src/a.ts',
          args: { Path: 'E:\\proj\\src\\a.ts' },
          locations: [{ path: 'E:/proj/src/a.ts' }]
        }),
        CWD
      )
    ).toBe(false)
  })
})
