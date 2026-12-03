import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn, upload } from './lib.mjs'

const here = new URL('.', import.meta.url).pathname
const enc = encodeURIComponent
// A blurhash (4 x 3 components) from the reference implementation.
const HASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'

describe('videos, spoilers, blurred previews and saved messages', () => {
  let server, browser, data, page, secret
  let release
  const held = new Promise((r) => { release = r })
  const rooms = () => page.getByRole('navigation', { name: 'Rooms' })
  const box = () => page.getByRole('combobox', { name: 'Message' })
  const row = (text) => page.locator('article').filter({ hasText: text }).last()
  // A video or a picture shows no file name: find its row by its accessible name.
  const vrow = (name) => page.locator('article').filter({ has: page.getByRole('button', { name: `Play video: ${name}` }) }).last()
  const prow = (name) => page.locator('article').filter({ has: page.getByRole('img', { name }).or(page.getByRole('button', { name: `Open image: ${name}` })) }).last()
  async function openRoom(re) {
    await rooms().getByRole('button', { name: re }).first().click()
    await box().waitFor()
  }
  async function more(text, item) {
    for (let i = 0; i < 3; i++) {
      try {
        await row(text).scrollIntoViewIfNeeded()
        await row(text).hover()
        await row(text).getByRole('button', { name: 'More actions' }).click({ timeout: 5000 })
        await page.getByRole('menuitem', { name: item }).click({ timeout: 5000 })
        return
      } catch (e) { if (i === 2) throw e }
    }
  }

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    secret = (await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', {
      name: 'secret room', preset: 'private_chat',
      initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }],
    })).room_id
    const clip = await upload(data.bob, `${here}fixtures/clip.webm`, 'video/webm')
    const poster = await upload(data.bob, `${here}fixtures/clip-poster.png`, 'image/png')
    await send(data.bob, data.room, { msgtype: 'm.video', body: 'clip.webm', url: clip, info: { mimetype: 'video/webm', w: 160, h: 90, duration: 1000, size: 7619, thumbnail_url: poster, thumbnail_info: { w: 160, h: 90, mimetype: 'image/png' } } })
    // A picture whose thumbnail is slow to come: its blurred preview must fill its space meanwhile.
    const pic = await upload(data.bob, `${here}../public/icon-512.png`, 'image/png')
    await send(data.bob, data.room, { msgtype: 'm.image', body: 'blurry.png', url: pic, info: { mimetype: 'image/png', w: 512, h: 512, 'xyz.amorgan.blurhash': HASH } })
    // A spoiler as Element sends it, with a link inside, and one with a reason.
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'the ending: the butler did it', format: 'org.matrix.custom.html', formatted_body: 'the ending: <span data-mx-spoiler>the butler <a href="https://example.org/x">did it</a></span>' })
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'twist', format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler="season 2">she was the ghost</span>' })
    page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage()
    // Thumbnails of the blurry picture are held back until its test has looked at the preview.
    await page.route(`**/${pic.split('/').pop()}**`, async (route) => { await held; await route.continue() })
    await signIn(page, server.url, data.alice)
    await openRoom(/e2e room/)
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('a picture shows its blurred preview in its space until it arrives', async () => {
    await prow('blurry.png').scrollIntoViewIfNeeded()
    const ph = prow('blurry.png').locator('.ph')
    await ph.waitFor({ timeout: 15_000 })
    assert.match(await ph.evaluate((el) => getComputedStyle(el).backgroundImage), /^url\("data:image\/png/)
    release()
    await prow('blurry.png').locator('button.open img').waitFor({ timeout: 20_000 })
  })

  it('plays a video in the chat: poster first, the player after a press', async () => {
    await vrow('clip.webm').waitFor({ timeout: 15_000 })
    await vrow('clip.webm').scrollIntoViewIfNeeded()
    const v = vrow('clip.webm').locator('.vid')
    await v.locator('img').waitFor({ timeout: 15_000 })
    const b = await v.boundingBox()
    assert.equal(Math.round(b.width), 160, 'the video takes its own size')
    assert.equal(Math.round(b.height), 90)
    await vrow('clip.webm').getByRole('button', { name: 'Play video: clip.webm' }).click()
    const player = page.locator('.vid video').last()
    await player.waitFor({ timeout: 15_000 })
    await page.waitForFunction(() => { const el = document.querySelector('.vid video'); return el && el.readyState >= 2 && el.duration > 0.5 }, null, { timeout: 15_000 })
    assert.ok(await player.getAttribute('controls') !== null, 'it has the usual controls')
  })

  it('streams a video from an unencrypted room through the worker, even one too big to download first', async () => {
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15_000 })
    const clip = await upload(data.bob, `${here}fixtures/clip.webm`, 'video/webm')
    // Announced as 300 MB: before, that was a file card only.
    await send(data.bob, data.room, { msgtype: 'm.video', body: 'big.webm', url: clip, info: { mimetype: 'video/webm', w: 160, h: 90, size: 300 * 1024 * 1024 } })
    const ranges = []
    // The worker's own requests are seen on the browser context, not on the page.
    page.context().on('request', (r) => { if (r.url().includes('/media/download/') && r.url().includes(clip.split('/').pop())) ranges.push(r.headers().range ?? '') })
    await vrow('big.webm').waitFor({ timeout: 15_000 })
    // The row is found by its play button, which the player replaces: keep its id.
    const id = await vrow('big.webm').getAttribute('data-id')
    await vrow('big.webm').getByRole('button', { name: 'Play video: big.webm' }).click()
    const player = page.locator(`article[data-id="${id}"] video`)
    await player.waitFor({ timeout: 15_000 })
    assert.match(await player.getAttribute('src'), /^\/stream\/[0-9a-f-]{36}$/, 'played from the worker, not a downloaded blob')
    await page.waitForFunction((el) => el.readyState >= 2 && el.duration > 0.5, await player.elementHandle(), { timeout: 15_000 })
    // The worker asked the homeserver with the player's byte range, so a server that has ranges lets it seek.
    assert.ok(ranges.some((r) => /^bytes=\d+-/.test(r)), `a range was passed on (${ranges.join(', ')})`)
    // The worker fetches only media downloads, and only for streams the app opened.
    const refused = await page.evaluate(async () => {
      const id = crypto.randomUUID()
      const ch = new MessageChannel()
      const ok = new Promise((r) => { ch.port1.onmessage = (e) => r(e.data) })
      navigator.serviceWorker.controller.postMessage({ type: 'stream', id, url: 'http://localhost:8008/_matrix/client/v3/account/whoami', token: 'x', mimetype: 'video/webm' }, [ch.port2])
      return { answer: await ok, other: (await fetch(`/stream/${id}`)).status, unknown: (await fetch(`/stream/${crypto.randomUUID()}`)).status }
    })
    assert.deepEqual(refused, { answer: 'refused', other: 404, unknown: 404 })
  })

  it('a spoiler stays hidden, a press on it shows it instead of following its link, and it can be hidden again', async () => {
    const sp = row('the ending').locator('.spoiler')
    await sp.waitFor()
    assert.equal(await sp.getAttribute('aria-expanded'), 'false')
    assert.match(await sp.getAttribute('aria-label'), /Spoiler/)
    assert.equal(await sp.evaluate((el) => getComputedStyle(el).color), 'rgba(0, 0, 0, 0)', 'the text is not readable')
    const pages = page.context().pages().length
    await sp.locator('a').click({ force: true })
    assert.equal(page.context().pages().length, pages, 'the link was not opened')
    assert.equal(await sp.getAttribute('aria-expanded'), 'true')
    assert.equal(await sp.getAttribute('aria-label'), null)
    await sp.press('Enter')
    assert.equal(await sp.getAttribute('aria-expanded'), 'false')
    const why = row('she was the ghost').locator('.spoiler')
    assert.match(await why.getAttribute('aria-label'), /season 2/)
  })

  it('sends a spoiler with /spoiler, which other apps get without the text in the plain body', async () => {
    await box().fill('/spoiler Rosebud is the sled')
    await page.keyboard.press('Enter')
    const sp = page.locator('.spoiler').filter({ hasText: 'Rosebud is the sled' }).last()
    await sp.waitFor({ timeout: 15_000 })
    assert.equal(await sp.getAttribute('aria-expanded'), 'false')
    await page.locator('article').filter({ has: sp }).locator('.tick.st-sent, .tick.st-seen').waitFor({ timeout: 15_000 })
    const { chunk } = await api(data.bob.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=5`)
    const ev = chunk.find((e) => String(e.content?.formatted_body ?? '').includes('Rosebud'))
    assert.equal(ev.content.body, '[Spoiler]')
    assert.match(ev.content.formatted_body, /^<span data-mx-spoiler>/)
  })

  it('edits a spoiler as it was typed, and it stays a spoiler with its text out of the plain body', async () => {
    const r = page.locator('article').filter({ has: page.locator('.spoiler').filter({ hasText: 'Rosebud is the sled' }) }).last()
    await r.hover()
    await r.getByRole('button', { name: 'Edit' }).click()
    await page.getByText('Editing spoiler: it stays hidden until pressed').waitFor()
    assert.equal(await box().inputValue(), 'Rosebud is the sled')
    await box().fill('Rosebud is the **sled**, really')
    await page.keyboard.press('Enter')
    const sp = page.locator('.spoiler').filter({ hasText: 'Rosebud is the sled, really' }).last()
    await sp.waitFor({ timeout: 15_000 })
    assert.equal(await sp.getAttribute('aria-expanded'), 'false')
    assert.equal(await sp.locator('strong').textContent(), 'sled') // hidden: innerText is empty
    // The edit shows at once (its local echo): wait for it to reach the server.
    let edit
    for (let i = 0; i < 40 && !edit; i++) {
      const { chunk } = await api(data.bob.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=5`)
      edit = chunk.find((e) => e.content?.['m.relates_to']?.rel_type === 'm.replace')
      if (!edit) await page.waitForTimeout(250)
    }
    assert.equal(edit.content.body, '* [Spoiler]')
    assert.equal(edit.content['m.new_content'].body, '[Spoiler]')
    assert.match(edit.content['m.new_content'].formatted_body, /^<span data-mx-spoiler>Rosebud is the <strong>sled<\/strong>, really<\/span>$/)
  })

  it('saves a message, lists it on another device, opens it there, and removes it', async () => {
    await more('hello bob', 'Save message')
    await row('hello bob').locator('.saved').waitFor()
    // The same account on another device sees it in its list.
    const other = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage()
    await signIn(other, server.url, data.alice)
    await other.getByRole('button', { name: 'Saved messages' }).first().click()
    const dlg = other.getByRole('dialog', { name: 'Saved messages' })
    const item = dlg.getByRole('button', { name: /Go to the message from .*alice_\w+.* in e2e room/ })
    await item.waitFor({ timeout: 15_000 }).catch(async (e) => { console.log('DEBUG dialog:', await dlg.innerText().catch(() => 'none'), await dlg.getByRole('button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')))); throw e })
    assert.match(await item.innerText(), /hello bob/)
    await item.click()
    await dlg.waitFor({ state: 'detached' })
    await other.getByRole('heading', { name: 'e2e room' }).waitFor()
    await other.locator('article.flash, article').filter({ hasText: 'hello bob' }).first().waitFor()
    // Removed on the first device, it disappears from the other.
    await more('hello bob', 'Remove from saved messages')
    await row('hello bob').locator('.saved').waitFor({ state: 'detached' })
    await other.getByRole('button', { name: 'Saved messages' }).first().click()
    await other.getByText(/Nothing saved yet/).waitFor({ timeout: 15_000 })
    await other.context().close()
  })

  it('in an encrypted room, a sent video plays, and a saved message is listed without its text in the account data', async () => {
    await openRoom(/secret room/)
    await page.locator('input[type=file]').setInputFiles({ name: 'clip.webm', mimeType: 'video/webm', buffer: readFileSync(`${here}fixtures/clip.webm`) })
    await page.getByRole('button', { name: /^Send/ }).last().click()
    const v = vrow('clip.webm').locator('.vid')
    await v.locator('img').waitFor({ timeout: 20_000 }) // the poster frame, decrypted here
    let sent
    for (let i = 0; i < 50 && !sent; i++) {
      sent = (await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(secret)}/messages?dir=b&limit=5`)).chunk.find((e) => e.type === 'm.room.encrypted')
      if (!sent) await page.waitForTimeout(200)
    }
    assert.ok(sent, 'the video went out encrypted')
    await vrow('clip.webm').getByRole('button', { name: 'Play video: clip.webm' }).click()
    await page.waitForFunction(() => { const el = [...document.querySelectorAll('.vid video')].pop(); return el && el.readyState >= 2 }, null, { timeout: 15_000 })

    await box().fill('a secret worth keeping')
    await page.keyboard.press('Enter')
    await row('a secret worth keeping').locator('.tick.st-sent, .tick.st-seen').waitFor({ timeout: 15_000 })
    await more('a secret worth keeping', 'Save message')
    // A message right after another from me has no name line: the mark still shows.
    await row('a secret worth keeping').locator('.saved').waitFor()
    const stored = await api(data.alice.token, 'GET', `/_matrix/client/v3/user/${enc(data.alice.id)}/account_data/ovh.hbenali.tessera.saved`)
    assert.equal(stored.items.length, 1)
    assert.doesNotMatch(JSON.stringify(stored), /secret worth keeping/, 'no text is kept with the list')
    await page.getByRole('button', { name: 'Saved messages' }).first().click()
    await page.getByRole('dialog', { name: 'Saved messages' }).getByText('a secret worth keeping').waitFor({ timeout: 15_000 })
    await page.keyboard.press('Escape')
  })
})