import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn } from './lib.mjs'

// Pasted formatted text, lists, tables, code, quotes, copy with formatting, and Share with a comment.
describe('rich text and sharing', () => {
  let server, browser, data, page, other, room
  const enc = encodeURIComponent
  const box = () => page.getByLabel('Message', { exact: true })
  const msg = (text) => page.locator('article').filter({ hasText: text }).last()
  const history = async (id) => (await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(id)}/messages?dir=b&limit=10`)).chunk.filter((e) => e.type === 'm.room.message')
  /** A paste event carrying HTML and plain text, as a browser makes one when copying from a document or a web page. */
  const paste = (html, plain = 'x') =>
    page.evaluate(([html, plain]) => {
      const dt = new DataTransfer()
      dt.setData('text/html', html)
      dt.setData('text/plain', plain)
      const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      document.querySelector('textarea').dispatchEvent(e)
      return e.defaultPrevented
    }, [html, plain])
  async function more(text, item) {
    for (let i = 0; ; i++) {
      try {
        await msg(text).scrollIntoViewIfNeeded()
        await msg(text).hover()
        await msg(text).getByRole('button', { name: 'More actions' }).click({ timeout: 5000 })
        await page.getByRole('menuitem', { name: item }).waitFor({ timeout: 1500 })
        break
      } catch (e) {
        if (i >= 4) throw e
        await page.keyboard.press('Escape')
        await page.mouse.move(5, 5)
        await page.waitForTimeout(300)
      }
    }
    await page.getByRole('menuitem', { name: item }).click()
  }

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    other = (await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'Marketing team', preset: 'private_chat' })).room_id
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
    page = await ctx.newPage()
    await signIn(page, server.url, data.alice)
    await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /e2e room/ }).first().click()
    await box().waitFor()
    room = data.room
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('keeps the layout of pasted text: lists, bold, links and a table', async () => {
    const prevented = await paste(
      '<p>Before <b>Friday</b>, please check:</p><ul><li>Update the notes</li><li>Run the upgrade</li></ul><table><tr><th>Task</th><th>Owner</th></tr><tr><td>Upgrade</td><td>Sarah</td></tr></table><p>See <a href="https://example.org/x">the plan</a></p><script>alert(1)</script>',
    )
    assert.equal(prevented, true)
    const v = await box().inputValue()
    assert.match(v, /Before \*\*Friday\*\*, please check:/)
    assert.match(v, /- Update the notes\n- Run the upgrade/)
    assert.match(v, /\| Task \| Owner \|\n\| --- \| --- \|\n\| Upgrade \| Sarah \|/)
    assert.match(v, /\[the plan\]\(https:\/\/example\.org\/x\)/)
    assert.ok(!v.includes('alert'))
    await box().press('Enter')
    await msg('Update the notes').locator('ul li').first().waitFor()
    assert.equal(await msg('Update the notes').locator('table th').first().innerText(), 'Task')
    assert.equal(await msg('Update the notes').locator('a[href="https://example.org/x"]').count(), 1)
    // other clients get the formatting too
    let last
    for (let i = 0; i < 20 && !last?.content.formatted_body; i++) { await page.waitForTimeout(300); last = (await history(room))[0] }
    assert.equal(last.content.format, 'org.matrix.custom.html')
    assert.match(last.content.formatted_body, /<ul><li>Update the notes<\/li>/)
    assert.ok(!last.content.formatted_body.includes('<script'))
  })

  it('leaves text from a code editor exactly as pasted', async () => {
    const prevented = await paste('<div style="font-family: Consolas, monospace; white-space: pre;">if (a) {<br>    b("C:\\temp")<br>}</div>', 'if (a) {\n    b("C:\\temp")\n}')
    assert.equal(prevented, false)
  })

  it('attaches pasted pictures after the text, and warns about one that cannot be retrieved', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    await paste(`<p>Pictures here</p><ul><li>a</li></ul><img src="${png}"><img src="http://127.0.0.1:1/missing.png">`)
    await page.getByText('An image could not be retrieved and was not attached').waitFor()
    assert.equal(await page.getByRole('list', { name: 'Files to send' }).locator('li').count(), 1)
    await box().press('Enter')
    await msg('Pictures here').waitFor()
    let evs = []
    for (let i = 0; i < 30 && evs[0]?.content.msgtype !== 'm.image'; i++) { await page.waitForTimeout(500); evs = await history(room) }
    assert.equal(evs[0].content.msgtype, 'm.image')
    assert.match(evs[1].content.body, /Pictures here/)
  })

  it('quotes, shares code and shows a long line sideways', async () => {
    await box().fill('> The release is planned for Friday\n> after the upgrade test.\n\n```\n' + 'x'.repeat(300) + '\n```\n\nand `inline`')
    await box().press('Enter')
    await msg('and inline').locator('blockquote').waitFor()
    assert.equal(await msg('and inline').locator('blockquote').count(), 1)
    await page.waitForTimeout(1500) // the local echo is replaced by the server's copy
    await msg('and inline').scrollIntoViewIfNeeded()
    const pre = msg('and inline').locator('pre')
    assert.ok(await pre.evaluate((n) => n.scrollWidth > n.clientWidth))
    assert.equal(await pre.getAttribute('tabindex'), '0')
  })

  it('the Code button: a block for several lines, an empty block with nothing selected', async () => {
    await box().fill('a\nb')
    await box().press('Control+a')
    await page.getByRole('button', { name: 'Code', exact: true }).click()
    assert.equal(await box().inputValue(), '```\na\nb\n```')
    await box().fill('')
    await page.getByRole('button', { name: 'Code', exact: true }).click()
    assert.equal(await box().inputValue(), '```\n\n```')
    await box().fill('')
  })

  it('shows another app\'s formatted message made safe, with no colours or embedded content', async () => {
    await send(data.bob, room, {
      msgtype: 'm.text',
      body: 'Plan: a, b',
      format: 'org.matrix.custom.html',
      formatted_body: '<h1>Title</h1><font color="red">Plan:</font><ol><li>a</li><li style="color:red">b</li></ol><img src="https://example.org/x.png"><iframe src="https://example.org"></iframe><script>window.pwn=1</script>',
    })
    const m = msg('Plan:')
    await m.locator('ol li').first().waitFor()
    assert.equal(await m.locator('ol li').count(), 2)
    assert.equal(await m.locator('.text').locator('iframe, script, img, font').count(), 0)
    assert.equal(await m.locator('.text [style]').count(), 0)
    assert.equal(await page.evaluate(() => window.pwn), undefined)
  })

  it('the room list shows a formatted message as plain text on one line', async () => {
    await send(data.bob, room, { msgtype: 'm.text', body: '**Bold** and\n- one\n- two' })
    await page.getByRole('navigation', { name: 'Rooms' }).getByText('Bold and one two').first().waitFor()
  })

  it('copies a message with its formatting', async () => {
    await page.waitForTimeout(1000)
    await more('Plan:', 'Copy text')
    await page.getByText('Message copied').first().waitFor()
    const clip = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read()
      return { html: await (await item.getType('text/html')).text(), plain: await (await item.getType('text/plain')).text() }
    })
    assert.match(clip.html, /<ol><li>a<\/li><li>b<\/li><\/ol>/)
    assert.equal(clip.plain, 'Plan: a, b')
    assert.ok(!/<(script|iframe|img|font)|style=/.test(clip.html))
    // a message written here: pasted back into the box it is Markdown again
    await box().fill('Before **Friday**:\n- one\n- two')
    await box().press('Enter')
    await msg('Before Friday').locator('ul').waitFor()
    await page.waitForTimeout(1500)
    await box().click()
    await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob(['<p>Before <b>Friday</b>:</p><ul><li>one</li><li>two</li></ul>'], { type: 'text/html' }), 'text/plain': new Blob(['x'], { type: 'text/plain' }) })]))
    await page.keyboard.press('Control+v')
    assert.match(await box().inputValue(), /Before \*\*Friday\*\*:\n+- one\n- two/)
    await box().fill('')
  })

  it('shares a message to a chosen conversation, with a comment and "Shared from"', async () => {
    await page.waitForTimeout(1000)
    await more('Plan:', 'Share')
    const dlg = page.getByRole('dialog', { name: 'Share to a conversation' })
    assert.equal(await dlg.getByRole('button', { name: 'Share', exact: true }).isDisabled(), true)
    await dlg.getByLabel('Search conversations').fill('zzzz')
    await dlg.getByText('No conversation matches').waitFor()
    await dlg.getByLabel('Search conversations').fill('')
    assert.ok((await dlg.getByRole('radio').count()) <= 5)
    await dlg.getByLabel('Search conversations').fill('market')
    await dlg.getByRole('radio').check()
    await dlg.getByLabel('Add a comment (optional)').fill('For the launch checklist')
    await dlg.getByRole('button', { name: 'Share', exact: true }).click()
    await page.getByText('Message shared in Marketing team').waitFor()
    const evs = await history(other)
    assert.equal(evs[1].content.body, 'For the launch checklist')
    assert.match(evs[0].content.body, /^\*Shared from .+\*\nPlan: a, b/)
    assert.match(evs[0].content.formatted_body, /^<p><em>Shared from .+<\/em><\/p>.*<ol><li>a<\/li><li>b<\/li><\/ol>/)
    assert.ok(!evs[0].content.formatted_body.includes('e2e room'))
  })
})
