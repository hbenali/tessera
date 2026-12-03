import { describe, expect, it } from 'vitest'
import { syntax, languageOf } from './syntax'

const kinds = (code: string, lang?: string) => syntax(code, lang).filter((t) => t.k).map((t) => `${t.k}:${t.v}`)

describe('syntax', () => {
  it('gives back exactly the text it was given', () => {
    const code = 'const a = "x" // hi\nlet b = 42; /* c */ fn(a)\n'
    expect(syntax(code, 'js').map((t) => t.v).join('')).toBe(code)
    expect(syntax(code).map((t) => t.v).join('')).toBe(code)
  })
  it('marks keywords, strings, comments, numbers and literals in JavaScript', () => {
    expect(kinds('const a = "x" // hi\nif (a) return 4.5 + null', 'js')).toEqual(['kw:const', 'str:"x"', 'com:// hi', 'kw:if', 'kw:return', 'num:4.5', 'lit:null'])
  })
  it('knows # comments and its own keywords in Python and shell', () => {
    expect(kinds("def f(x):\n  # note\n  return 'a'", 'python')).toEqual(['kw:def', 'com:# note', 'kw:return', "str:'a'"])
    expect(kinds('if [ -f x ]; then echo "y"; fi # done', 'bash')).toEqual(['kw:if', 'kw:then', 'kw:echo', 'str:"y"', 'kw:fi', 'com:# done'])
  })
  it('does not see a keyword inside a word, or a comment inside a string', () => {
    expect(kinds('const ifx = "a // b"', 'js')).toEqual(['kw:const', 'str:"a // b"'])
  })
  it('does SQL -- comments and keywords in any case', () => {
    expect(kinds('SELECT * FROM t -- all', 'sql')).toEqual(['kw:SELECT', 'kw:FROM', 'com:-- all'])
  })
  it('leaves very long code alone', () => {
    const big = 'const x = 1\n'.repeat(5000)
    expect(syntax(big, 'js')).toEqual([{ v: big }])
  })
  it('reads the language from the class other apps send, with common aliases', () => {
    expect(languageOf('language-ts')).toBe('js')
    expect(languageOf('language-py')).toBe('python')
    expect(languageOf('language-sh')).toBe('bash')
    expect(languageOf('language-weird')).toBeUndefined()
    expect(languageOf(undefined)).toBeUndefined()
  })
})
