import { describe, expect, test } from 'vitest'
import { serializeBlocks, splitBlocks, withBlocks } from '../../src/shared/prompt-blocks'

const TAGS = new Set(['x-ref', 'x-note'])

describe('prompt blocks', () => {
  test('round-trips label and text with < > & "', () => {
    const block = {
      tag: 'x-ref',
      label: 'a "b" <c> & d',
      text: 'if (a < b && c > d) "q"\n</x-ref>'
    }
    const out = withBlocks([block], 'hello')
    expect(out.startsWith('<x-ref label="a &quot;b&quot; &lt;c&gt; &amp; d">\n')).toBe(true)
    expect(splitBlocks(out, TAGS)).toEqual({ blocks: [block], rest: 'hello' })
  })

  test('several blocks then text', () => {
    const blocks = [
      { tag: 'x-ref', label: 'one', text: 'first\nsecond' },
      { tag: 'x-note', label: 'two', text: '' },
      { tag: 'x-ref', label: 'three', text: 'trailing newline\n' }
    ]
    const out = withBlocks(blocks, 'the message\nline 2')
    expect(out).toBe(`${serializeBlocks(blocks)}\n\nthe message\nline 2`)
    expect(splitBlocks(out, TAGS)).toEqual({ blocks, rest: 'the message\nline 2' })
  })

  test('no blocks leaves the text alone', () => {
    expect(withBlocks([], 'plain')).toBe('plain')
  })

  test('only blocks, no text', () => {
    const blocks = [{ tag: 'x-ref', label: 'l', text: 't' }]
    expect(splitBlocks(withBlocks(blocks, ''), TAGS)).toEqual({ blocks, rest: '' })
  })

  test('unknown or malformed blocks stay as text', () => {
    const good = serializeBlocks([{ tag: 'x-ref', label: 'l', text: 't' }])
    expect(splitBlocks(`hi\n\n${good}`, TAGS)).toBeNull()
    expect(splitBlocks('<y-other label="l">\nt\n</y-other>\n\nhi', TAGS)).toBeNull()
    expect(splitBlocks('<x-ref label="l">\nnever closed\n\nhi', TAGS)).toBeNull()
    expect(splitBlocks('<x-ref label="l">\nt\n</x-ref>tail', TAGS)).toBeNull()
    expect(splitBlocks('plain text', TAGS)).toBeNull()
  })

  test('a known block followed by an unknown one keeps the unknown one in the rest', () => {
    const text = `${serializeBlocks([{ tag: 'x-ref', label: 'l', text: 't' }])}\n\n<y-other label="m">\nu\n</y-other>\n\nhi`
    expect(splitBlocks(text, TAGS)).toEqual({
      blocks: [{ tag: 'x-ref', label: 'l', text: 't' }],
      rest: '<y-other label="m">\nu\n</y-other>\n\nhi'
    })
  })

  test('handles BOM and CRLF', () => {
    const text = '﻿<x-ref label="l">  \r\nline1\r\nline2\r\n</x-ref>\t\r\n\r\nbody\r\nmore'
    expect(splitBlocks(text, TAGS)).toEqual({
      blocks: [{ tag: 'x-ref', label: 'l', text: 'line1\nline2' }],
      rest: 'body\nmore'
    })
  })
})
