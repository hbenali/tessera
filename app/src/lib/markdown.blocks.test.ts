import { describe, expect, it } from 'vitest'
import { plainMarkdown, render } from './markdown'

describe('markdown blocks', () => {
  it('renders bulleted and numbered lists, with nesting', () => {
    expect(render('- one\n- two')).toBe('<ul><li>one</li><li>two</li></ul>')
    expect(render('1. a\n2. b')).toBe('<ol><li>a</li><li>b</li></ol>')
    expect(render('- a\n  - b\n- c')).toBe('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>')
    expect(render('* star item')).toBe('<ul><li>star item</li></ul>')
  })
  it('keeps text before and after a list on its own lines', () => {
    expect(render('Before:\n- a\nAfter')).toBe('Before:<ul><li>a</li></ul>After')
  })
  it('renders a table with a header row, and escapes its cells', () => {
    const out = render('| A | B |\n| --- | --- |\n| **x** | <i> |\n| 1<br>2 | 3 |')
    expect(out).toContain('<thead><tr><th>A</th><th>B</th></tr></thead>')
    expect(out).toContain('<td><strong>x</strong></td><td>&lt;i&gt;</td>')
    expect(out).toContain('<td>1<br>2</td>')
    expect(out).toContain('role="region"')
    expect(out).not.toContain('<i>')
  })
  it('does not make a table without a separator row', () => {
    expect(render('| a | b |')).toBe('| a | b |')
  })
  it('merges consecutive quote lines into one quote', () => {
    expect(render('> a\n> b')).toBe('<blockquote>a\nb</blockquote>')
  })
  it('turns [text](https://x) into a link and refuses other schemes', () => {
    expect(render('[site](https://a.test/p)')).toBe('<a href="https://a.test/p" target="_blank" rel="noopener noreferrer nofollow">site</a>')
    expect(render('[x](javascript:alert(1))')).not.toContain('<a ')
  })
  it('keeps code blocks literal, tables and lists included', () => {
    expect(render('```\n- a\n| x | y |\n```')).toContain('<code>- a\n| x | y |</code>')
  })
  it('makes one plain line for the room list', () => {
    expect(plainMarkdown('**Hi** [there](https://a.test)\n- one\n- two\n`x`')).toBe('Hi there one two x')
    expect(plainMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe('A B 1 2')
  })
})

describe('blank lines around blocks', () => {
  it('does not show the gap between a paragraph and a list as an empty line', () => {
    expect(render('Before:\n\n- a\n\nAfter')).toBe('Before:<ul><li>a</li></ul>After')
  })
  it('keeps blank lines between ordinary paragraphs', () => {
    expect(render('a\n\nb')).toBe('a\n\nb')
  })
})
