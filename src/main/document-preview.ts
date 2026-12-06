import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { FilePreview } from '../shared/ipc-contract'

export const DOCUMENT_LIMIT = 25 * 1024 * 1024
const FAILED: FilePreview = { kind: 'error', reason: 'documentFailed' }
const ZIP = Buffer.from([0x50, 0x4b, 3, 4])
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
const signatures = new Map([
  ['.doc', OLE],
  ['.xls', OLE],
  ['.ppt', OLE],
  ['.docx', ZIP],
  ['.xlsx', ZIP],
  ['.pptx', ZIP],
  ['.odt', ZIP],
  ['.ods', ZIP],
  ['.odp', ZIP],
  ['.rtf', Buffer.from('{\\rtf')]
])

export function isOfficeFile(ext: string): boolean {
  return signatures.has(ext)
}

// Never use the workspace's PATH or the user's running LibreOffice profile.
function officeBinary(): string | undefined {
  const locations =
    process.platform === 'win32'
      ? [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
          .filter((root): root is string => !!root)
          .map((root) => join(root, 'LibreOffice', 'program', 'soffice.com'))
      : [
          '/Applications/LibreOffice.app/Contents/MacOS/soffice',
          '/usr/bin/soffice',
          '/usr/local/bin/soffice'
        ]
  return locations.find((path) => existsSync(path))
}

const profileSettings = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
    <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  </item>
</oor:items>`

function convert(binary: string, dir: string, profile: string, input: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      binary,
      [
        '-env:UserInstallation=' + pathToFileURL(profile).href,
        '--headless',
        '--nologo',
        '--nodefault',
        '--norestore',
        '--convert-to',
        'pdf',
        '--outdir',
        dir,
        input
      ],
      { cwd: dir, windowsHide: true, stdio: 'ignore' }
    )
    const timer = setTimeout(() => {
      // soffice.com starts a child process. Stop only this isolated conversion.
      if (process.platform === 'win32' && child.pid) {
        const kill = spawn(
          join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
          ['/pid', String(child.pid), '/T', '/F'],
          { windowsHide: true, stdio: 'ignore' }
        )
        kill.on('error', () => child.kill())
      } else child.kill('SIGKILL')
      reject(new Error('Conversion timed out'))
    }, 45000)
    child.once('error', reject)
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('Conversion failed'))
    })
  })
}

function pdf(data: Buffer): FilePreview {
  if (!data.subarray(0, 1024).includes('%PDF-')) return FAILED
  return { kind: 'pdf', data: Uint8Array.from(data) }
}

let activeConversions = 0

/** Convert only the bytes already checked by previewFile, never reopen a link target. */
export async function previewDocument(ext: string, data: Buffer): Promise<FilePreview> {
  if (ext === '.pdf') return pdf(data)
  const signature = signatures.get(ext)
  if (!signature || !data.subarray(0, signature.length).equals(signature)) return FAILED
  const binary = officeBinary()
  if (!binary) return { kind: 'error', reason: 'officeMissing' }
  if (activeConversions >= 2) return { kind: 'error', reason: 'officeBusy' }
  activeConversions++
  let dir: string | undefined
  try {
    dir = await mkdtemp(join(tmpdir(), 'agy-office-'))
    const profile = join(dir, 'profile')
    const input = join(dir, 'input' + ext)
    await mkdir(join(profile, 'user'), { recursive: true })
    await writeFile(join(profile, 'user', 'registrymodifications.xcu'), profileSettings)
    await writeFile(input, data)
    await convert(binary, dir, profile, input)
    const output = join(dir, 'input.pdf')
    if ((await stat(output)).size > DOCUMENT_LIMIT) return { kind: 'error', reason: 'tooLarge' }
    return pdf(await readFile(output))
  } catch {
    return FAILED
  } finally {
    activeConversions--
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}
