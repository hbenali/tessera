import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn } from './lib.mjs'

const enc = encodeURIComponent
const axeSource = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')

describe('new messages line, mark all read, code blocks, aligned toolbar', () => {
  let server, browser, data, page, other
  const rooms = () => page.getByRole('navigation', { name: 'Rooms' })
  const box = () => page.getByRole('combobox', { name: 'Message' })
  const row = (text) => page.locator('article').filter({ hasText: text }).last()
  async function open(re) {
    await rooms().getByRole('button', { name: re }).first().click()
    await box().waitFor()
  }

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    other = (await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'side room', preset: 'private_chat', invite: [data.bob.id] })).room_id
    await api(data.bob.token, 'POST', `/_matrix/client/v3/join/${enc(other)}`, {})
    page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
    await signIn(page, server.url, data.alice)
    await open(/side room/)
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('marks where the unread messages start, and the bar jumps up to it', async () => {
    // Alice reads the room up to her own message, then 30 come while she is elsewhere.
    await send(data.alice, data.room, { msgtype: 'm.text', body: 'my last word' })
    for (let i = 0; i < 30; i++) await send(data.bob, data.room, { msgtype: 'm.text', body: `unread ${i}` })
    await rooms().getByRole('button', { name: /e2e room/ }).first().getByText(/30|\d+/).first().waitFor({ timeout: 20_000 }).catch(() => {})
    await open(/e2e room/)
    await row('unread 29').waitFor({ timeout: 20_000 })
    const line = page.getByRole('separator', { name: 'New messages' })
    await line.waitFor()
    // The line sits right before the first unread message.
    const next = await line.evaluate((el) => el.nextElementSibling?.textContent ?? '')
    assert.match(next, /unread 0\b/)
    const bar = page.getByRole('status').filter({ hasText: /30 new messages since/ })
    await bar.waitFor({ timeout: 5000 })
    await bar.getByRole('button', { name: /Jump to first/ }).click()
    await bar.waitFor({ state: 'detached' })
    await page.waitForFunction(() => { const l = document.querySelector('.newline'); const s = document.querySelector('.scroll'); if (!l || !s) return false; const a = l.getBoundingClientRect(), b = s.getBoundingClientRect(); return a.top >= b.top - 2 && a.bottom <= b.bottom })
    // Back to the side room and here again: everything is read now, so no line.
    await open(/side room/)
    await open(/e2e room/)
    await row('unread 29').waitFor()
    assert.equal(await page.locator('.newline').count(), 0)
  })

  it('colours a code block by its language, copies it, and keeps it readable in both themes', async () => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'code', format: 'org.matrix.custom.html', formatted_body: '<pre><code class="language-python">def f(x):\n    # twice\n    return "a" * 2</code></pre><p>and <code>inline</code></p>' })
    const r = row('twice')
    await r.waitFor({ timeout: 15_000 })
    const code = r.locator('pre code')
    assert.equal(await code.locator('.tok-kw').first().textContent(), 'def')
    assert.equal(await code.locator('.tok-com').textContent(), '# twice')
    assert.equal(await code.locator('.tok-str').textContent(), '"a"')
    assert.equal(await code.textContent(), 'def f(x):\n    # twice\n    return "a" * 2', 'the text is unchanged')
    assert.equal(await r.locator('p code .tok-kw').count(), 0, 'inline code is left alone')
    // The Copy button does not change the message's height when it shows.
    const h = (await r.boundingBox()).height
    await r.locator('pre').hover()
    await r.getByRole('button', { name: 'Copy code' }).click()
    assert.equal((await r.boundingBox()).height, h)
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'def f(x):\n    # twice\n    return "a" * 2')
    await r.getByRole('button', { name: 'Copy code' }).getByText('Copied').waitFor()
    // A message cannot use the code path to inject markup.
    await send(data.bob, data.room, { msgtype: 'm.text', body: 'x', format: 'org.matrix.custom.html', formatted_body: '<pre><code class="language-js">const s = "&lt;img src=x onerror=alert(1)&gt;"</code></pre>' })
    const bad = row('onerror')
    await bad.waitFor({ timeout: 15_000 })
    assert.equal(await bad.locator('pre img').count(), 0)
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)
      await page.evaluate(axeSource)
      const res = await page.evaluate(() => window.axe.run(document.querySelector('.scroll'), { runOnly: ['wcag2aa'] }))
      const bad = res.violations.filter((v) => v.id === 'color-contrast').flatMap((v) => v.nodes.map((n) => n.target.join(' '))).filter((s) => /tok-/.test(s))
      assert.deepEqual(bad, [], `code colours too faint in the ${theme} theme`)
    }
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'))
  })

  it('a picture or a video I send carries a blurred preview other apps can show', async () => {
    const here = new URL('.', import.meta.url).pathname
    const files = [
      { name: 'pic.png', mimeType: 'image/png', buffer: readFileSync(`${here}../public/icon-192.png`), type: 'm.image' },
      { name: 'clip.webm', mimeType: 'video/webm', buffer: readFileSync(`${here}fixtures/clip.webm`), type: 'm.video' },
    ]
    for (const f of files) {
      await page.locator('input[type=file]').setInputFiles({ name: f.name, mimeType: f.mimeType, buffer: f.buffer })
      await page.getByRole('button', { name: /^Send/ }).last().click()
      let ev
      for (let i = 0; i < 60 && !ev; i++) {
        ev = (await api(data.bob.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=5`)).chunk.find((e) => e.content?.msgtype === f.type && e.content?.body === f.name)
        if (!ev) await page.waitForTimeout(250)
      }
      assert.ok(ev, `${f.name} was not sent`)
      const hash = ev.content.info?.['xyz.amorgan.blurhash']
      assert.match(hash ?? '', /^L[0-9A-Za-z#$%*+,\-.:;=?@[\]^_{|}~]{27}$/, `${f.name} has no 4 x 3 blurhash`)
    }
  })

  it('in aligned layout the toolbar of my message sits on the empty side, not over it', async () => {
    await page.evaluate(() => localStorage.setItem('tessera.layout', 'aligned'))
    await page.reload()
    await box().waitFor({ timeout: 30_000 })
    try {
      await box().fill('...')
      await page.keyboard.press('Enter')
      const mine = page.locator('article.mine').filter({ hasText: '...' }).last()
      await mine.locator('.tick.st-sent, .tick.st-seen').waitFor({ timeout: 15_000 })
      for (const width of [1280, 422]) {
        await page.setViewportSize({ width, height: 800 })
        await page.mouse.move(2, 2)
        // Wide: the toolbar floats on hover. Narrow (720px or less): it opens on a click, in its own row under the message.
        if (width > 720) await mine.locator('.text').hover(); else await mine.dispatchEvent('contextmenu') // the bar opens on purpose here, not on a tap
        // Opening the toolbar in its own row moves the chat to keep the newest message in view: let that settle, then measure both
        // rectangles in one step so they describe the same moment.
        await page.waitForTimeout(500)
        const { bubble, tools } = await mine.evaluate((el) => {
          const r = (n) => { const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height } }
          return { bubble: r(el.querySelector('.text')), tools: r(el.querySelector('.tools')) }
        })
        const apart = tools.x + tools.width <= bubble.x || tools.y + tools.height <= bubble.y || tools.y >= bubble.y + bubble.height
        assert.ok(apart, `at ${width}px the toolbar (${JSON.stringify(tools)}) covers my message (${JSON.stringify(bubble)})`)
        assert.ok(tools.x >= 0 && tools.x + tools.width <= width + 1, `at ${width}px the toolbar goes off screen`)
        // Its labels stay on screen too (a narrow window has none).
        if (width > 720) {
          await mine.getByRole('button', { name: 'React 👍' }).hover()
          await page.waitForTimeout(600)
          const left = await mine.getByRole('button', { name: 'React 👍' }).evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el, '::after').left || '0'))
          assert.ok(left >= 0, `at ${width}px a toolbar label goes off screen`)
        }
      }
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.evaluate(() => localStorage.removeItem('tessera.layout'))
      await page.reload()
      await box().waitFor({ timeout: 30_000 })
    }
  })
})
