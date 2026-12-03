import { expect, test } from 'vitest'
import { formatExact, formatTokens } from '../../src/shared/format'

test.each([
  [0, '0'],
  [8, '8'],
  [999, '999'],
  [999.6, '1K'],
  [1000, '1K'],
  [2916, '2.9K'],
  [13_133, '13.1K'],
  [17_012, '17K'],
  [999_949, '999.9K'],
  [999_950, '1M'],
  [1_000_000, '1M'],
  [1_031_564, '1M'],
  [1_048_576, '1M'],
  [4_560_000, '4.6M']
])('formatTokens(%d) = %s', (n, out) => {
  expect(formatTokens(n)).toBe(out)
})

test('formatExact groups thousands the same way in every locale', () => {
  expect(formatExact(1_048_576)).toBe('1,048,576')
  expect(formatExact(17_012.4)).toBe('17,012')
})
