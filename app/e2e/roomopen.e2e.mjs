import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, register, send, signIn } from './lib.mjs'

// Opening a room drew its rows at a 44px placeholder (content-visibility) and then shrank them to their real height,
// so the messages above the newest one slid for a frame. Rows must be their real height from the first frame.
describe('opening a room', () => {
  let server, browser, page
  const names = ['open one', 'open two']
  before(async () => {
    server = await app()
    browser = await launch()
    const alice = await register(`open_${Math.random().toString(36).slice(2, 8)}`)
    for (const name of names) {
      const room = (await api(alice.token, 'POST', '/_matrix/client/v3/createRoom', { name, preset: 'private_chat' })).room_id
      for (let i = 1; i <= 60; i += 20) await Promise.all(Array.from({ length: 20 }, (_, k) => send(alice, room, { msgtype: 'm.text', body: `message ${i + k} of ${name}` })))
    }
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, alice)
  })
  after(async () => { await browser?.close(); server?.stop() })

  it('keeps every message where it is drawn, frame after frame', async () => {
    const nav = page.getByRole('navigation', { name: 'Rooms' })
    for (const name of [...names, ...names]) {
      await page.evaluate(() => {
        window.__h = {}; const t0 = performance.now()
        const f = () => { const s = document.querySelector('.scroll'); if (s && s.querySelector('.rows [data-id]')) { const n = s.querySelectorAll('.rows [data-id]').length; (window.__h[n] ??= new Set()).add(Math.round(s.scrollHeight)) }; if (performance.now() - t0 < 1500) requestAnimationFrame(f) }
        requestAnimationFrame(f)
      })
      await nav.getByRole('button', { name: new RegExp(name) }).first().click()
      await page.waitForTimeout(1700)
      // More rows arriving (a page of history) rightly makes the list taller; the same rows changing height is the jump.
      const seen = await page.evaluate(() => Object.entries(window.__h).map(([n, h]) => [n, [...h]]))
      for (const [n, h] of seen) assert.equal(h.length, 1, `${name}: with ${n} rows the list changed height while opening (${h.join(', ')})`)
    }
  })
})
