import { normalizeAgyPath, fileUrlToPath } from '../../src/shared/paths'
test('POSIX-style drive path from tool_call_update', () => {
  expect(normalizeAgyPath('/C:/Users/demo/a/out.txt')).toBe('C:\\Users\\demo\\a\\out.txt')
})
test('forward-slash drive path from permission request', () => {
  expect(normalizeAgyPath('C:/Users/demo/a/out.txt')).toBe('C:\\Users\\demo\\a\\out.txt')
})
test('already-native path unchanged; drive letter upper-cased', () => {
  expect(normalizeAgyPath('c:\\x\\y.txt')).toBe('C:\\x\\y.txt')
})
test('file URL in agent text, with %20', () => {
  expect(fileUrlToPath('file:///C:/a%20b/hello.txt')).toBe('C:\\a b\\hello.txt')
  expect(fileUrlToPath('https://x.y')).toBeNull()
})
