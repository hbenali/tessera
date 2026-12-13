// Stickers: packs from my account data and the room, sent as m.sticker; GIF search stays off until switched on.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, signIn, upload } from './lib.mjs'

describe('stickers and GIFs', () => {
  let server, browser, data, page, mxc
  const composer = () => page.getByRole('combobox', { name: 'Message' })
  const events = (type) => api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${encodeURIComponent(data.room)}/messages?dir=b&limit=20&filter=${encodeURIComponent(JSON.stringify({ types: [type] }))}`).then((r) => r.chunk)
  const icon = new URL('../public/icon-192.png', import.meta.url).pathname
  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    mxc = await upload(data.bob, icon, 'image/png')
    // a pack in the room (state) and one in my account data
    await api(data.alice.token, 'PUT', `/_matrix/client/v3/rooms/${encodeURIComponent(data.room)}/state/im.ponies.room_emotes/team`, { pack: { display_name: 'Team pack' }, images: { thumbs: { url: mxc, body: 'Thumbs up', info: { w: 192, h: 192, mimetype: 'image/png' } }, hidden: { url: mxc, usage: ['emoticon'] } } })
    await api(data.alice.token, 'PUT', `/_matrix/client/v3/user/${encodeURIComponent(data.alice.id)}/account_data/im.ponies.user_emotes`, { pack: { display_name: 'My stickers' }, images: { mine: { url: mxc, body: 'Mine', info: { w: 192, h: 192, mimetype: 'image/png' } } } })
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, data.alice)
    await page.getByRole('button', { name: /e2e room/ }).first().click()
    await composer().waitFor()
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('lists my pack and the room pack, leaving out images meant only for emoji', async () => {
    await page.getByRole('button', { name: 'Stickers and GIFs' }).click()
    const dlg = page.getByRole('dialog', { name: 'Stickers and GIFs' })
    await dlg.getByText('Team pack').waitFor()
    await dlg.getByText('My stickers').waitFor()
    assert.equal(await dlg.getByRole('button', { name: 'Thumbs up' }).count(), 1)
    assert.equal(await dlg.getByRole('button', { name: 'hidden' }).count(), 0)
  })

  it('sends a sticker as an m.sticker event', async () => {
    const dlg = page.getByRole('dialog', { name: 'Stickers and GIFs' })
    await dlg.getByRole('button', { name: 'Thumbs up' }).click()
    let sent
    for (let i = 0; i < 20 && !sent; i++) { sent = (await events('m.sticker'))[0]; if (!sent) await new Promise((r) => setTimeout(r, 500)) }
    assert.ok(sent, 'a sticker event reached the room')
    assert.equal(sent.sender, data.alice.id)
    assert.equal(sent.content.url, mxc)
    assert.equal(sent.content.body, 'Thumbs up')
    assert.equal(sent.content.info.w, 192)
  })

  it('searches the stickers', async () => {
    await page.getByRole('button', { name: 'Stickers and GIFs' }).click()
    const dlg = page.getByRole('dialog', { name: 'Stickers and GIFs' })
    await dlg.getByRole('searchbox', { name: 'Search stickers' }).fill('mine')
    await dlg.getByRole('button', { name: 'Mine', exact: true }).waitFor()
    assert.equal(await dlg.getByRole('button', { name: 'Thumbs up' }).count(), 0)
  })

  it('adds a sticker of my own to my pack', async () => {
    const dlg = page.getByRole('dialog', { name: 'Stickers and GIFs' })
    await dlg.getByRole('searchbox', { name: 'Search stickers' }).fill('')
    await dlg.locator('input[type=file]').setInputFiles(icon)
    await dlg.getByRole('button', { name: 'icon-192', exact: true }).waitFor({ timeout: 15_000 })
    const pack = await api(data.alice.token, 'GET', `/_matrix/client/v3/user/${encodeURIComponent(data.alice.id)}/account_data/im.ponies.user_emotes`)
    assert.ok(pack.images['icon-192'].url.startsWith('mxc://'))
    assert.equal(pack.images.mine.url, mxc, 'what was there is kept')
  })

  it('keeps GIF search off, and contacts nobody, until it is switched on', async () => {
    const asked = []
    page.on('request', (r) => { if (/giphy\.com/.test(r.url())) asked.push(r.url()) })
    const dlg = page.getByRole('dialog', { name: 'Stickers and GIFs' })
    await dlg.getByRole('tab', { name: 'GIFs' }).click()
    await dlg.getByText(/GIF search is off/).waitFor()
    await new Promise((r) => setTimeout(r, 800))
    assert.deepEqual(asked, [])
  })

  it('searches GIFs once switched on, and sends the chosen one from my own homeserver', async () => {
    // Giphy is stood in for: the search answer and the picture are served by the test, nothing leaves the machine.
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
    const queries = []
    await page.route('https://api.giphy.com/**', (route) => {
      queries.push(new URL(route.request().url()))
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ data: [{ id: 'abc123', title: 'wave', images: { fixed_height: { url: 'https://media1.giphy.com/media/abc/200.gif', width: '1', height: '1' }, fixed_height_small: { url: 'https://media1.giphy.com/media/abc/100.gif' } } }] }) })
    })
    await page.route('https://media1.giphy.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/gif', headers: { 'access-control-allow-origin': '*' }, body: gif }))
    await page.keyboard.press('Escape')
    await page.evaluate(() => localStorage.setItem('tessera.gif', JSON.stringify({ on: true, key: 'TESTKEY12345' })))
    await page.reload()
    await page.getByRole('button', { name: /e2e room/ }).first().click()
    await composer().waitFor()
    await page.getByRole('button', { name: 'Stickers and GIFs' }).click()
    const dlg = page.getByRole('dialog', { name: 'Stickers and GIFs' })
    await dlg.getByRole('tab', { name: 'GIFs' }).click()
    await dlg.getByRole('button', { name: 'wave' }).waitFor()
    assert.equal(queries[0].searchParams.get('api_key'), 'TESTKEY12345')
    await dlg.getByRole('button', { name: 'wave' }).click()
    let sent
    for (let i = 0; i < 30 && !sent; i++) { sent = (await events('m.room.message')).find((e) => e.content.msgtype === 'm.image' && /wave/.test(e.content.body)); if (!sent) await new Promise((r) => setTimeout(r, 500)) }
    assert.ok(sent, 'the GIF arrived as an image message')
    assert.equal(sent.content.info.mimetype, 'image/gif')
    assert.ok(sent.content.url.startsWith('mxc://'), 'hosted by the homeserver, not linked from Giphy')
  })
})
