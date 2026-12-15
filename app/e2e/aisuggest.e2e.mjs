import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, signIn } from './lib.mjs'

// Reply suggestions: off until switched on; then, for a new message from someone else, three chips above the message box.
// Picking one fills the box and sends nothing.
describe('reply suggestions', () => {
  let server, browser, data, page, model, calls = []
  const enc = encodeURIComponent
  const composer = () => page.getByRole('combobox', { name: 'Message' })
  const bobSays = (body) => api(data.bob.token, 'PUT', `/_matrix/client/v3/rooms/${enc(data.room)}/send/m.room.message/t${Math.random().toString(36).slice(2)}`, { msgtype: 'm.text', body })
  const newestAlice = async () => (await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=10`)).chunk.find((e) => e.type === 'm.room.message' && e.sender === data.alice.userId)?.content.body
  const open = async () => {
    await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /e2e room/ }).first().click()
    await page.locator('article').filter({ hasText: 'thanks' }).last().waitFor()
  }

  before(async () => {
    model = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', '*')
      if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return }
      let b = ''
      req.on('data', (c) => (b += c))
      req.on('end', () => { calls.push(JSON.parse(b)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: '["Sounds good, see you at noon!", "Sorry, I cannot make it.", "Where shall we meet?"]' } }] })) })
    })
    await new Promise((r) => model.listen(0, '127.0.0.1', r))
    server = await app()
    browser = await launch()
    data = await seed()
    const port = model.address().port
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await ctx.addInitScript((p) => localStorage.setItem('tessera.ai', JSON.stringify({ url: `http://127.0.0.1:${p}/v1`, key: '', model: 'm' })), port)
    page = await ctx.newPage()
    await signIn(page, server.url, data.alice)
    await open()
  })
  after(async () => { await browser?.close(); server?.stop(); model?.close() })

  it('is off by default: a new message sends nothing to the model', async () => {
    await bobSays('Lunch at noon?')
    await page.locator('article').filter({ hasText: 'Lunch at noon?' }).waitFor()
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(calls.length, 0)
    assert.equal(await page.getByRole('group', { name: 'Suggested replies' }).count(), 0)
  })

  it('offers three replies once switched on; the pencil only fills the box to edit', async () => {
    await page.evaluate(() => localStorage.setItem('tessera.ai.suggest', JSON.stringify({ on: true, enc: false })))
    await page.reload()
    await open()
    await bobSays('Are you coming to the party?')
    const group = page.getByRole('group', { name: 'Suggested replies' })
    await group.getByRole('button', { name: 'Where shall we meet?', exact: true }).waitFor()
    assert.equal(await group.locator('.idea').count(), 3)
    assert.equal(calls.length, 1)
    const asked = calls[0].messages.at(-1).content
    assert.match(asked, /Are you coming to the party\?/)
    assert.match(asked, /^<<<TEXT\n/)
    const before = await newestAlice()
    await group.locator('.idea').filter({ hasText: 'Sorry, I cannot make it.' }).getByRole('button', { name: 'Edit before sending' }).click()
    assert.equal(await composer().inputValue(), 'Sorry, I cannot make it.')
    assert.equal(await group.count(), 0, 'the chips go once one is taken')
    await new Promise((r) => setTimeout(r, 700))
    assert.equal(await newestAlice(), before, 'nothing was posted')
    await composer().fill('')
  })

  it('clicking a reply sends it straight away, as plain text', async () => {
    await bobSays('Shall we meet at the station?')
    const group = page.getByRole('group', { name: 'Suggested replies' })
    await group.getByRole('button', { name: 'Where shall we meet?', exact: true }).waitFor()
    await group.getByRole('button', { name: 'Where shall we meet?', exact: true }).click()
    await page.locator('article').filter({ hasText: 'Where shall we meet?' }).waitFor()
    for (let i = 0; i < 40 && (await newestAlice()) !== 'Where shall we meet?'; i++) await new Promise((r) => setTimeout(r, 150))
    assert.equal(await newestAlice(), 'Where shall we meet?')
    assert.equal(await group.count(), 0, 'the chips go once one is sent')
  })

  it('does not suggest for my own message', async () => {
    const n = calls.length
    await composer().fill('on my way')
    await composer().press('Enter')
    await page.locator('article').filter({ hasText: 'on my way' }).waitFor()
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(calls.length, n)
    assert.equal(await page.getByRole('group', { name: 'Suggested replies' }).count(), 0)
  })

  it('an encrypted room is left alone until the second switch is on', async () => {
    const { room_id: room } = await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'secret room', invite: [data.bob.id], preset: 'private_chat', initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }] })
    await api(data.bob.token, 'POST', `/_matrix/client/v3/join/${enc(room)}`, {})
    const say = (body) => api(data.bob.token, 'PUT', `/_matrix/client/v3/rooms/${enc(room)}/send/m.room.message/e${Math.random().toString(36).slice(2)}`, { msgtype: 'm.text', body })
    const go = async () => { await page.reload(); await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /secret room/ }).first().click() }
    await say('Fancy a call tonight?')
    const n = calls.length
    await go()
    await page.locator('article').filter({ hasText: 'Fancy a call tonight?' }).waitFor()
    await new Promise((r) => setTimeout(r, 1800))
    assert.equal(calls.length, n, 'nothing leaves an encrypted room with the second switch off')
    assert.equal(await page.getByRole('group', { name: 'Suggested replies' }).count(), 0)
    await page.evaluate(() => localStorage.setItem('tessera.ai.suggest', JSON.stringify({ on: true, enc: true })))
    await go()
    await page.getByRole('group', { name: 'Suggested replies' }).getByRole('button', { name: 'Where shall we meet?' }).waitFor()
    assert.equal(calls.length, n + 1)
  })
})
