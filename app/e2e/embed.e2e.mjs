import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, PASSWORD, SYNAPSE } from './lib.mjs'

// A page that frames Tessera is told who the open conversation is with (embed.ts), but only if the build names that page's origin:
//   VITE_EMBED_ORIGINS=https://host.example npm run build
// The parent pages here are served by the browser itself under chosen origins (page.route), so the frame's ancestor origin is real.
describe('framed by a named page', () => {
  let server, browser, data, dm, ctx
  const HOST = 'https://host.example'
  const enc = encodeURIComponent

  before(async () => {
    server = await app()
    browser = await launch(['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights'])
    data = await seed()
    // a direct chat between alice and bob, marked in alice's m.direct like any client does
    const r = await api(data.alice.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'dm with bob', is_direct: true, invite: [data.bob.id], preset: 'trusted_private_chat' })
    dm = r.room_id
    await api(data.bob.token, 'POST', `/_matrix/client/v3/join/${enc(dm)}`, {})
    await api(data.alice.token, 'PUT', `/_matrix/client/v3/user/${enc(data.alice.id)}/account_data/m.direct`, { [data.bob.id]: [dm] })
    ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } })
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  // A page at `origin` that frames Tessera and records every message the frame posts to it.
  async function framed(origin) {
    const page = await ctx.newPage()
    await page.route(`${origin}/**`, (route) =>
      route.fulfill({ contentType: 'text/html', body: `<!doctype html><script>window.__msgs=[];addEventListener('message',e=>{if(e.data&&e.data.source==='tessera-embed')window.__msgs.push({o:e.origin,d:e.data})})</script><iframe id=t style="width:960px;height:760px" referrerpolicy="origin" src="${server.url}"></iframe>` }),
    )
    await page.goto(`${origin}/page/`)
    const f = page.frameLocator('#t')
    // the context keeps alice signed in for the next page of the same embedder: sign in only when asked to
    const form = f.getByLabel('Homeserver')
    const rooms = f.getByRole('navigation', { name: 'Rooms' })
    await form.or(rooms).first().waitFor({ timeout: 30_000 })
    if (await form.count()) {
      await form.fill(SYNAPSE)
      await f.getByLabel('Username').fill(data.alice.name)
      await f.getByLabel('Password').fill(PASSWORD)
      await f.getByRole('button', { name: 'Continue', exact: true }).click()
    }
    await f.getByRole('navigation', { name: 'Rooms' }).waitFor({ timeout: 30_000 })
    return { page, f, msgs: () => page.evaluate(() => window.__msgs.filter((m) => m.d.type === 'participants')) }
  }
  const last = async (msgs) => (await msgs()).at(-1)?.d

  it('says who a direct chat is with, then a group, then nothing on the room list', async () => {
    const { page, f, msgs } = await framed(HOST)
    await page.waitForFunction(() => window.__msgs.some((m) => m.d.type === 'participants'))
    assert.deepEqual((await last(msgs)).kind, 'none') // room list
    await f.getByRole('button', { name: /dm with bob/ }).first().click()
    await page.waitForFunction(() => window.__msgs.at(-1)?.d.kind === 'dm')
    const dmMsg = await last(msgs)
    assert.deepEqual(dmMsg, { source: 'tessera-embed', type: 'participants', kind: 'dm', partners: [data.bob.id], room: dm })
    assert.equal((await msgs()).at(-1).o, new URL(server.url).origin) // from Tessera's own origin
    await f.getByRole('button', { name: /e2e room/ }).first().click()
    await page.waitForFunction(() => window.__msgs.at(-1)?.d.kind === 'group' && window.__msgs.at(-1).d.partners.length > 0) // members load a moment after the room opens: an empty group comes first
    assert.deepEqual(await last(msgs), { source: 'tessera-embed', type: 'participants', kind: 'group', partners: [data.bob.id], room: data.room, title: 'e2e room' }) // a group gives its room, its name and its other joined members
    for (const m of await msgs()) {
      const keys = Object.keys(m.d).sort()
      // a direct chat reports its room but no name; an empty group or no room reports neither; texts never leave
      const want = m.d.kind === 'dm' ? ['kind', 'partners', 'room', 'source', 'type'] : m.d.kind === 'group' && m.d.partners.length ? ['kind', 'partners', 'room', 'source', 'title', 'type'] : ['kind', 'partners', 'source', 'type']
      assert.deepEqual(keys, want)
    }
    await page.close()
  })

  it('does not repeat itself while nothing changes', async () => {
    const { page, f, msgs } = await framed(HOST)
    await f.getByRole('button', { name: /dm with bob/ }).first().click()
    await page.waitForFunction(() => window.__msgs.at(-1)?.d.kind === 'dm')
    const n = (await msgs()).length
    await send(data.bob, dm, { msgtype: 'm.text', body: 'a message changes neither room nor partner' })
    await page.waitForTimeout(1500)
    assert.equal((await msgs()).length, n)
    await page.close()
  })

  it('says nothing to any other embedder', async () => {
    for (const origin of ['https://other.example', 'https://host.example.test', 'http://host.example']) {
      const { page, f, msgs } = await framed(origin)
      await f.getByRole('button', { name: /dm with bob/ }).first().click()
      await page.waitForTimeout(1500)
      assert.deepEqual(await msgs(), [], origin)
      await page.close()
    }
  })
})
