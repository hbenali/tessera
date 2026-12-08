import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { app, launch, seed, send, signIn } from './lib.mjs'

// A message arriving while the reader is at the bottom: the list moves once, by the height of the message, and then
// stays still. Before, the readers' line (my own read marker) was added under it some 600ms later and pushed everything
// up, and the avatars were taken out and put back on every refresh, which moved the rows by a pixel or two.
describe('a message arriving', () => {
  let server, browser, page, alice, bob, room
  before(async () => {
    server = await app()
    browser = await launch()
    ;({ alice, bob, room } = await seed())
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, alice)
    await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /e2e room/ }).first().click()
    await page.getByRole('combobox', { name: 'Message' }).waitFor()
    await page.waitForTimeout(1500)
  })
  after(async () => { await browser?.close(); server?.stop() })

  it('moves the list once and then keeps it still, with the avatars left alone', async () => {
    await page.evaluate(() => {
      const s = document.querySelector('.scroll')
      window.__n = s.querySelectorAll('.rows [data-id]').length
      window.__after = new Set(); window.__imgs = 0
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) if (n.nodeType === 1 && (n.tagName === 'IMG' || n.querySelector?.('img'))) window.__imgs++ }).observe(s, { childList: true, subtree: true })
      const f = () => {
        const rows = s.querySelectorAll('.rows [data-id]')
        if (rows.length > window.__n) window.__after.add(Math.round(s.scrollHeight) + '/' + Math.round(s.scrollHeight - s.scrollTop - s.clientHeight))
        requestAnimationFrame(f)
      }
      requestAnimationFrame(f)
    })
    await send(bob, room, { msgtype: 'm.text', body: 'a new message while at the bottom' })
    await page.waitForTimeout(2500)
    const { after: seen, imgs } = await page.evaluate(() => ({ after: [...window.__after], imgs: window.__imgs }))
    assert.equal(imgs, 0, 'avatar pictures were taken out of the page')
    assert.ok(seen.length >= 1, 'the message was drawn')
    // height / distance from the bottom: both settle at once and never move again
    assert.ok(seen.length <= 2, `the list kept changing after the message was drawn (${seen.join(' ')})`)
  })
})
