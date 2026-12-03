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
