import { splitReplies, withReplies } from '../../src/shared/reply-blocks'

test('replies go in front of the message, each with its quote, and read back the same', () => {
  const replies = [
    { quote: 'integration 要不要合进 main', text: '先不合，等验收做完。' },
    { quote: 'a <tag> & "quotes"\nsecond line', text: 'keep </reply> as text' }
  ]
  const out = withReplies(replies, 'and update the docs')
  expect(out.startsWith('<reply>\n<quote>\nintegration 要不要合进 main\n</quote>\n先不合')).toBe(
    true
  )
  expect(out.endsWith('\n\nand update the docs')).toBe(true)
  expect(splitReplies(out)).toEqual({ replies, rest: 'and update the docs' })
})

test('no replies: the message is unchanged and nothing is split off', () => {
  expect(withReplies([], 'hello')).toBe('hello')
  expect(splitReplies('hello')).toBeNull()
  expect(splitReplies('<reply>\nunclosed')).toBeNull()
})

test('a message of replies only has an empty rest; CRLF from a replay is read too', () => {
  const out = withReplies([{ quote: 'q', text: 'r' }], '')
  expect(splitReplies(out)).toEqual({ replies: [{ quote: 'q', text: 'r' }], rest: '' })
  expect(splitReplies(out.replace(/\n/g, '\r\n'))).toEqual({
    replies: [{ quote: 'q', text: 'r' }],
    rest: ''
  })
})
