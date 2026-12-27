import { describe, expect, it } from 'vitest'
import { parseCsv, writeCsv } from '@/lib/csv'
import { baseName, extensionOf, initials, plural, size } from '@/lib/format'

describe('tables stored as text', () => {
  it.each([
    ['commas', 'a,b\n1,2\n'],
    ['semicolons and Windows line ends', 'name;price\r\nLamp;12,50\r\n'],
    ['tabs', 'a\tb\n1\t2\n'],
    ['a mark at the start', '\ufeffa,b\n1,2\n'],
    ['quotes, commas and line breaks inside', 'a,b\n"He said ""hi""","one, two\nthree"\n'],
    ['empty cells', 'a,b,c\n,,\n1,,3\n'],
  ])('are written back exactly as they were: %s', (_what, source) => {
    expect(writeCsv(parseCsv(source))).toBe(source)
  })

  it('are read cell by cell', () => {
    expect(parseCsv('a;"b;c"\n"1\n2";3').rows).toEqual([['a', 'b;c'], ['1\n2', '3']])
    expect(parseCsv('one, "two"').separator).toBe(',')
    expect(parseCsv('').rows).toEqual([])
    expect(parseCsv('a,b\tc', true).rows).toEqual([['a,b', 'c']])
  })
})

describe('what people read', () => {
  it('is short and right', () => {
    expect([0, 1023, 1024, 1_500_000, 26_214_400, 5_368_709_120].map(size)).toEqual(['0 B', '1023 B', '1 KB', '1.4 MB', '25 MB', '5 GB'])
    expect(size(null)).toBe('')
    expect([plural(1, 'person', 'people'), plural(1200, 'message')]).toEqual(['1 person', '1,200 messages'])
    expect(['Mina Halden', 'mina', 'mina.halden@example.com', '李 小龙', '"Café" Rivière', ''].map(initials)).toEqual(['MH', 'M', 'M', '李小', 'CR', '?'])
    expect([extensionOf('a.tar.GZ'), extensionOf('README'), baseName('a.b.pdf')]).toEqual(['gz', '', 'a.b'])
  })
})
