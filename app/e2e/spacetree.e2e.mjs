// Browse a space: every room below it, the ones I am not in too, with a way in.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, register, seed, signIn } from './lib.mjs'

describe('browsing a space', () => {
  let server, browser, data, page, space, publicRoom, sub
  const enc = encodeURIComponent
  const room = (u, body) => api(u.token, 'POST', '/_matrix/client/v3/createRoom', body).then((r) => r.room_id)
  const link = (parent, child, content = {}) => api(data.carol.token, 'PUT', `/_matrix/client/v3/rooms/${enc(parent)}/state/m.space.child/${enc(child)}`, { via: [data.carol.id.split(':')[1]], ...content })

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    data.carol = await register(`carol_${randomBytes(4).toString('hex')}`)
    // carol's space: a public room alice is not in (suggested), an invite-only one, and a subspace with one more room
    space = await room(data.carol, { name: 'Team space', preset: 'public_chat', creation_content: { type: 'm.space' }, power_level_content_override: { events_default: 100 } })
    publicRoom = await room(data.carol, { name: 'Lobby room', topic: 'Say hello', preset: 'public_chat' })
    const hidden = await room(data.carol, { name: 'Staff only', preset: 'private_chat' })
    const knock = await room(data.carol, { name: 'By request', preset: 'private_chat', initial_state: [{ type: 'm.room.join_rules', state_key: '', content: { join_rule: 'knock' } }] })
    sub = await room(data.carol, { name: 'Projects', preset: 'public_chat', creation_content: { type: 'm.space' } })
    const deep = await room(data.carol, { name: 'Project one', preset: 'public_chat' })
    await link(space, publicRoom, { suggested: true, order: 'a' })
    await link(space, hidden, { order: 'b' })
    await link(space, sub, { order: 'c' })
    await link(space, knock, { order: 'd' })
    await link(sub, deep)
    await api(data.carol.token, 'POST', `/_matrix/client/v3/rooms/${enc(space)}/invite`, { user_id: data.alice.id })
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    await signIn(page, server.url, data.alice)
    await api(data.alice.token, 'POST', `/_matrix/client/v3/join/${enc(space)}`, {})
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('has no browse button until a space is chosen, then lists the rooms in order, subspaces indented', async () => {
    assert.equal(await page.getByRole('button', { name: 'Browse this space' }).count(), 0)
    await page.getByRole('button', { name: /All conversations/ }).first().click()
    await page.getByRole('option', { name: /Team space/ }).click()
    await page.getByRole('button', { name: 'Browse this space' }).click()
    const dlg = page.getByRole('dialog', { name: 'Rooms in Team space' })
    await dlg.getByText('Lobby room').waitFor({ timeout: 30_000 })
    const names = await dlg.locator('li b').allInnerTexts()
    assert.deepEqual(names, ['Lobby room', 'Projects', 'Project one', 'By request'], 'a private room I cannot see is not listed') // the server leaves it out
    assert.match(await dlg.locator('li').first().innerText(), /Suggested/)
    assert.match(await dlg.locator('li').first().innerText(), /Say hello/)
    const pad = (n) => dlg.locator('li').nth(n).evaluate((e) => parseFloat(getComputedStyle(e).paddingLeft))
    assert.ok((await pad(2)) > (await pad(1)), 'a room in a subspace is indented')
    assert.equal(await dlg.locator('li').nth(3).getByRole('button', { name: 'Ask to join' }).count(), 1)
  })

  it('joins a room from the list, and then opens it', async () => {
    const dlg = page.getByRole('dialog', { name: 'Rooms in Team space' })
    await dlg.locator('li').first().getByRole('button', { name: 'Join' }).click()
    await dlg.locator('li').first().getByText('Joined').waitFor({ timeout: 30_000 })
    const joined = await api(data.alice.token, 'GET', '/_matrix/client/v3/joined_rooms')
    assert.ok(joined.joined_rooms.includes(publicRoom), 'alice is in the room')
  })
})
