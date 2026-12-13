// Send later: the homeserver holds the message (delayed events, MSC4140). Needs a Synapse with
// `max_event_delay_duration` and `experimental_features: {msc4140_enabled: true}`; skipped when it has not.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { SYNAPSE, api, app, launch, seed, signIn } from './lib.mjs'

const supported = await fetch(`${SYNAPSE}/_matrix/client/versions`).then((r) => r.json()).then((v) => !!v.unstable_features?.['org.matrix.msc4140'], () => false)

describe('send later', { skip: !supported && 'the homeserver does not support delayed events' }, () => {
  let server, browser, data, page, encrypted
  // servers call the list `scheduled` or `delayed_events`
  const delayed = async () => { const r = await api(data.alice.token, 'GET', '/_matrix/client/unstable/org.matrix.msc4140/delayed_events?status=scheduled'); return { scheduled: r.scheduled ?? r.delayed_events ?? [] } }
  const composer = () => page.getByRole('combobox', { name: 'Message' })
  const open = async (name) => { await page.getByRole('button', { name }).first().click(); await composer().waitFor() }
  const schedule = async (text, choice = /In 1 hour/) => {
    await composer().fill(text)
    await page.getByRole('button', { name: 'Send later', exact: true }).click()
    await page.getByRole('dialog', { name: 'Send later' }).getByRole('button', { name: choice }).click()
    await page.getByText('1 scheduled').waitFor()
  }
  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    const r = await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'secret room', preset: 'private_chat', initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }] })
    encrypted = r.room_id
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, data.alice)
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('has no Send later button without text, and offers it with some', async () => {
    await open(/e2e room/)
    const later = page.getByRole('button', { name: 'Send later', exact: true })
    await page.getByRole('button', { name: 'Record a voice message' }).waitFor() // an empty box offers the microphone instead
    assert.equal(await later.count(), 0)
    await composer().fill('x')
    await later.waitFor()
    assert.equal(await later.isDisabled(), false)
    await composer().fill('')
  })

  it('the server holds the message, and nothing reaches the room until then', async () => {
    await schedule('see you in an hour')
    const { scheduled } = await delayed()
    assert.equal(scheduled.length, 1)
    assert.equal(scheduled[0].room_id, data.room)
    assert.equal(scheduled[0].content.body, 'see you in an hour')
    assert.ok((scheduled[0].delay ?? scheduled[0].delay_ms) > 3_500_000 && (scheduled[0].delay ?? scheduled[0].delay_ms) <= 3_600_000, 'about an hour')
    assert.equal(await composer().inputValue(), '') // the box is empty again
    assert.equal(await page.getByText('see you in an hour').count(), 0, 'not in the conversation yet')
  })

  it('lists it in the room, and Send now sends it', async () => {
    await page.getByText('1 scheduled').click()
    const dlg = page.getByRole('dialog', { name: 'Scheduled messages' })
    await dlg.getByText('see you in an hour').waitFor()
    await dlg.getByRole('button', { name: 'Send now' }).click()
    await dlg.getByText('Nothing is scheduled in this room.').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('article .body', { hasText: 'see you in an hour' }).waitFor({ timeout: 15_000 })
    assert.equal((await delayed()).scheduled?.length ?? 0, 0)
  })

  it('Cancel drops it and nothing is ever sent', async () => {
    await schedule('never mind')
    await page.getByText('1 scheduled').click()
    const dlg = page.getByRole('dialog', { name: 'Scheduled messages' })
    await dlg.getByRole('button', { name: 'Cancel scheduled message' }).click()
    await dlg.getByText('Nothing is scheduled in this room.').waitFor()
    await page.keyboard.press('Escape')
    assert.equal((await delayed()).scheduled?.length ?? 0, 0)
    assert.equal(await page.getByText('never mind').count(), 0)
  })

  it('refuses a time in the past, a command, and tells why', async () => {
    await composer().fill('late')
    await page.getByRole('button', { name: 'Send later', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: 'Send later' })
    await dlg.getByLabel('At a time').fill('2020-01-01T10:00')
    await dlg.getByRole('button', { name: 'Schedule' }).click().catch(() => {})
    assert.equal((await delayed()).scheduled?.length ?? 0, 0)
    await page.keyboard.press('Escape')
    await composer().fill('/me waves')
    await page.getByRole('button', { name: 'Send later', exact: true }).click()
    await page.getByRole('dialog', { name: 'Send later' }).getByRole('button', { name: /In 1 hour/ }).click()
    await page.getByText('Commands cannot be scheduled').waitFor()
    assert.equal((await delayed()).scheduled?.length ?? 0, 0)
    await page.keyboard.press('Escape')
    await composer().fill('')
  })

  it('works in an encrypted room: the server holds ciphertext, the list still shows the words, Send now arrives readable', async () => {
    await open(/secret room/)
    await schedule('quiet words')
    const { scheduled } = await delayed()
    assert.equal(scheduled.length, 1)
    assert.equal(scheduled[0].type, 'm.room.encrypted')
    assert.ok(!JSON.stringify(scheduled[0].content).includes('quiet words'), 'the server never sees the text')
    await page.getByText('1 scheduled').click()
    const dlg = page.getByRole('dialog', { name: 'Scheduled messages' })
    await dlg.getByText('quiet words').waitFor() // remembered on this device
    await dlg.getByRole('button', { name: 'Send now' }).click()
    await page.keyboard.press('Escape')
    await page.locator('article .body', { hasText: 'quiet words' }).waitFor({ timeout: 20_000 })
  })
})
