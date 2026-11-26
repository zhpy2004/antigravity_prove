import { normalizeAgyPath, fileUrlToPath, normalizeCwd, folderName } from '../../src/shared/paths'
test('POSIX-style drive path from tool_call_update', () => {
  expect(normalizeAgyPath('/C:/Users/demo/a/out.txt')).toBe('C:\\Users\\demo\\a\\out.txt')
})
test('forward-slash drive path from permission request', () => {
  expect(normalizeAgyPath('C:/Users/demo/a/out.txt')).toBe('C:\\Users\\demo\\a\\out.txt')
})
test('already-native path unchanged; drive letter upper-cased', () => {
  expect(normalizeAgyPath('c:\\x\\y.txt')).toBe('C:\\x\\y.txt')
})
test('session/list cwd spellings all normalize to one native path', () => {
  expect(normalizeCwd('/E%3A/demo-workspace')).toBe('E:\\demo-workspace')
  expect(normalizeCwd('/E:/1')).toBe('E:\\1')
  expect(normalizeCwd('/D%3A/sample-notes')).toBe('D:\\sample-notes')
  expect(normalizeCwd('E:\\demo-workspace\\')).toBe('E:\\demo-workspace')
  expect(normalizeCwd('/C:/Users/a%20b/x')).toBe('C:\\Users\\a b\\x')
  expect(normalizeCwd('E:\\')).toBe('E:\\')
  expect(normalizeCwd('bad%zz')).toBe('bad%zz')
})

test('folderName gives the last path segment', () => {
  expect(folderName('E:\\demo-workspace')).toBe('demo-workspace')
  expect(folderName('C:\\')).toBe('C:\\')
})

test('file URL in agent text, with %20', () => {
  expect(fileUrlToPath('file:///C:/a%20b/hello.txt')).toBe('C:\\a b\\hello.txt')
  expect(fileUrlToPath('https://x.y')).toBeNull()
})
