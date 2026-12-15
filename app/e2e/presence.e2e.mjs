import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn, upload } from './lib.mjs'

const here = new URL('.', import.meta.url).pathname

describe('presence, delivery and typing', () => {
  let server, browser, data, a, b

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    // Alice has a profile picture so the signed-in user's avatar has something to load.
    const mxc = await upload(data.alice, `${here}../public/icon-512.png`, 'image/png')
    await api(data.alice.token, 'PUT', `/_matrix/client/v3/profile/${data.alice.id}/avatar_url`, { avatar_url: mxc })
    a = await open(data.alice)
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  async function open(user) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const page = await ctx.newPage()
    await signIn(page, server.url, user)
    await page.getByRole('button', { name: /e2e room/ }).first().click()
    await page.getByRole('combobox', { name: 'Message' }).waitFor()
    return { ctx, page }
  }

  it('loads the signed-in user avatar and name in the sidebar', async () => {
    await a.page.waitForFunction(() => !!document.querySelector('footer .me img'), null, { timeout: 15_000 })
    const w = await a.page.evaluate(() => document.querySelector('footer .me img').naturalWidth)
    assert.ok(w > 0)
  })

  it('marks my newest message as seen once the other person reads it', async () => {
    const mine = a.page.locator('article', { hasText: `thanks ${data.bob.id}` }).or(a.page.locator('article', { hasText: 'thanks' }).last())
    const tick = mine.last().locator('.tick')
    await tick.waitFor({ timeout: 10_000 })
    assert.match(await tick.getAttribute('title'), /Sent|Seen/)
    b = await open(data.bob) // opening the room sends bob's read receipt
    await a.page.waitForFunction(() => document.querySelector('article:last-of-type .tick')?.title?.startsWith('Seen'), null, { timeout: 20_000 })
    assert.ok(await a.page.locator('.seen').count())
  })

  // Regression: hovering my newest message replayed the pop-in of its tick and of the seen-by avatars every time (the
  // row's content-visibility changes on hover, which restarts CSS animations).
  it('does not animate the tick or the seen-by avatars again when I hover the message', async () => {
    const row = a.page.locator('article').filter({ has: a.page.locator('.seen') }).last()
    await row.scrollIntoViewIfNeeded()
    await a.page.mouse.move(5, 5)
    await a.page.waitForTimeout(600) // let any first appearance finish
    const running = () => row.evaluate((el) => el.getAnimations({ subtree: true }).filter((x) => x.playState === 'running').map((x) => `${x.animationName ?? 'transition'} on ${x.effect?.target?.className?.baseVal ?? x.effect?.target?.className}`))
    for (let i = 0; i < 3; i++) {
      await row.hover()
      await a.page.waitForTimeout(30)
      assert.deepEqual((await running()).filter((s) => !/transition/.test(s)), [], 'hovering the message started an animation')
      await a.page.mouse.move(5, 5)
      await a.page.waitForTimeout(30)
      assert.deepEqual((await running()).filter((s) => !/transition/.test(s)), [], 'leaving the message started an animation')
    }
  })

  it('does not move the chat when I hover the newest message or its seen line, in a small window too', async () => {
    // Bob's window would read each new message at once and move his seen line while it is measured: he looks elsewhere.
    await b.page.evaluate(() => { location.hash = '' })
    await b.page.getByRole('combobox', { name: 'Message' }).waitFor({ state: 'detached' }).catch(() => {})
    try { for (const size of [{ width: 422, height: 900 }, { width: 1280, height: 720 }]) {
      await a.page.setViewportSize(size)
      const box = a.page.getByRole('combobox', { name: 'Message' })
      await box.fill(`a question ${size.width}?`)
      await a.page.keyboard.press('Enter')
      await box.fill('...')
      await a.page.keyboard.press('Enter')
      const last = a.page.locator('article').last()
      await last.locator('.tick.st-sent, .tick.st-seen').waitFor({ timeout: 15_000 })
      const where = () => a.page.evaluate(() => {
        const s = document.querySelector('.scroll')
        return { top: Math.round(s.scrollTop), height: s.scrollHeight, row: Math.round([...document.querySelectorAll('article')].at(-1).getBoundingClientRect().top) }
      })
      // A one-line message with no seen line yet: the shortest row there is, so the toolbar hangs furthest below it.
      await a.page.mouse.move(5, 5)
      await a.page.waitForTimeout(300)
      const bare = await where()
      const t0 = await last.locator('.text').boundingBox()
      await a.page.mouse.move(t0.x + 5, t0.y + t0.height / 2, { steps: 3 })
      await a.page.waitForTimeout(150)
      assert.deepEqual(await where(), bare, `hovering a one-line newest message in a ${size.width}px window moved the chat`)
      const id = await last.getAttribute('data-id')
      await api(data.bob.token, 'POST', `/_matrix/client/v3/rooms/${encodeURIComponent(data.room)}/receipt/m.read/${encodeURIComponent(id)}`, {})
      await last.locator('.seen').waitFor({ timeout: 15_000 })
      await a.page.mouse.move(5, 5)
      await a.page.waitForTimeout(500)
      const still = await where()
      const text = await last.locator('.text').boundingBox()
      const seen = await last.locator('.seen').boundingBox()
      // The text, the empty space left of the seen line, then a toolbar button (whose label shows below or above it).
      const spots = [[text.x + 5, text.y + text.height / 2], [seen.x + 10, seen.y + seen.height / 2]]
      for (const [x, y] of spots) {
        await a.page.mouse.move(x, y, { steps: 3 })
        await a.page.waitForTimeout(150)
        assert.deepEqual(await where(), still, `hovering at ${Math.round(x)},${Math.round(y)} in a ${size.width}px window moved the chat`)
      }
      // Wide windows: a toolbar button's label (shown on hover) must not move the chat. A narrow window has no hover toolbar
      // (it opens on a click, in its own row) and no hover labels, so there is nothing to hover there.
      if (size.width > 720) {
        await last.getByRole('button', { name: 'Reply', exact: true }).hover()
        await a.page.waitForTimeout(700) // the button's label shows after a short delay
        assert.deepEqual(await where(), still, `a toolbar label moved the chat in a ${size.width}px window`)
      } else {
        assert.equal(await last.locator('.tools').isVisible(), false, `hovering showed the toolbar in a ${size.width}px window: it would move the chat`)
      }
      await a.page.mouse.move(5, 5)
    } } finally {
      await a.page.setViewportSize({ width: 1280, height: 720 })
      await b.page.getByRole('button', { name: /e2e room/ }).first().click()
      await b.page.getByRole('combobox', { name: 'Message' }).waitFor()
    }
  })

  it('in a narrow window a tap does not open the message toolbar: a long press does, and a scroll does not', async () => {
    await a.page.setViewportSize({ width: 390, height: 800 })
    try {
      const last = a.page.locator('article').last()
      await last.scrollIntoViewIfNeeded()
      const text = last.locator('.text').first()
      const box = await text.boundingBox()
      const touch = (type, dx = 0, dy = 0) => text.evaluate((el, [type, x, y]) => {
        const r = el.getBoundingClientRect()
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', clientX: r.x + 6 + x, clientY: r.y + 6 + y }))
      }, [type, dx, dy])
      // A plain tap (touch down and up, then the click) leaves the bar closed.
      await touch('pointerdown'); await a.page.waitForTimeout(80); await touch('pointerup'); await text.click({ position: { x: 4, y: 4 } })
      await a.page.waitForTimeout(600)
      assert.equal(await last.locator('.tools').isVisible(), false, 'a tap opened the toolbar')
      // A press that turns into a scroll does not open it either.
      await touch('pointerdown'); await a.page.waitForTimeout(100); await touch('pointermove', 0, 40); await a.page.waitForTimeout(600); await touch('pointerup')
      assert.equal(await last.locator('.tools').isVisible(), false, 'a scroll opened the toolbar')
      // A long press opens it, and the click that follows does not close it again.
      await touch('pointerdown'); await a.page.waitForTimeout(700); await touch('pointerup')
      await last.locator('.tools').waitFor({ state: 'visible', timeout: 3000 })
      await text.dispatchEvent('click') // a touch sends the click after the release without a new pointerdown
      assert.equal(await last.locator('.tools').isVisible(), true, 'the click after the long press closed the toolbar')
      // A tap on the message closes it again.
      await text.click({ position: { x: 4, y: 4 } })
      assert.equal(await last.locator('.tools').isVisible(), false, 'a tap did not close the toolbar')
      assert.ok(box)
    } finally {
      await a.page.setViewportSize({ width: 1280, height: 720 })
    }
  })

  it('in a narrow window with aligned messages, the toolbar leaves the seen line free and the list of readers stays on screen', async () => {
    await a.page.evaluate(() => localStorage.setItem('tessera.layout', 'aligned'))
    await a.page.setViewportSize({ width: 422, height: 900 })
    await a.page.reload()
    try {
      await a.page.getByRole('combobox', { name: 'Message' }).waitFor({ timeout: 30_000 })
      // Someone else's message, read by them and by me: its seen line sits under a bubble on the left.
      await send(data.bob, data.room, { msgtype: 'm.text', body: 'short one' })
      const last = a.page.locator('article').filter({ hasText: 'short one' }).last()
      await last.locator('.seen .sa').first().waitFor({ timeout: 20_000 })
      await a.page.waitForTimeout(400)
      const btn = last.locator('.seen-btn')
      const sb = await btn.boundingBox()
      // Hovering the message shows the toolbar; the seen avatars must stay uncovered and clickable.
      await last.locator('.text').hover()
      const hit = await a.page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.seen-btn'), [sb.x + sb.width / 2, sb.y + sb.height / 2])
      assert.ok(hit, 'the toolbar covers the seen avatars')
      await btn.click()
      const list = last.locator('.seen-list')
      await list.waitFor()
      const lb = await list.boundingBox()
      assert.ok(lb.x >= 0 && lb.x + lb.width <= 422, `the list of readers goes off screen (${Math.round(lb.x)} to ${Math.round(lb.x + lb.width)})`)
      await a.page.keyboard.press('Escape')
    } finally {
      await a.page.evaluate(() => localStorage.removeItem('tessera.layout'))
      await a.page.setViewportSize({ width: 1280, height: 720 })
      await a.page.reload()
      await a.page.getByRole('combobox', { name: 'Message' }).waitFor({ timeout: 30_000 })
    }
  })

  it('shows my own picture where I have read up to, and the setting turns it off', async () => {
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'please read this one' })
    const row = a.page.locator('article').filter({ hasText: 'please read this one' }).last()
    await row.waitFor({ timeout: 15_000 })
    const mine = row.locator('.seen .sa.me')
    await mine.waitFor({ timeout: 20_000 }) // the room is open, so the new message is read at once
    // ...and the sender sees it as seen without my opening the room again.
    await b.page.locator('article').filter({ hasText: 'please read this one' }).last().locator('.tick.st-seen').waitFor({ timeout: 15_000 })
    assert.match(await row.locator('.seen').getAttribute('title'), /Read up to here by you/)
    // It is not taken for someone else having seen my message: the line by the message box ignores it.
    assert.doesNotMatch(await a.page.locator('main').innerText(), new RegExp(`Seen by ${data.alice.name}`))
    const toggle = async () => {
      await a.page.getByRole('button', { name: 'Settings', exact: true }).click()
      const d = a.page.getByRole('dialog', { name: 'Settings' })
      await d.getByRole('tab', { name: 'Appearance' }).click()
      await d.getByRole('checkbox', { name: 'Show where I have read up to, with my own picture' }).click()
      await d.getByRole('button', { name: 'Close', exact: true }).first().click()
    }
    await toggle()
    await mine.waitFor({ state: 'detached', timeout: 5000 })
    assert.equal(await a.page.evaluate(() => localStorage.getItem('tessera.showMySeen')), '0')
    await toggle()
    await mine.waitFor({ timeout: 5000 })
    // Sending a message says I read up to it: my picture leaves the earlier message and is not drawn on my own.
    await a.page.getByRole('combobox', { name: 'Message' }).fill('read and answered')
    await a.page.keyboard.press('Enter')
    await a.page.locator('article').filter({ hasText: 'read and answered' }).locator('.tick.st-sent, .tick.st-seen').waitFor({ timeout: 15_000 })
    await a.page.locator('.seen .sa.me').first().waitFor({ state: 'detached', timeout: 5000 })
  })

  it('shows who is online, and updates when they go away or invisible', async () => {
    const dot = () => a.page.locator('article:not(.cont) .dot').first()
    await a.page.waitForFunction(() => document.querySelector('article .dot.online'), null, { timeout: 30_000 })
    assert.equal(await dot().getAttribute('title'), 'Online')
    await b.page.locator('footer .me').click()
    await b.page.getByRole('menuitemradio', { name: 'Away' }).click()
    await a.page.waitForFunction(() => document.querySelector('article .dot.unavailable'), null, { timeout: 30_000 })
    await b.page.locator('footer .me').click()
    await b.page.getByRole('menuitemradio', { name: 'Invisible' }).click()
    await a.page.waitForFunction(() => !document.querySelector('article .dot.online') && !document.querySelector('article .dot.unavailable'), null, { timeout: 30_000 })
    await b.page.locator('footer .me').click()
    await b.page.getByRole('menuitemradio', { name: 'Online' }).click()
    await a.page.waitForFunction(() => document.querySelector('article .dot.online'), null, { timeout: 30_000 })
  })

  it('changes my own status, tells the server and remembers it after a reload', async () => {
    await a.page.locator('footer .me').click()
    await a.page.getByRole('menuitemradio', { name: 'Away' }).click()
    assert.match(await a.page.locator('footer .me').innerText(), /Away/)
    await a.page.waitForTimeout(1500)
    const s = await api(data.alice.token, 'GET', `/_matrix/client/v3/presence/${encodeURIComponent(data.alice.id)}/status`)
    assert.equal(s.presence, 'unavailable')
    await a.page.reload()
    await a.page.getByRole('navigation', { name: 'Rooms' }).waitFor()
    assert.match(await a.page.locator('footer .me').innerText(), /Away/)
    await a.page.getByRole('button', { name: /e2e room/ }).first().click()
    await a.page.locator('footer .me').click()
    await a.page.getByRole('menuitemradio', { name: 'Online' }).click()
  })

  it('shows typing in the room and in the conversation list', async () => {
    await b.page.getByRole('combobox', { name: 'Message' }).pressSequentially('typing now', { delay: 40 })
    await a.page.getByText(/is typing/).waitFor({ timeout: 15_000 })
    assert.match(await a.page.locator('main .typing').innerText(), /bob_\w+ is typing/)
    await a.page.locator('nav .row .typing').waitFor({ timeout: 5_000 })
    await b.page.getByRole('combobox', { name: 'Message' }).fill('')
  })

  it('shows sending and failed states instead of a tick while a message is not delivered', async () => {
    await a.ctx.setOffline(true)
    await a.page.getByRole('combobox', { name: 'Message' }).fill('offline message')
    await a.page.keyboard.press('Enter')
    await a.page.locator('article', { hasText: 'offline message' }).locator('.tick.st-sending, .tick.st-failed').waitFor({ timeout: 10_000 })
    await a.ctx.setOffline(false)
  })
})
