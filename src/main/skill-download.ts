import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { skillMetadata } from './extensions'

/** Only public GitHub trees. Resolve the ref once; never execute downloaded files. */
export async function withGithubSkill<T>(
  url: string,
  valid: () => boolean,
  install: (dir: string, origin: string) => Promise<T>,
  request = fetch
): Promise<T> {
  const treeUrl = url.replace(/\/blob\/(.+)\/SKILL\.md$/, '/tree/$1')
  const match = /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/tree\/([\w.-]+)\/([^?#\\]+)$/.exec(
    treeUrl
  )
  if (!match) throw Error('EXT_SOURCE')
  const [, owner, repo, ref, raw] = match
  const path = raw.replace(/\/$/, '').replaceAll('%20', ' ')
  const safe = (s: string): boolean =>
    /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,119}$/u.test(s) &&
    !/[. ]$/.test(s) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)
  if (
    ![repo, ref].every(safe) ||
    !path.split('/').every((s) => safe(s) || s === '.curated' || s === '.system')
  )
    throw Error('EXT_SOURCE')
  const api = 'https://api.github.com/repos/' + owner + '/' + repo
  const signal = AbortSignal.timeout(60000)
  let budget = 16 * 1024 * 1024
  const get = async (address: string, max: number): Promise<Buffer> => {
    if (!valid()) throw Error('EXT_CANCELLED')
    const res = await request(address, { redirect: 'error', signal, credentials: 'omit' }).catch(
      (cause) => {
        throw new Error('EXT_DOWNLOAD', { cause })
      }
    )
    if (!res.ok || !res.body) throw Error('EXT_DOWNLOAD')
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!valid()) throw Error('EXT_CANCELLED')
        budget -= value.length
        max -= value.length
        if (budget < 0 || max < 0) throw Error('EXT_LIMIT')
        chunks.push(value)
      }
    } finally {
      await reader.cancel()
    }
    return Buffer.concat(chunks)
  }
  const commit = JSON.parse((await get(api + '/commits/' + ref, 2_000_000)).toString())
  const sha: string = commit?.sha
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) throw Error('EXT_DOWNLOAD')
  const tree = JSON.parse(
    (await get(api + '/git/trees/' + sha + '?recursive=1', 6_000_000)).toString()
  )
  if (tree.truncated || !Array.isArray(tree.tree)) throw Error('EXT_LIMIT')
  const files: string[] = []
  for (const item of tree.tree) {
    if (typeof item.path !== 'string' || !item.path.startsWith(path + '/') || item.type === 'tree')
      continue
    const name: string = item.path.slice(path.length + 1)
    if (
      item.type !== 'blob' ||
      !['100644', '100755'].includes(item.mode) ||
      !name.split('/').every(safe) ||
      name.split('/').length > 10 ||
      files.length >= 100 ||
      item.size > 2_000_000
    )
      throw Error('EXT_SOURCE')
    files.push(name)
  }
  if (!files.includes('SKILL.md')) throw Error('EXT_SOURCE')
  const root = await mkdtemp(join(tmpdir(), 'agy-skill-'))
  try {
    const folder = join(root, path.split('/').at(-1)!)
    const base =
      'https://raw.githubusercontent.com/' + owner + '/' + repo + '/' + sha + '/' + path + '/'
    for (const name of files) {
      const bytes = await get(base + name, 2_000_000)
      if (name === 'SKILL.md') skillMetadata(bytes.toString())
      const target = join(folder, name)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, bytes, { flag: 'wx' })
    }
    if (!valid()) throw Error('EXT_CANCELLED')
    return await install(folder, url + '\n' + sha)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
