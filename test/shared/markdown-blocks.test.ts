import { describe, expect, test } from 'vitest'
import { splitMarkdownBlocks } from '../../src/shared/markdown-blocks'

describe('splitMarkdownBlocks', () => {
  test('handles empty input and single incomplete block', () => {
    expect(splitMarkdownBlocks('')).toEqual({ completed: [], tail: '' })
    expect(splitMarkdownBlocks('Hello world')).toEqual({ completed: [], tail: 'Hello world' })
  })

  test('splits completed top-level headings and paragraphs from the live tail', () => {
    const src = '# Title\n\nFirst paragraph.\n\nSecond paragraph streaming'
    expect(splitMarkdownBlocks(src)).toEqual({
      completed: ['# Title', 'First paragraph.'],
      tail: 'Second paragraph streaming'
    })
  })

  test('never splits inside unclosed backtick or tilde fenced code blocks', () => {
    const backtick = '# Intro\n\n```ts\nconst a = 1\n\nconst b = 2'
    expect(splitMarkdownBlocks(backtick)).toEqual({
      completed: ['# Intro'],
      tail: '```ts\nconst a = 1\n\nconst b = 2'
    })

    const tilde = '~~~\nline 1\n\n```not-a-close\n\nline 2'
    expect(splitMarkdownBlocks(tilde)).toEqual({
      completed: [],
      tail: '~~~\nline 1\n\n```not-a-close\n\nline 2'
    })

    const nestedTicks = '````md\n```ts\nx\n```\n\nstill inside'
    expect(splitMarkdownBlocks(nestedTicks)).toEqual({
      completed: [],
      tail: '````md\n```ts\nx\n```\n\nstill inside'
    })
  })

  test('finalizes a fenced code block once closed and followed by the next block', () => {
    const src = 'Intro\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\nAfter code'
    expect(splitMarkdownBlocks(src)).toEqual({
      completed: ['Intro', '```ts\nconst a = 1\n\nconst b = 2\n```'],
      tail: 'After code'
    })
  })

  test('keeps loose lists together until a non-list block starts', () => {
    const openList = '1. first\n\n2. second'
    expect(splitMarkdownBlocks(openList)).toEqual({
      completed: [],
      tail: '1. first\n\n2. second'
    })

    const closedList = '1. first\n\n2. second\n\nDone.'
    expect(splitMarkdownBlocks(closedList)).toEqual({
      completed: ['1. first\n\n2. second'],
      tail: 'Done.'
    })

    const indentedContinuation = '- item\n\n  continuation\n\nAfter'
    expect(splitMarkdownBlocks(indentedContinuation)).toEqual({
      completed: ['- item\n\n  continuation'],
      tail: 'After'
    })
  })

  test('falls back safely when reference-link definitions are present', () => {
    const src = 'See [docs][ref].\n\nMore text.\n\n[ref]: https://example.com'
    expect(splitMarkdownBlocks(src)).toEqual({
      completed: [],
      tail: src
    })
  })
})
