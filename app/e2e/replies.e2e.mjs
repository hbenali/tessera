import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn } from './lib.mjs'

const enc = encodeURIComponent

// A reply shows the message it answers above its text. These cases used to lose that quote and look like a normal message.
describe('replies', () => {
  let server, browser, data, page, secret
  const rooms = () => page.getByRole('navigation', { name: 'Rooms' })
  const box = () => page.getByRole('combobox', { name: 'Message' })
  const msg = (text) => page.locator('article').filter({ has: page.locator('.text', { hasText: text }) }).last()
  async function openRoom(re) {
    await rooms().getByRole('button', { name: re }).first().click()
    await box().waitFor()
  }
  async function act(text, name) {
    // A real click: hover the message, then press its button with the mouse.
    for (let i = 0; i < 3; i++) {
      try {
        await msg(text).scrollIntoViewIfNeeded()
        await msg(text).hover()
        await msg(text).getByRole('button', { name, exact: true }).click({ timeout: 5000 })
        if (name === 'Edit') await page.getByText('Editing message').waitFor({ timeout: 2000 })
        if (name === 'Reply') await page.getByText(/Replying to/).waitFor({ timeout: 2000 })
        return
      } catch (e) { if (i === 2) throw e }
    }
  }
  async function replyTo(text, reply) {
    await act(text, 'Reply')
    await box().fill(reply)
    await page.keyboard.press('Enter')
    await msg(reply).waitFor()
  }
  async function editTo(text, next) {
    await act(text, 'Edit')
    await box().fill(next)
    await page.keyboard.press('Enter')
    await msg(next).waitFor({ timeout: 15_000 })
  }
  const quoteOf = async (text) => {
    const q = msg(text).locator('.quote')
    await q.waitFor({ timeout: 10_000 })
    return q.innerText()
  }

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    secret = (await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', {
      name: 'secret room', preset: 'private_chat',
      initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }],
    })).room_id
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, data.alice)
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('an edited reply keeps the message it answers', async () => {
    await openRoom(/e2e room/)
    await replyTo('hello bob', 'my first reply')
    assert.match(await quoteOf('my first reply'), /hello bob/)
    await editTo('my first reply', 'my reply, edited')
    assert.match(await quoteOf('my reply, edited'), /hello bob/)
  })

  // Regression: the formatting bar showed only while the message box had focus, so pressing anything in the chat (a
  // message's toolbar, a picture) shrank the box, every message slid down under the pointer, and the click landed on
  // something else: Edit and "..." on the newest message did nothing and the screen jumped.
  it('pressing a button on the newest message does not move the chat, and Edit works with a real click', async () => {
    await openRoom(/e2e room/)
    await box().click()
    await box().fill('')
    const row = msg('my reply, edited')
    await row.scrollIntoViewIfNeeded()
    await row.hover()
    const edit = row.getByRole('button', { name: 'Edit', exact: true })
    const before = await edit.boundingBox()
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(100)
    const during = await edit.boundingBox()
    await page.mouse.up()
    assert.equal(Math.round(during.y), Math.round(before.y), 'the message moved when the button was pressed')
    await page.getByText('Editing message').waitFor({ timeout: 2000 })
    await page.keyboard.press('Escape')
  })

  it('a reply from another app shows its quote once, not again as quoted text', async () => {
    const orig = (await api(data.bob.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=30`)).chunk.find((e) => e.content?.body === 'hello bob')
    await send(data.bob, data.room, {
      msgtype: 'm.text',
      body: `> <${data.alice.id}> hello bob\n\nan answer from elsewhere`,
      'm.relates_to': { 'm.in_reply_to': { event_id: orig.event_id } },
    })
    await msg('an answer from elsewhere').waitFor({ timeout: 15_000 })
    assert.match(await quoteOf('an answer from elsewhere'), /hello bob/)
    const text = await msg('an answer from elsewhere').locator('.text').innerText()
    assert.equal(text.trim(), 'an answer from elsewhere', 'the quoted fallback lines are not shown as text')
  })

  it('in an encrypted room, a reply and an edited reply keep their quote after a reload', async () => {
    await openRoom(/secret room/)
    await box().fill('a secret question')
    await page.keyboard.press('Enter')
    await msg('a secret question').locator('.tick.st-sent, .tick.st-seen').waitFor({ timeout: 15_000 })
    await replyTo('a secret question', 'a secret answer')
    await replyTo('a secret question', 'another answer')
    await editTo('another answer', 'another answer, edited')
    // Reload only once the edit has reached the server (the question, two replies and the edit).
    for (let i = 0; i < 50; i++) {
      const { chunk } = await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(secret)}/messages?dir=b&limit=20`)
      if (chunk.filter((e) => e.type === 'm.room.encrypted' && e.sender === data.alice.id).length >= 4) break
      await page.waitForTimeout(200)
    }
    await page.reload()
    await rooms().waitFor()
    await openRoom(/secret room/)
    await msg('a secret answer').waitFor({ timeout: 20_000 })
    assert.match(await quoteOf('a secret answer'), /a secret question/)
    assert.match(await quoteOf('another answer, edited'), /a secret question/)
  })
})
