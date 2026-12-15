import { describe, expect, it } from 'vitest'
import { parseDelimited, sniffDelimiter } from '../src/core/delimited'

describe('parseDelimited', () => {
  it('handles quotes, escaped quotes, embedded commas and newlines', () => {
    expect(parseDelimited('a,b\n"x, y","he said ""hi"""\n"multi\nline",3\n')).toEqual([['a', 'b'], ['x, y', 'he said "hi"'], ['multi\nline', '3']])
  })
  it('handles CRLF and a last line without a newline', () => {
    expect(parseDelimited('a,b\r\n1,2')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('splits TSV and sniffs semicolons', () => {
    expect(parseDelimited('a\tb\n1\t2', '\t')).toEqual([['a', 'b'], ['1', '2']])
    expect(sniffDelimiter('a;b;c\n1;2;3')).toBe(';')
  })
})
