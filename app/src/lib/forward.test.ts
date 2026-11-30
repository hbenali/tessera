import { describe, expect, it } from 'vitest'
import { forwardContent } from './forward'

describe('forwardContent', () => {
  it('drops replies, threads, edits, mentions and html', () => {
    const r = forwardContent({ msgtype: 'm.text', body: '> <@a:x> old\n\nnew', format: 'org.matrix.custom.html', formatted_body: '<mx-reply>x</mx-reply>new', 'm.relates_to': { 'm.in_reply_to': { event_id: '$e' } }, 'm.mentions': { user_ids: ['@a:x'] } }, true)
    expect(r).toEqual({ content: { msgtype: 'm.text', body: 'new' } })
  })
  it('does not put an encrypted file (and its key) into a room that is not encrypted', () => {
    const file = { msgtype: 'm.file', body: 'a.pdf', file: { url: 'mxc://x/y', key: { k: 'SECRET' } } }
    expect(forwardContent(file, false)).toMatchObject({ error: expect.stringMatching(/not encrypted/) })
    expect(forwardContent(file, true)).toHaveProperty('content.file.key.k', 'SECRET')
  })
  it('an unencrypted attachment goes anywhere', () => {
    expect(forwardContent({ msgtype: 'm.image', body: 'i.png', url: 'mxc://x/y' }, false)).toHaveProperty('content.url', 'mxc://x/y')
  })
})

import { shareContent } from './forward'
import { foreignHtml, formattedBody, MD_MARK, richContent } from './markdown'

describe('shareContent', () => {
  it('puts "Shared from <author>" above a text message and keeps its formatting', () => {
    const r = shareContent({ msgtype: 'm.text', body: '- a\n- b', [MD_MARK]: true, 'm.relates_to': { x: 1 } }, false, 'Manon')
    if ('error' in r) throw new Error(r.error)
    expect(r.contents).toHaveLength(1)
    expect(r.contents[0].body).toBe('*Shared from Manon*\n- a\n- b')
    expect(String(r.contents[0].formatted_body)).toContain('<ul><li>a</li><li>b</li></ul>')
    expect(r.contents[0]['m.relates_to']).toBeUndefined()
  })
  it('keeps the formatted body of another app, made safe, under the line', () => {
    const r = shareContent({ msgtype: 'm.text', body: 'x', format: 'org.matrix.custom.html', formatted_body: '<b>x</b><script>1</script>' }, false, 'Lucas')
    if ('error' in r) throw new Error(r.error)
    expect(r.contents[0].formatted_body).toBe('<p><em>Shared from Lucas</em></p><strong>x</strong>')
  })
  it('sends the line first for a file, which keeps its attachment', () => {
    const r = shareContent({ msgtype: 'm.file', body: 'a.pdf', url: 'mxc://s/1' }, false, 'Julie')
    if ('error' in r) throw new Error(r.error)
    expect(r.contents).toEqual([{ msgtype: 'm.text', body: 'Shared from Julie' }, { msgtype: 'm.file', body: 'a.pdf', url: 'mxc://s/1' }])
  })
  it('does not name the original conversation', () => {
    const r = shareContent({ msgtype: 'm.text', body: 'hi', room_id: '!x:y' }, false, 'A')
    expect(JSON.stringify(r)).not.toContain('Marketing')
  })
  it('still refuses an encrypted file for a room that is not encrypted', () => {
    expect('error' in shareContent({ msgtype: 'm.file', body: 'a', file: { url: 'mxc://s/1' } }, false, 'A')).toBe(true)
  })
})

describe('formatted bodies', () => {
  it('sends formatting for other clients, with line breaks, and nothing for plain text', () => {
    expect(formattedBody('plain text')).toBeUndefined()
    expect(formattedBody('**a**\nb')).toBe('<strong>a</strong><br>b')
    expect(richContent('hi')).toEqual({})
    expect(richContent('`x`')).toMatchObject({ format: 'org.matrix.custom.html', [MD_MARK]: true })
  })
  it('keeps code lines as they are', () => {
    expect(formattedBody('```\na\n  b\n```')).toContain('<code>a\n  b</code>')
  })
  it('shows a foreign message from its safe HTML but a message written here from its Markdown', () => {
    expect(foreignHtml({ format: 'org.matrix.custom.html', formatted_body: '<font color="red">x</font><img src="x" onerror="1">' })).toBe('x')
    expect(foreignHtml({ format: 'org.matrix.custom.html', formatted_body: '<b>x</b>', [MD_MARK]: true })).toBeUndefined()
    expect(foreignHtml({ body: 'x' })).toBeUndefined()
  })
})
