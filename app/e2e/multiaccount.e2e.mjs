import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { PASSWORD, SYNAPSE, api, app, launch, register, seed, send, signIn } from './lib.mjs'

// Several accounts on one homeserver at once (the same code keys everything by user id, so other servers work the same way),
// and matrix.to links opened in the right one.
describe('several accounts at once, and matrix.to links', () => {
  let server, browser, data, page, carol, bobOnly, bobAlias, open, openAlias
  const me = () => page.locator('footer .me')
  const enc = encodeURIComponent

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    carol = await register(`carol_${randomBytes(4).toString('hex')}`)
    const tag = randomBytes(4).toString('hex')
    // a room only bob is in, and a public room neither alice nor bob is in, both with an address
    bobAlias = `bobonly_${tag}`
    bobOnly = (await api(data.bob.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'bob only', preset: 'public_chat', room_alias_name: bobAlias })).room_id
    openAlias = `open_${tag}`
    open = (await api(carol.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'carol public', preset: 'public_chat', room_alias_name: openAlias })).room_id
    await send(carol, open, { msgtype: 'm.text', body: 'welcome to the public room' })
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, data.alice)
    // add bob as a second account, then go back to alice
    await me().click()
    await page.getByRole('menuitem', { name: 'Add an account' }).click()
    await page.getByLabel('Homeserver').fill(SYNAPSE)
    await page.getByLabel('Username').fill(data.bob.name)
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.waitForFunction(() => /bob_/.test(document.querySelector('footer .me')?.textContent ?? ''), null, { timeout: 30_000 })
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  const server_ = () => data.alice.id.split(':').slice(1).join(':')

  it('switches accounts without reloading the page', async () => {
    await page.evaluate(() => { window.__samePage = true })
    await me().click()
    await page.getByRole('menuitem', { name: /Switch to .*alice/ }).click()
    await page.waitForFunction(() => /alice_/.test(document.querySelector('footer .me')?.textContent ?? ''), null, { timeout: 30_000 })
    await page.getByRole('button', { name: /e2e room/ }).first().waitFor({ timeout: 30_000 })
    assert.equal(await page.evaluate(() => window.__samePage), true, 'the page was reloaded')
    // and back again, still the same page, with bob's own rooms
    await me().click()
    await page.getByRole('menuitem', { name: /Switch to .*bob/ }).click()
    await page.getByRole('button', { name: /bob only/ }).first().waitFor({ timeout: 30_000 })
    assert.match(await me().innerText(), /bob_/)
    assert.equal(await page.evaluate(() => window.__samePage), true)
    await me().click()
    await page.getByRole('menuitem', { name: /Switch to .*alice/ }).click()
    await page.waitForFunction(() => /alice_/.test(document.querySelector('footer .me')?.textContent ?? ''), null, { timeout: 30_000 })
    await page.getByRole('button', { name: /e2e room/ }).first().waitFor({ timeout: 30_000 })
    assert.equal(await page.getByRole('button', { name: /bob only/ }).count(), 0, 'bob\'s rooms stayed after the switch')
  })

  it('counts unread messages of the account that is not open', async () => {
    const item = () => page.getByRole('menuitem', { name: /Switch to .*bob/ })
    const count = async () => {
      await me().click()
      const badge = item().locator('.acount')
      const n = (await badge.count()) ? Number((await badge.innerText()).replace('+', '')) : 0
      await page.keyboard.press('Escape')
      return n
    }
    const before = await count()
    const dm = (await api(carol.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'carol to bob', invite: [data.bob.id], preset: 'private_chat' })).room_id
    await api(data.bob.token, 'POST', `/_matrix/client/v3/join/${enc(dm)}`, {})
    await send(carol, dm, { msgtype: 'm.text', body: 'are you there bob?' })
    // the watcher looks every 20 s; coming back to the tab makes it look at once
    let now = before
    for (let i = 0; i < 30 && now <= before; i++) {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await page.waitForTimeout(1000)
      now = await count()
    }
    assert.ok(now > before, `bob's count stayed at ${before}`)
    await page.locator('footer .me .odot').waitFor()
  })

  it('opens a matrix.to link in the only account that is in the room', async () => {
    assert.match(await me().innerText(), /alice_/)
    await page.goto(`${server.url}/#/${enc(`#${bobAlias}:${server_()}`)}`)
    await page.waitForFunction(() => /bob_/.test(document.querySelector('footer .me')?.textContent ?? ''), null, { timeout: 45_000 })
    await page.waitForFunction(() => document.querySelector('main header h1')?.textContent === 'bob only', null, { timeout: 30_000 })
    assert.equal(await page.evaluate(() => location.hash), `#/room/${enc(bobOnly)}`)
  })

  it('asks which account when none is in the room, then offers to join it there', async () => {
    await page.evaluate((h) => { location.hash = h }, `#/#${openAlias}:${server_()}`)
    const dlg = page.getByRole('dialog', { name: 'Open with which account?' })
    await dlg.waitFor({ timeout: 30_000 })
    assert.match(await dlg.innerText(), new RegExp(`#${openAlias}`))
    await dlg.getByRole('button', { name: /alice_/ }).click()
    await page.waitForFunction(() => /alice_/.test(document.querySelector('footer .me')?.textContent ?? ''), null, { timeout: 30_000 })
    await page.getByRole('heading', { name: 'You are not in this room' }).waitFor({ timeout: 30_000 })
    assert.match(await page.locator('main .empty .mono').innerText(), new RegExp(`#${openAlias}`))
    await page.getByRole('button', { name: 'Join room' }).click()
    await page.waitForFunction(() => document.querySelector('main header h1')?.textContent === 'carol public', null, { timeout: 30_000 })
  })

  it('opens a matrix.to link clicked in a message here, not on matrix.to', async () => {
    await send(data.bob, data.room, { msgtype: 'm.text', body: `see https://matrix.to/#/%23${openAlias}%3A${enc(server_())}` })
    await page.getByRole('button', { name: /e2e room/ }).first().click()
    const link = page.locator('main article a[href^="https://matrix.to/"]').last()
    await link.waitFor({ timeout: 30_000 })
    const popups = []
    page.context().on('page', (p) => popups.push(p))
    await link.click()
    await page.waitForFunction(() => document.querySelector('main header h1')?.textContent === 'carol public', null, { timeout: 30_000 })
    assert.equal(popups.length, 0, 'a new tab was opened')
  })

  it('turns a tapped notification for the other account into a switch', async () => {
    assert.match(await me().innerText(), /alice_/)
    // what the service worker does for a tapped push: name the room in the address
    await page.evaluate((h) => { location.hash = h }, `#/room/${enc(bobOnly)}`)
    await page.waitForFunction(() => /bob_/.test(document.querySelector('footer .me')?.textContent ?? ''), null, { timeout: 45_000 })
    await page.waitForFunction(() => document.querySelector('main header h1')?.textContent === 'bob only', null, { timeout: 30_000 })
  })
})
