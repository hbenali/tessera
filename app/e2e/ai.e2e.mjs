import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, signIn } from './lib.mjs'

// The writing assistant against a fake OpenAI-compatible model: prompt mode writes a draft and posts nothing, a received
// message can be translated, and nothing goes to the model before it is set up.
describe('writing assistant', () => {
  let server, browser, data, page, model, calls = []
  const enc = encodeURIComponent
  const composer = () => page.getByRole('combobox', { name: 'Message' })
  const newest = async () => (await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=10`)).chunk.find((e) => e.type === 'm.room.message' && e.sender === data.alice.userId)?.content.body

  before(async () => {
    model = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', '*')
      if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return }
      let b = ''
      req.on('data', (c) => (b += c))
      req.on('end', () => {
        const body = JSON.parse(b); calls.push(body)
        const sys = body.messages[0].content
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ choices: [{ message: { content: sys.includes('Translate') ? 'Bonjour le monde' : 'I will be ten minutes late, sorry!' } }] }))
      })
    })
    await new Promise((r) => model.listen(0, '127.0.0.1', r))
    server = await app()
    browser = await launch()
    data = await seed()
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    page = await ctx.newPage()
    await signIn(page, server.url, data.alice)
    await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /e2e room/ }).first().click()
    await page.locator('article').filter({ hasText: 'thanks' }).last().waitFor()
  })
  after(async () => { await browser?.close(); server?.stop(); model?.close() })

  it('shows nothing and sends nothing until it is set up', async () => {
    assert.equal(await page.getByRole('button', { name: 'Writing assistant' }).count(), 0)
    assert.equal(calls.length, 0)
    const port = model.address().port
    await page.evaluate((p) => localStorage.setItem('tessera.ai', JSON.stringify({ url: `http://127.0.0.1:${p}/v1`, key: 'k', model: 'm' })), port)
    await page.reload()
    await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /e2e room/ }).first().click()
    await page.locator('article').filter({ hasText: 'thanks' }).last().waitFor()
  })

  it('prompt mode writes a draft for review and posts nothing', async () => {
    const before = await newest()
    await page.getByRole('button', { name: 'Writing assistant' }).click()
    await page.getByRole('menuitemcheckbox').click()
    assert.match(await page.locator('.ctx.ai').innerText(), /127\.0\.0\.1/)
    for (const name of ['Record a voice message', 'Stickers and GIFs']) assert.equal(await page.getByRole('button', { name }).count(), 0, `${name} would post the room from prompt mode`)
    await composer().fill('tell them I am late')
    await new Promise((r) => setTimeout(r, 700))
    const draft = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => /draft/i.test(k)).map(([, v]) => v).join('|'))
    assert.ok(!draft.includes('tell them I am late'), 'the instruction is not saved as a draft')
    const later = page.getByRole('button', { name: 'Send later' })
    assert.ok((await later.count()) === 0 || (await later.isDisabled()), 'Send later cannot schedule the instruction')
    await composer().press('Enter')
    await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('ten minutes late'))
    assert.equal(await page.locator('.ctx.ai').count(), 0, 'the mode ends once the draft is written')
    await new Promise((r) => setTimeout(r, 800))
    assert.equal(await newest(), before, 'nothing was posted')
    assert.equal(calls.length, 1)
    assert.ok(!JSON.stringify(calls[0]).includes('thanks'), 'no other message went to the model')
    await composer().fill('')
  })

  it('translates a received message and leaves it unchanged', async () => {
    const art = page.locator('article').filter({ hasText: 'thanks' }).last()
    await art.hover()
    await art.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: 'Translate' }).click()
    await page.getByRole('dialog', { name: 'Translate' }).getByText('Bonjour le monde').waitFor()
    assert.equal(calls.length, 2, 'one request for one translation')
    await page.keyboard.press('Escape')
    assert.ok(await art.innerText().then((x) => x.includes('thanks')))
  })
})
