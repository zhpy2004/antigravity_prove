import {
  parseAgyVersion,
  isVersionAtLeast,
  locateAgy,
  defaultAgyPath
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

test('defaultAgyPath uses USERPROFILE, never PATH', () => {
  expect(defaultAgyPath({ USERPROFILE: 'C:\\Users\\u' })).toBe(
    'C:\\Users\\u\\.gemini\\bin\\agy.exe'
  )
})
