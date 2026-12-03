import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn, upload } from './lib.mjs'

const here = new URL('.', import.meta.url).pathname

describe('shared media', () => {
  let server, browser, data, page
  const rooms = () => page.getByRole('navigation', { name: 'Rooms' })
  const panel = () => page.getByRole('complementary', { name: 'Shared media' })

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    const a = await upload(data.bob, `${here}../public/icon-192.png`, 'image/png')
    const b = await upload(data.bob, `${here}../public/screenshots/narrow.png`, 'image/png')
    await send(data.bob, data.room, { msgtype: 'm.image', body: 'second.png', url: a, info: { mimetype: 'image/png', w: 192, h: 192 } })
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'docs are at https://example.com/docs, thanks' })
    await send(data.bob, data.room, { msgtype: 'm.image', body: 'third.png', url: b, info: { mimetype: 'image/png', w: 540, h: 720 } })
    await send(data.bob, data.room, { msgtype: 'm.file', body: 'report.pdf', url: a, info: { mimetype: 'application/pdf', size: 1234 } })
    // More pictures than one page of ten, with a long stretch of text between them and the oldest one.
    for (let i = 0; i < 12; i++) await send(data.bob, data.room, { msgtype: 'm.image', body: `extra${i}.png`, url: a, info: { mimetype: 'image/png', w: 192, h: 192 } })
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, data.alice)
    await rooms().getByRole('button', { name: /e2e room/ }).first().click()
    await page.locator('article').filter({ hasText: 'report.pdf' }).last().waitFor()
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  // Regression: a picture in the chat started as a 240x160 grey box, collapsed to nothing while the thumbnail decoded and
  // then grew to its real size, and did it again every time its row was drawn anew, so the messages around it jumped.
  it('draws a picture in the chat at its final size from the first frame, also when its row is drawn again', async () => {
    const sample = () => page.evaluate(() => {
      const seen = (window.__photoHeights = {})
      const tick = () => {
        for (const a of document.querySelectorAll('.rows article[data-id]')) {
          const p = a.querySelector('button.open, .ph')
          if (!p) continue
          const h = Math.round(p.getBoundingClientRect().height)
          ;(seen[a.dataset.id] ??= new Set()).add(h)
        }
        window.__photoRaf = requestAnimationFrame(tick)
      }
      tick()
    })
    const read = () => page.evaluate(() => { cancelAnimationFrame(window.__photoRaf); return Object.fromEntries(Object.entries(window.__photoHeights).map(([k, v]) => [k, [...v]])) })
    const settle = async () => { await page.locator('article').filter({ hasText: 'report.pdf' }).last().waitFor(); await page.waitForTimeout(1500) }
    // A fresh page: nothing is cached, so this covers the very first load.
    await page.reload()
    await sample()
    await rooms().getByRole('button', { name: /e2e room/ }).first().click()
    await settle()
    let h = await read()
    assert.ok(Object.keys(h).length >= 3, 'the test needs pictures on the screen')
    for (const [id, v] of Object.entries(h)) assert.equal(v.length, 1, `picture ${id} changed height while loading: ${v.join(' -> ')}`)
    // To another room and back: every row is drawn anew, with the thumbnails already fetched.
    await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'quiet room', preset: 'private_chat' })
    await rooms().getByRole('button', { name: /quiet room/ }).first().click()
    await page.getByRole('heading', { name: 'quiet room' }).waitFor()
    await page.waitForFunction(() => !document.querySelector('.rows article button.open, .rows article .ph'))
    await sample()
    await rooms().getByRole('button', { name: /e2e room/ }).first().click()
    await settle()
    h = await read()
    for (const [id, v] of Object.entries(h)) assert.equal(v.length, 1, `picture ${id} flickered when drawn again: ${v.join(' -> ')}`)
  })

  it('lists the pictures of the room, newest first, grouped by month', async () => {
    await page.getByRole('button', { name: 'Shared media' }).click()
    await panel().waitFor()
    await panel().getByRole('button', { name: /^Open image/ }).first().waitFor()
    // Ten at a time, and the next ten come by themselves as the end of the list is reached: there is no button for it.
    assert.equal(await panel().getByRole('button', { name: /Load earlier/ }).count(), 0)
    await page.waitForFunction(() => document.querySelectorAll('aside[aria-label="Shared media"] .tile').length === 15, null, { timeout: 20_000 })
    assert.equal(await panel().locator('h3').count(), 1)
  })

  it('opens a picture in the viewer with a strip of all pictures to jump between', async () => {
    await panel().getByRole('button', { name: /^Open image/ }).first().click()
    const viewer = page.getByRole('dialog', { name: 'Image viewer' })
    await viewer.waitFor()
    const strip = viewer.getByRole('group', { name: 'All photos in this room' })
    assert.equal(await strip.getByRole('button').count(), 15)
    assert.match(await viewer.locator('.who span').innerText(), /15 of 15/)
    await strip.getByRole('button').first().click()
    assert.match(await viewer.locator('.who span').innerText(), /1 of 15/)
    assert.equal(await strip.locator('[aria-current=true]').count(), 1)
    await page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'detached' })
  })

  // The viewer never opens on an empty black stage (it starts from the thumbnail the chat already drew), and a picture
  // opened before is sharp at once without being fetched again.
  it('opens a picture with the chat\'s thumbnail at once while the full one loads, and instantly the next time', async () => {
    const viewer = page.getByRole('dialog', { name: 'Image viewer' })
    const downloads = '**/media/download/**'
    await page.reload()
    await rooms().getByRole('button', { name: /e2e room/ }).first().click()
    const pic = page.locator('.rows').getByRole('button', { name: /^Open image: third\.png/ })
    await pic.waitFor({ timeout: 15_000 })
    await page.route(downloads, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue() })
    try {
      await pic.click()
      await viewer.waitFor()
      // Something is on the stage from the start: the blurred thumbnail, with the loading note.
      assert.equal(await viewer.locator('.stage img.soft').count(), 1, 'the thumbnail shows while the picture loads')
      await viewer.getByRole('status').filter({ hasText: 'Loading…' }).waitFor({ timeout: 500 })
      await viewer.locator('.stage img:not(.soft)').waitFor({ timeout: 20_000 })
      assert.equal(await viewer.getByRole('status').filter({ hasText: 'Loading…' }).count(), 0)
      await page.keyboard.press('Escape')
      await viewer.waitFor({ state: 'detached' })
      // Opened again: the picture is already here, so it is sharp in the first frame and nothing is fetched.
      let fetched = 0
      page.on('request', (r) => { if (r.url().includes('/media/download/')) fetched++ })
      await pic.click()
      await viewer.waitFor()
      assert.equal(await viewer.locator('.stage img:not(.soft)').count(), 1, 'the full picture shows at once')
      assert.equal(await viewer.getByRole('status').filter({ hasText: 'Loading…' }).count(), 0)
      assert.equal(fetched, 0, 'the picture is not downloaded again')
    } finally {
      await page.unroute(downloads)
      if (await viewer.count()) { await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' }) }
    }
    await page.getByRole('button', { name: 'Shared media' }).click()
    await panel().waitFor()
  })

  it('lists files and links, and shows a message in the chat', async () => {
    await panel().getByRole('button', { name: /^Files/ }).click()
    await panel().getByText('report.pdf').waitFor()
    await panel().getByRole('button', { name: /^Links/ }).click()
    const link = panel().getByRole('link', { name: /example\.com/ })
    await link.waitFor()
    assert.equal(await link.getAttribute('href'), 'https://example.com/docs')
    assert.match(await link.getAttribute('rel'), /noopener/)
    await panel().getByRole('button', { name: /Show in chat/ }).first().click()
  })

  it('pages back to find older media in a long room', async () => {
    await panel().getByRole('button', { name: /^Photos/ }).click()
    // The seeded image is among the newest messages; the panel reads history only to look further back.
    await panel().getByText('That is everything in this room.').waitFor({ timeout: 20_000 })
  })

  it('closes when another room is opened, instead of following to it', async () => {
    await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'other room', preset: 'private_chat' })
    await rooms().getByRole('button', { name: /other room/ }).first().click()
    await page.getByRole('heading', { name: 'other room' }).waitFor()
    await panel().waitFor({ state: 'detached' })
    // ...and opening it from the room menu of another room still works.
    await rooms().getByRole('button', { name: 'Options for e2e room' }).click()
    await page.getByRole('menuitem', { name: 'Shared media' }).click()
    await panel().waitFor()
    await page.getByRole('heading', { name: 'e2e room' }).waitFor()
  })

  it('on a tablet the room list steps aside for the panel, so the chat is not squeezed', async () => {
    await page.setViewportSize({ width: 800, height: 900 })
    await rooms().getByRole('button', { name: /e2e room/ }).first().click().catch(() => {})
    if (!(await panel().count())) await page.getByRole('button', { name: 'Shared media' }).click()
    await panel().waitFor()
    assert.equal(await page.locator('aside.sidebar').isVisible(), false)
    const main = await page.locator('main.main').boundingBox()
    assert.ok(main.width >= 400, `the chat is ${main.width}px wide`)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.locator('aside.sidebar').waitFor()
  })

  it('closes with its button', async () => {
    await panel().getByRole('button', { name: 'Close' }).click()
    await panel().waitFor({ state: 'detached' })
  })
})
