import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn } from './lib.mjs'

const enc = encodeURIComponent
const TYPE = 'ovh.hbenali.tessera.reminders'

describe('reminders', () => {
  let server, browser, data, page, path
  const rooms = () => page.getByRole('navigation', { name: 'Rooms' })
  const box = () => page.getByRole('combobox', { name: 'Message' })
  const row = (text) => page.locator('article').filter({ hasText: text }).last()
  const stored = async () => (await api(data.alice.token, 'GET', path).catch(() => ({ items: [] }))).items ?? []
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
    path = `/_matrix/client/v3/user/${enc(data.alice.id)}/account_data/${TYPE}`
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'call the plumber about the leak' })
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'renew the passport' })
    page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage()
    await signIn(page, server.url, data.alice)
    await rooms().getByRole('button', { name: /e2e room/ }).first().click()
    await box().waitFor()
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('sets a reminder from the menu, shows it on the message and in the list, and cancels it', async () => {
    await row('call the plumber').waitFor({ timeout: 15_000 })
    const before = Date.now()
    await more('call the plumber', 'Remind me…')
    const dlg = page.getByRole('dialog', { name: 'Remind me about this message' })
    await dlg.getByRole('button', { name: /^In 1 hour/ }).click()
    await dlg.waitFor({ state: 'detached' })
    await row('call the plumber').locator('.remind').waitFor()
    // Stored as ids and a time only, never the text.
    const items = await stored()
    assert.equal(items.length, 1)
    assert.ok(items[0].due >= before + 3590_000 && items[0].due <= Date.now() + 3610_000)
    assert.doesNotMatch(JSON.stringify(items), /plumber/)
    // Listed with the saved messages.
    await page.getByRole('button', { name: 'Saved messages' }).first().click()
    const list = page.getByRole('list', { name: 'Reminders' })
    await list.getByText('call the plumber about the leak').waitFor({ timeout: 15_000 })
    await list.getByRole('button', { name: 'Cancel reminder' }).click()
    await list.waitFor({ state: 'detached' })
    await page.getByRole('dialog', { name: 'Saved messages' }).getByRole('button', { name: 'Close' }).first().click()
    await row('call the plumber').locator('.remind').waitFor({ state: 'detached' })
    assert.deepEqual(await stored(), [])
  })

  it('sets one at a chosen time', async () => {
    await more('renew the passport', 'Remind me…')
    const dlg = page.getByRole('dialog', { name: 'Remind me about this message' })
    await dlg.getByLabel('At a time').fill('2099-05-04T08:30')
    await dlg.getByRole('button', { name: 'Set reminder' }).click()
    await dlg.waitFor({ state: 'detached' })
    const items = await stored()
    assert.equal(items.length, 1)
    assert.equal(items[0].due, await page.evaluate(() => new Date(2099, 4, 4, 8, 30).getTime()))
    await more('renew the passport', 'Cancel reminder')
    await row('renew the passport').locator('.remind').waitFor({ state: 'detached' })
  })

  it('a due reminder, set on another device, shows up once and opens its message', async () => {
    const ev = await page.evaluate(() => [...document.querySelectorAll('article')].find((a) => a.textContent.includes('call the plumber'))?.dataset.id)
    assert.ok(ev, 'the message row carries its id')
    // Another device set it, and it is due in a few seconds.
    await api(data.alice.token, 'PUT', path, { items: [{ room: data.room, event: ev, due: Date.now() + 3000 }] })
    // Somewhere else, so opening it is seen to work.
    await page.evaluate(() => { location.hash = '' })
    const note = page.getByRole('region', { name: 'Reminders due' })
    await note.getByText('call the plumber about the leak').waitFor({ timeout: 45_000 })
    // Taken out of the list, so another device does not remind again.
    await assert.doesNotReject(async () => { for (let i = 0; i < 20 && (await stored()).length; i++) await page.waitForTimeout(250) })
    assert.deepEqual(await stored(), [])
    await note.getByRole('button', { name: 'Go to the message' }).click()
    await note.waitFor({ state: 'detached' })
    await row('call the plumber').waitFor()
    assert.match(await page.evaluate(() => location.hash), new RegExp(enc(ev).replace(/[$]/g, '\\$')))
  })
})
