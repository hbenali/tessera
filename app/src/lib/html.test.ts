import { describe, expect, it } from 'vitest'
import { hasStructure, htmlToMarkdown, looksLikeCode, sanitizeHtml } from './html'
import { render, spoilerContent, spoilerSource } from './markdown'

describe('sanitizeHtml', () => {
  it('drops scripts, styles, frames, forms and event handlers', () => {
    const out = sanitizeHtml('<p onclick="x()" style="color:red">hi</p><script>alert(1)</script><style>p{}</style><iframe src="//e"></iframe><form><input></form>')
    expect(out).toBe('<p>hi</p>')
  })
  it('keeps the formatting a chat can show', () => {
    expect(sanitizeHtml('<b>a</b> <i>b</i> <s>c</s> <code>d</code>')).toBe('<strong>a</strong> <em>b</em> <del>c</del> <code>d</code>')
    expect(sanitizeHtml('<ul><li>a</li></ul><ol start="3"><li>b</li></ol>')).toBe('<ul><li>a</li></ul><ol start="3"><li>b</li></ol>')
  })
  it('removes colours, fonts and images inside the text', () => {
    expect(sanitizeHtml('<font color="red" face="x">t</font><img src="https://e/x.png"><span style="font-family:x">u</span>')).toBe('tu')
  })
  it('refuses unsafe link targets and adds rel/target to safe ones', () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).toBe('x')
    expect(sanitizeHtml('<a href=" JaVa\nscript:alert(1)">x</a>')).toBe('x')
    expect(sanitizeHtml('<a href="https://a.test/?a=1&amp;b=2">x</a>')).toBe('<a href="https://a.test/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer nofollow">x</a>')
  })
  it('escapes stray markup and closes what was left open', () => {
    expect(sanitizeHtml('a < b <b>bold')).toBe('a &lt; b <strong>bold</strong>')
    expect(sanitizeHtml('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
  it('drops the reply fallback of other clients', () => {
    expect(sanitizeHtml('<mx-reply><blockquote>old</blockquote></mx-reply>new')).toBe('new')
  })
  it('keeps table spans only as small numbers', () => {
    expect(sanitizeHtml('<table><tr><td colspan="2" onclick="x">a</td><td colspan="999">b</td></tr></table>')).toContain('<td colspan="2">a</td><td>b</td>')
  })
})

describe('spoilers', () => {
  it('keeps a spoiler as a hidden, pressable span, with its reason', () => {
    expect(sanitizeHtml('a <span data-mx-spoiler>secret</span> b')).toBe('a <span class="spoiler" role="button" tabindex="0" aria-expanded="false">secret</span> b')
    expect(sanitizeHtml('<span data-mx-spoiler="ends &quot;badly&quot;">x</span>')).toBe('<span class="spoiler" role="button" tabindex="0" aria-expanded="false" data-reason="ends &quot;badly&quot;">x</span>')
  })
  it('drops any other span and its attributes but keeps the text', () => {
    expect(sanitizeHtml('<span style="color:red" onclick="x()">hi</span>')).toBe('hi')
  })
  it('the end of a plain span inside a spoiler does not end the spoiler early', () => {
    expect(sanitizeHtml('<span data-mx-spoiler><span>a</span> still hidden</span> shown')).toBe('<span class="spoiler" role="button" tabindex="0" aria-expanded="false">a still hidden</span> shown')
  })
  it('an unclosed spoiler is closed, and a stray end tag changes nothing', () => {
    expect(sanitizeHtml('<span data-mx-spoiler>x')).toBe('<span class="spoiler" role="button" tabindex="0" aria-expanded="false">x</span>')
    expect(sanitizeHtml('a</span>b')).toBe('ab')
  })
  it('a long reason is cut, and it cannot break out of its attribute', () => {
    const out = sanitizeHtml(`<span data-mx-spoiler='${'"><script>'.repeat(30)}'>x</span>`)
    expect(out).not.toMatch(/<script/)
    expect(/data-reason="([^"]*)"/.exec(out)![1].length).toBeLessThanOrEqual(100 * 6)
  })
})

describe('code languages', () => {
  it('keeps the language of a code block other apps send, and nothing else in its class', () => {
    expect(sanitizeHtml('<pre><code class="language-python">x</code></pre>', false)).toBe('<pre><code class="language-python">x</code></pre>')
    expect(sanitizeHtml('<pre><code class="evil language-js" onclick="x()">x</code></pre>', false)).toBe('<pre><code class="language-js">x</code></pre>')
    expect(sanitizeHtml('<code class="language-&quot;onx=1">x</code>', false)).toBe('<code>x</code>')
    expect(sanitizeHtml('<p class="language-js">x</p>', false)).toBe('<p>x</p>')
  })
  it('sends the language written after the fence', () => {
    expect(render('```ts\nconst a = 1\n```')).toContain('<pre tabindex="0"><code class="language-ts">const a = 1</code></pre>')
    expect(render('```\nplain\n```')).toContain('<pre tabindex="0"><code>plain</code></pre>')
  })
})

describe('spoilerContent', () => {
  it('hides the text, with its formatting, and keeps it out of the plain body', () => {
    const c = spoilerContent('the **butler** did it')
    expect(c.body).toBe('[Spoiler]')
    expect(c.formatted_body).toBe('<span data-mx-spoiler>the <strong>butler</strong> did it</span>')
    expect(sanitizeHtml(c.formatted_body as string)).toBe('<span class="spoiler" role="button" tabindex="0" aria-expanded="false">the <strong>butler</strong> did it</span>')
  })
  it('escapes what is typed', () => expect(spoilerContent('<img src=x onerror=alert(1)>').formatted_body).toBe('<span data-mx-spoiler>&lt;img src=x onerror=alert(1)&gt;</span>'))
})

describe('spoilerSource', () => {
  it('gives back what was typed for a spoiler Tessera sent, so it can be edited', () => {
    expect(spoilerSource(spoilerContent('the **butler**\ndid it'))).toBe('the **butler**\ndid it')
  })
  it('reads a whole-message spoiler without the mark (Tessera 1.10, other apps) back into markdown', () => {
    expect(spoilerSource({ body: '[Spoiler]', format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>the <strong>butler</strong> did it</span>' })).toBe('the **butler** did it')
  })
  it('is not offered for a message that only has a spoiler inside it, or has a reason, or none', () => {
    expect(spoilerSource({ body: 'x', format: 'org.matrix.custom.html', formatted_body: 'the end: <span data-mx-spoiler>he did it</span>' })).toBeUndefined()
    expect(spoilerSource({ body: 'x', format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler="s2">a</span>' })).toBeUndefined()
    expect(spoilerSource({ body: 'x', format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>a</span> <span data-mx-spoiler>b</span>' })).toBeUndefined()
    expect(spoilerSource({ body: 'hello' })).toBeUndefined()
  })
  it('does not trust a mark that disagrees with what is shown', () => {
    // The mark is only a convenience: the shown spoiler decides, so a forged mark cannot put other text in the edit box.
    const c = { ...spoilerContent('real'), 'ovh.hbenali.tessera.spoiler': 'forged' }
    expect(spoilerSource(c)).toBe('real')
  })
})

describe('htmlToMarkdown', () => {
  it('keeps paragraphs, bold, italic, strikethrough and links', () => {
    const { md } = htmlToMarkdown('<p>One <b>two</b> <i>three</i> <s>four</s></p><p>Five <a href="https://a.test">link</a></p>')
    expect(md).toBe('One **two** *three* ~~four~~\n\nFive [link](https://a.test)')
  })
  it('keeps bulleted and numbered lists, nested ones too', () => {
    expect(htmlToMarkdown('<ul><li>a</li><li>b<ol><li>x</li><li>y</li></ol></li></ul>').md).toBe('- a\n- b\n  1. x\n  2. y')
  })
  it('escapes backslashes before pipes in table cells', () => {
    const { md } = htmlToMarkdown('<table><tr><th>a</th><th>b</th></tr><tr><td>x\\|y</td><td>z</td></tr></table>')
    expect(md).toContain('| x\\\\\\|y | z |')
  })

  it('keeps a table as a Markdown table with its header row', () => {
    const { md } = htmlToMarkdown('<table><tr><th>Week</th><th>Tickets</th></tr><tr><td>40</td><td>42</td></tr></table>')
    expect(md).toBe('| Week | Tickets |\n| --- | --- |\n| 40 | 42 |')
    expect(render(md)).toContain('<th>Week</th>')
  })
  it('keeps merged cells as empty ones and line breaks inside a cell', () => {
    const { md } = htmlToMarkdown('<table><tr><th colspan="2">T</th></tr><tr><td>a<br>b</td><td rowspan="2">c</td></tr><tr><td>d</td></tr></table>')
    expect(md.split('\n')).toEqual(['| T |  |', '| --- | --- |', '| a<br>b | c |', '| d |  |'])
  })
  it('keeps a code block as pasted, spaces and backslashes included', () => {
    expect(htmlToMarkdown('<pre><code>if (a) {\n    b("C:\\temp")\n}</code></pre>').md).toBe('```\nif (a) {\n    b("C:\\temp")\n}\n```')
  })
  it('keeps inline code and quotes', () => {
    expect(htmlToMarkdown('<p>run <code>npm test</code></p><blockquote>quoted<br>twice</blockquote>').md).toBe('run `npm test`\n\n> quoted\n> twice')
  })
  it('lists the pictures, in order, and leaves them out of the text', () => {
    const r = htmlToMarkdown('<p>a<img src="https://e/1.png"></p><img src="data:image/png;base64,AA"><img src="javascript:x">')
    expect(r.images).toEqual(['https://e/1.png', 'data:image/png;base64,AA'])
    expect(r.md).toBe('a')
  })
  it('drops scripts, styles and colours without notice', () => {
    expect(htmlToMarkdown('<style>p{}</style><p style="color:red">x</p><script>y()</script>').md).toBe('x')
  })
  it('refuses unsafe links', () => {
    expect(htmlToMarkdown('<a href="javascript:alert(1)">x</a>').md).toBe('x')
  })
})

describe('paste detection', () => {
  it('leaves code from an editor or a terminal as plain text', () => {
    expect(looksLikeCode('<div style="font-family: Consolas, monospace; white-space: pre;">  a\n    b</div>')).toBe(true)
    expect(hasStructure('<div style="font-family: Consolas, monospace; white-space: pre;">a</div>')).toBe(false)
  })
  it('converts a document with structure', () => {
    expect(hasStructure('<ul><li>a</li></ul>')).toBe(true)
    expect(hasStructure('<table><tr><td>a</td></tr></table>')).toBe(true)
  })
})
