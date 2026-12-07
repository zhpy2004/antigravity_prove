import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const exec = promisify(execFile)
type Run = (args: string[]) => Promise<string>
export async function cleanArchivedConversation(
  id: string,
  exe: string,
  eligible: () => Promise<boolean>,
  approve: () => Promise<boolean>,
  run: Run = async (args) =>
    (await exec(exe, args, { windowsHide: true, timeout: 30000, maxBuffer: 65536 })).stdout
): Promise<boolean> {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) || !(await eligible()))
    throw Error('WORK_SESSION')
  const preview = await run(['conversations', 'clean', '--dry-run', id])
  const ids = preview
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[0])
    .filter((x) => /^[a-f\d-]{36}$/i.test(x))
  if (
    !/^Matched 1 conversation\(s\) to delete /.test(preview) ||
    ids.length !== 1 ||
    ids[0] !== id ||
    !preview.includes('Dry run only; no changes made.')
  )
    throw Error('WORK_SESSION')
  if (!(await approve()) || !(await eligible())) return false
  await run(['conversations', 'clean', '--yes', id])
  return true
}
