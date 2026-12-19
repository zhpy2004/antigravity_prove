import {
  parseAgyVersion,
  isVersionAtLeast,
  locateAgy,
  defaultAgyPath,
  candidateAgyPaths
} from '../../src/main/agy/locate'

test('parseAgyVersion takes x.y.z from the first line', () => {
  expect(parseAgyVersion('1.5.9\r\n')).toBe('1.5.9')
  expect(parseAgyVersion('agy version 1.6.0 (abc)\nmore')).toBe('1.6.0')
  expect(parseAgyVersion('garbage')).toBeNull()
})

test('isVersionAtLeast compares numerically', () => {
  expect(isVersionAtLeast('1.5.10', '1.5.9')).toBe(true)
  expect(isVersionAtLeast('1.5.9', '1.5.9')).toBe(true)
  expect(isVersionAtLeast('1.4.2', '1.5.9')).toBe(false)
  expect(isVersionAtLeast('2.0.0', '1.5.9')).toBe(true)
})

test('locateAgy rejects an old version, naming path and both versions', async () => {
  await expect(locateAgy({ path: 'C:\\x\\agy.exe', exec: async () => '1.4.2' })).rejects.toThrow(
    /C:\\x\\agy\.exe[\s\S]*1\.4\.2[\s\S]*1\.5\.9|1\.4\.2[\s\S]*1\.5\.9/
  )
  await expect(locateAgy({ path: 'C:\\x\\agy.exe', exec: async () => '1.4.2' })).rejects.toThrow(
    'C:\\x\\agy.exe'
  )
})

test('locateAgy rejects when the binary cannot run', async () => {
  await expect(
    locateAgy({
      path: 'C:\\nope\\agy.exe',
      exec: async () => {
        throw new Error('ENOENT')
      }
    })
  ).rejects.toThrow('C:\\nope\\agy.exe')
})

test('locateAgy resolves path and version when new enough', async () => {
  await expect(locateAgy({ path: 'C:\\y\\agy.exe', exec: async () => '1.5.9\n' })).resolves.toEqual(
    { path: 'C:\\y\\agy.exe', version: '1.5.9' }
  )
})

test('defaultAgyPath returns the primary USERPROFILE location', () => {
  expect(defaultAgyPath({ USERPROFILE: 'C:\\Users\\u' })).toBe(
    'C:\\Users\\u\\.gemini\\bin\\agy.exe'
  )
})

test('locateAgy uses AGY_PATH override and refuses to fall back when too old', async () => {
  const seen: string[] = []
  const env = {
    AGY_PATH: 'C:\\custom\\agy.exe',
    USERPROFILE: 'C:\\Users\\u',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    PATH: 'C:\\tools'
  }
  const exec = async (file: string): Promise<string> => {
    seen.push(file)
    if (file === 'C:\\custom\\agy.exe') return '1.4.2\n'
    return '1.6.1\n'
  }
  await expect(locateAgy({ env, exec })).rejects.toThrow(
    /AGY_PATH[\s\S]*C:\\custom\\agy\.exe[\s\S]*1\.4\.2[\s\S]*1\.5\.9/
  )
  expect(seen).toEqual(['C:\\custom\\agy.exe'])
})

test('locateAgy rejects AGY_PATH when missing or unreadable without calling exec or falling back', async () => {
  const exec = vi.fn(async () => '1.6.1\n')
  const env = {
    AGY_PATH: 'C:\\custom\\missing.exe',
    USERPROFILE: 'C:\\Users\\u',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    PATH: 'C:\\tools'
  }
  await expect(locateAgy({ env, exists: () => false, exec })).rejects.toThrow(
    /AGY_PATH[\s\S]*C:\\custom\\missing\.exe[\s\S]*1\.5\.9/
  )
  const statErr = await locateAgy({
    env,
    stat: async () => {
      throw new Error('EACCES')
    },
    exec
  }).catch((e: Error) => e)
  expect(statErr).toBeInstanceOf(Error)
  expect(statErr.message).toContain('AGY_PATH')
  expect(statErr.message).toContain('C:\\custom\\missing.exe')
  expect(statErr.message).toContain('EACCES')
  expect(statErr.message).toContain('1.5.9')
  expect(exec).not.toHaveBeenCalled()
})

test('candidateAgyPaths returns deduplicated candidates in priority order', () => {
  const candidates = candidateAgyPaths({
    USERPROFILE: 'C:\\Users\\u\\',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    PATH: ' ;"c:/Users/u/.gemini/bin/";C:\\Tools\\agy;C:\\Users\\u\\AppData\\Local\\agy\\bin;C:\\tools\\agy\\;C:\\Other '
  })
  expect(candidates).toEqual([
    'C:\\Users\\u\\.gemini\\bin\\agy.exe',
    'C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe',
    'C:\\Tools\\agy\\agy.exe',
    'C:\\Other\\agy.exe'
  ])
})

test('locateAgy skips missing or old candidates and picks highest valid semver', async () => {
  const env = {
    USERPROFILE: 'C:\\Users\\u',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    PATH: 'C:\\old;C:\\newest'
  }
  const files: Record<string, string> = {
    'C:\\Users\\u\\.gemini\\bin\\agy.exe': '1.4.2\n',
    'C:\\old\\agy.exe': '1.5.9\n',
    'C:\\newest\\agy.exe': '1.5.10\n'
  }
  const result = await locateAgy({
    env,
    exists: (p) => p in files,
    exec: async (p) => files[p]!
  })
  expect(result).toEqual({ path: 'C:\\newest\\agy.exe', version: '1.5.10' })
})

test('locateAgy breaks semver ties in priority order and probes duplicates once', async () => {
  const env = {
    USERPROFILE: 'C:\\Users\\u',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    PATH: 'C:\\Users\\u\\.gemini\\bin;C:\\first;C:\\second'
  }
  const primary = 'C:\\Users\\u\\.gemini\\bin\\agy.exe'
  const local = 'C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe'
  const first = 'C:\\first\\agy.exe'
  const second = 'C:\\second\\agy.exe'

  const probed: string[] = []
  const allEqual: Record<string, string> = {
    [primary]: '1.6.1\n',
    [local]: '1.6.1\n',
    [first]: '1.6.1\n',
    [second]: '1.6.1\n'
  }
  expect(
    await locateAgy({
      env,
      exists: (p) => p in allEqual,
      exec: async (p) => {
        probed.push(p)
        return allEqual[p]!
      }
    })
  ).toEqual({ path: primary, version: '1.6.1' })
  expect(probed).toEqual([primary, local, first, second])

  const withoutPrimary: Record<string, string> = {
    [local]: '1.6.1\n',
    [first]: '1.6.1\n',
    [second]: '1.6.1\n'
  }
  expect(
    await locateAgy({
      env,
      exists: (p) => p in withoutPrimary,
      exec: async (p) => withoutPrimary[p]!
    })
  ).toEqual({ path: local, version: '1.6.1' })

  const onlyPath: Record<string, string> = {
    [first]: '1.6.1\n',
    [second]: '1.6.1\n'
  }
  expect(
    await locateAgy({
      env,
      exists: (p) => p in onlyPath,
      exec: async (p) => onlyPath[p]!
    })
  ).toEqual({ path: first, version: '1.6.1' })
})

test('locateAgy reports all checked candidates when none satisfy MIN_AGY_VERSION', async () => {
  const env = {
    USERPROFILE: 'C:\\Users\\u',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    PATH: 'C:\\old;C:\\dir'
  }
  const err = await locateAgy({
    env,
    stat: async (p) => {
      if (p === 'C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe') throw new Error('ENOENT')
      if (p === 'C:\\dir\\agy.exe') return { isFile: () => false }
      return { isFile: () => true }
    },
    exec: async (p) => {
      if (p === 'C:\\Users\\u\\.gemini\\bin\\agy.exe') return '1.4.2\n'
      return '1.5.8\n'
    }
  }).catch((e: Error) => e)
  expect(err).toBeInstanceOf(Error)
  expect(err.message).toContain('1.5.9')
  expect(err.message).toContain('C:\\Users\\u\\.gemini\\bin\\agy.exe')
  expect(err.message).toContain('1.4.2')
  expect(err.message).toContain('C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe')
  expect(err.message).toContain('C:\\old\\agy.exe')
  expect(err.message).toContain('1.5.8')
  expect(err.message).toContain('C:\\dir\\agy.exe')
  expect(err.message).toContain('not a file')
})
