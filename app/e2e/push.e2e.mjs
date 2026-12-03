import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { generateKeyPairSync } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { api, app, launch, seed, send, signIn } from './lib.mjs'

// A real P-256 public key in the form a browser wants (65 bytes, base64url).
const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' })
const VAPID = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url')
const GATEWAY_HOST = process.env.PUSH_GATEWAY_HOST ?? '172.17.0.1' // how Synapse (in Docker) reaches this machine
const axeSource = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
const ENDPOINT = 'https://push.example.test/send/e2e'

describe('web push and PWA', () => {
  let server, browser, data, ctx, page, gateway, received
  const enc = encodeURIComponent
  const pushers = async () => (await api(data.alice.token, 'GET', '/_matrix/client/v3/pushers')).pushers

  before(async () => {
    server = await app()
    browser = await launch()
    data = await seed()
    received = []
    gateway = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        try { received.push(JSON.parse(body)) } catch { /* ignore */ }
        res.setHeader('Content-Type', 'application/json')
        res.end('{"rejected":[]}')
      })
    })
    await new Promise((r) => gateway.listen(0, '0.0.0.0', r))
  })
  after(async () => {
    await browser?.close()
    gateway?.close()
    server?.stop()
  })

  const gatewayUrl = () => `http://${GATEWAY_HOST}:${gateway.address().port}/_matrix/push/v1/notify`

  async function open({ configured }) {
    ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await ctx.grantPermissions(['notifications'], { origin: server.url })
    // The browser's own push service needs Google's servers; a stand-in subscription keeps this test offline-safe.
    await ctx.addInitScript(() => {
      const key = (n) => Uint8Array.from({ length: n === 'p256dh' ? 65 : 16 }, (_, i) => (i * 7 + n.length) % 256).buffer
      const load = () => { try { return JSON.parse(localStorage.getItem('fakeSub')) } catch { return null } }
      const wrap = (o) => o && { endpoint: o.endpoint, options: { applicationServerKey: Uint8Array.from(atob(o.key), (c) => c.charCodeAt(0)).buffer }, getKey: key, unsubscribe: async () => { localStorage.removeItem('fakeSub'); return true } }
      PushManager.prototype.getSubscription = async () => wrap(load())
      PushManager.prototype.subscribe = async (opts) => {
        const key = btoa(String.fromCharCode(...new Uint8Array(opts.applicationServerKey)))
        localStorage.setItem('fakeSub', JSON.stringify({ endpoint: 'https://push.example.test/send/e2e', key }))
        return wrap(load())
      }
    })
    page = await ctx.newPage()
    // Always supplied here, so the test does not depend on what the deployment's own config.json holds.
    await ctx.route('**/config.json', (r) => r.fulfill({ json: { push: configured ? { gateway: gatewayUrl(), vapidPublicKey: VAPID } : { gateway: '', vapidPublicKey: '' } } }))
    await signIn(page, server.url, data.alice)
    await page.evaluate(() => navigator.serviceWorker.ready)
  }
  async function notifySettings() {
    await page.locator('footer .me').click()
    await page.getByRole('menuitem', { name: 'Profile and settings' }).click()
    await page.getByRole('tab', { name: 'Notifications' }).click()
  }

  it('explains that push needs a gateway when the deployment has none', async () => {
    await open({ configured: false })
    await notifySettings()
    await page.getByText(/need a push gateway/).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Turn on' }).count(), 0)
    await ctx.close()
  })

  it('serves a manifest with a maskable icon and a service worker', async () => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await p.goto(server.url)
    const m = await (await p.request.get(`${server.url}/manifest.webmanifest`)).json()
    assert.ok(m.icons.some((i) => i.purpose === 'maskable'))
    for (const i of m.icons) assert.equal((await p.request.get(server.url + i.src)).status(), 200, i.src)
    assert.equal((await p.request.get(`${server.url}/sw.js`)).status(), 200)
    await c.close()
  })

  it('registers a Matrix pusher for this browser when turned on, and keeps it across a reload', async () => {
    await open({ configured: true })
    await notifySettings()
    await page.getByRole('button', { name: 'Turn on' }).click()
    await page.getByText(/On: you will be notified/).waitFor({ timeout: 15_000 })
    const [p] = await pushers()
    assert.equal(p.kind, 'http')
    assert.equal(p.app_id, 'ovh.hbenali.tessera.web')
    assert.match(p.pushkey, /^[A-Za-z0-9_-]{86,88}$/)
    assert.equal(p.data.url, gatewayUrl())
    assert.equal(p.data.format, 'event_id_only')
    assert.equal(p.data.endpoint, ENDPOINT)
    assert.equal(p.data.events_only, true)
    assert.ok(p.data.auth)
    await page.reload()
    await page.getByRole('navigation', { name: 'Rooms' }).waitFor()
    await notifySettings()
    await page.getByText(/On: you will be notified/).waitFor({ timeout: 15_000 })
  })

  it('lists the devices with background notifications on, tells this browser apart, and removes another', async () => {
    const more = (key, name, endpoint, url) => api(data.alice.token, 'POST', '/_matrix/client/v3/pushers/set', {
      kind: 'http', app_id: 'ovh.hbenali.tessera.web', app_display_name: 'Tessera', device_display_name: name, pushkey: key, lang: 'en', append: true,
      data: { url, format: 'event_id_only', endpoint, auth: 'AAAAAAAAAAAAAAAAAAAAAA', events_only: true },
    })
    const k = (c) => c.repeat(87)
    // A registration from before devices were named says "Tessera in a browser"; opening Settings renames this browser's.
    const mine = (await pushers())[0]
    assert.match(mine.device_display_name, /^Tessera \(.+\)$/, 'a new registration is named after the browser')
    await api(data.alice.token, 'POST', '/_matrix/client/v3/pushers/set', { ...mine, device_display_name: 'Tessera in a browser', append: true })
    assert.equal((await pushers())[0].device_display_name, 'Tessera in a browser')
    await more(k('F'), 'Tessera (Firefox on Android)', 'https://updates.push.services.mozilla.com/wpush/v2/secretpart?token=hunter2', gatewayUrl())
    await more(k('G'), 'Tessera (Chrome on Windows)', 'https://fcm.googleapis.com/fcm/send/x', 'http://172.17.0.1:1/_matrix/push/v1/notify')
    // Another app's pusher on the same account is not Tessera's and must not be listed.
    await api(data.alice.token, 'POST', '/_matrix/client/v3/pushers/set', { kind: 'http', app_id: 'im.vector.app', app_display_name: 'Element', device_display_name: 'Element on a phone', pushkey: 'element-key', lang: 'en', append: true, data: { url: 'https://matrix.example/_matrix/push/v1/notify', format: 'event_id_only' } })
    await page.keyboard.press('Escape')
    await notifySettings()
    const list = page.getByRole('list', { name: 'Devices with background notifications on' })
    await list.waitFor()
    const items = list.getByRole('listitem')
    await page.waitForFunction(() => document.querySelectorAll('ul.devs li').length === 3, null, { timeout: 15_000 })
    assert.equal(await items.count(), 3)
    for (let i = 0; i < 40 && (await pushers()).find((p) => p.pushkey === mine.pushkey).device_display_name === 'Tessera in a browser'; i++) await new Promise((r) => setTimeout(r, 150))
    assert.match((await pushers()).find((p) => p.pushkey === mine.pushkey).device_display_name, /^Tessera \(.+\)$/, 'this browser renamed its own old registration')
    assert.match(await items.first().innerText(), /This browser/, 'this browser comes first')
    // The list, with this browser's tag and a flagged device, must meet contrast and the other accessibility rules in every theme.
    await page.addScriptTag({ content: axeSource })
    for (const theme of ['light', 'dark', 'sand', 'forest', 'ocean', 'midnight', 'contrast']) {
      const bad = await page.evaluate(async (t) => {
        document.documentElement.dataset.theme = t
        const r = await axe.run(document.querySelector('[role=dialog]'), { runOnly: ['wcag2a', 'wcag2aa'] })
        return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
      }, theme)
      assert.deepEqual(bad, [], `Devices list (${theme})`)
    }
    assert.equal(await items.first().getByRole('button', { name: /Remove/ }).count(), 0, 'this browser cannot be removed from the list, only turned off above')
    const text = await list.innerText()
    assert.match(text, /Tessera \(Firefox on Android\)[\s\S]*Mozilla \(Firefox\)/)
    assert.match(text, /Tessera \(Chrome on Windows\)[\s\S]*Google \(Chrome, Edge, Android\)/)
    assert.match(text, /different gateway/, 'a device set up for another gateway is flagged')
    assert.doesNotMatch(text, /Element/, 'another app is not listed')
    assert.doesNotMatch(text, /hunter2|secretpart/, 'the push address is never shown, only its service')
    // Removing another device asks first, then takes it off the account but leaves this browser's.
    await list.getByRole('button', { name: /Remove Tessera \(Firefox on Android\)/ }).click()
    assert.equal((await pushers()).length >= 4, true, 'nothing is removed by the first click')
    await list.getByRole('button', { name: 'Remove', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('ul.devs li').length === 2, null, { timeout: 15_000 })
    const left = (await pushers()).map((p) => p.pushkey)
    assert.ok(!left.includes(k('F')), 'the removed device is gone from the homeserver')
    assert.ok(left.includes(k('G')) && left.length >= 3, 'the others stay')
    assert.match(await items.first().innerText(), /This browser/)
    // Tidy up the extra pushers so later tests see only this browser's.
    for (const key of [k('G'), 'element-key']) await api(data.alice.token, 'POST', '/_matrix/client/v3/pushers/set', { kind: null, app_id: key === 'element-key' ? 'im.vector.app' : 'ovh.hbenali.tessera.web', pushkey: key })
  })

  it('stores the session for the worker only while push is on', async () => {
    const has = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('tessera-push', 1); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('session'); g.onsuccess = () => res(!!g.result?.accessToken) } }))
    assert.equal(await has(), true)
  })

  it('has the homeserver send events to the gateway', { skip: !process.env.PUSH_GATEWAY_TEST && 'set PUSH_GATEWAY_TEST=1 (Synapse needs ip_range_whitelist for the gateway)' }, async () => {
    received.length = 0
    const sent = await send(data.bob, data.room, { msgtype: 'm.text', body: 'ping the gateway' })
    for (let i = 0; i < 30 && !received.length; i++) await new Promise((r) => setTimeout(r, 500))
    assert.ok(received.length, 'the gateway was never called')
    const n = received.at(-1).notification
    assert.equal(n.event_id, sent.event_id)
    assert.equal(n.room_id, data.room)
    assert.equal(n.content, undefined, 'event_id_only must not carry the message text')
    assert.equal(n.devices[0].app_id, 'ovh.hbenali.tessera.web')
    assert.equal(n.devices[0].data.endpoint, ENDPOINT)
  })

  it('turns a push into a readable notification in the service worker', async () => {
    const sent = await send(data.bob, data.room, { msgtype: 'm.text', body: 'lunch at noon?' })
    // Nobody may be looking at the app, or the worker rightly shows nothing: close it and deliver from a blank page.
    await page.close()
    const blank = await ctx.newPage()
    const cdp = await ctx.newCDPSession(blank)
    const regs = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => regs.push(...e.registrations))
    await cdp.send('ServiceWorker.enable')
    await new Promise((r) => setTimeout(r, 500))
    const reg = regs.find((r) => r.scopeURL.startsWith(server.url))
    assert.ok(reg, 'no service worker registration found')
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: server.url, registrationId: reg.registrationId, data: JSON.stringify({ notification: { event_id: sent.event_id, room_id: data.room } }) })
    page = await ctx.newPage()
    await page.goto(server.url)
    const note = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready
      for (let i = 0; i < 50; i++) {
        const list = await r.getNotifications()
        if (list.length) return { title: list[0].title, body: list[0].body, data: list[0].data, tag: list[0].tag, icon: list[0].icon, badge: list[0].badge, actions: list[0].actions.map((a) => ({ action: a.action, title: a.title })) }
        await new Promise((res) => setTimeout(res, 200))
      }
      return { missing: true }
    })
    assert.ok(note && !note.missing, 'no notification was shown')
    assert.match(note.title, new RegExp(data.bob.name))
    assert.match(note.title, /e2e room/)
    assert.equal(note.body, 'lunch at noon?')
    assert.equal(note.data.room_id, data.room)
    // a browser shows only as many actions as it has room for (two on Android and often on desktop), so the most useful come first:
    // Reply, then the first quick reply (the defaults until the person changes them)
    assert.deepEqual(note.actions.slice(0, 2).map((a) => [a.action, a.title]), [['reply', 'Reply'], ['quick0', 'OK']], 'readable messages offer Reply and the first quick reply first')
    assert.ok(note.actions.length <= (await page.evaluate(() => Notification.maxActions || 2)), 'no more buttons than the browser can show')
    assert.deepEqual(note.data.quick, ['OK', 'Thanks', 'On my way'], 'the notification carries the quick replies, so a click needs no lookup')
    assert.match(note.icon, /^data:image\/png;base64,/, "the sender's avatar is the notification icon")
    // The small status-bar icon: Android uses only its transparency, so it must be a shape on a transparent background.
    // (The app icon is a mostly opaque tile, which Android would paint as a plain square.)
    assert.match(note.badge, /\/badge-96\.png$/, 'the notification uses the dedicated badge, not the app icon')
    await blank.goto(server.url) // same origin as the badge, so it can be fetched
    const shape = await blank.evaluate(async (url) => {
      const bmp = await createImageBitmap(await (await fetch(url)).blob())
      const c = new OffscreenCanvas(bmp.width, bmp.height); const x = c.getContext('2d'); x.drawImage(bmp, 0, 0)
      const a = (px, py) => x.getImageData(px, py, 1, 1).data[3]
      let opaque = 0, clear = 0
      const d = x.getImageData(0, 0, bmp.width, bmp.height).data
      for (let i = 3; i < d.length; i += 4) { if (d[i] > 200) opaque++; else if (d[i] < 20) clear++ }
      return { w: bmp.width, h: bmp.height, corner: a(1, 1), tile: a(26, 26), gap: a(Math.round(bmp.width / 2), 26), opaque: opaque / (d.length / 4), clear: clear / (d.length / 4) }
    }, note.badge)
    assert.ok(shape.w >= 72 && shape.w === shape.h, `the badge is ${shape.w}x${shape.h}`)
    assert.equal(shape.corner, 0, 'the corner is transparent')
    assert.equal(shape.tile, 255, 'the tiles are opaque')
    assert.ok(shape.gap < 40, 'the gap between the tiles is transparent, so the mark shows')
    assert.ok(shape.clear > 0.25 && shape.opaque > 0.3, `a shape on transparency, not a solid square (opaque ${shape.opaque.toFixed(2)}, clear ${shape.clear.toFixed(2)})`)
    await blank.close()
  })

  it('reads the flat payload that a real Sygnal sends, not only a nested one', async () => {
    // Sygnal's webpush pushkin puts event_id, room_id, user_id... at the top level of the push body, with no "notification" key.
    const sent = await send(data.bob, data.room, { msgtype: 'm.text', body: 'flat payload from Sygnal' })
    await page.close()
    const blank = await ctx.newPage()
    const cdp = await ctx.newCDPSession(blank)
    const regs = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => regs.push(...e.registrations))
    await cdp.send('ServiceWorker.enable')
    await new Promise((r) => setTimeout(r, 500))
    const reg = regs.find((r) => r.scopeURL.startsWith(server.url))
    assert.ok(reg, 'no service worker registration found')
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: server.url, registrationId: reg.registrationId, data: JSON.stringify({ event_id: sent.event_id, room_id: data.room, type: 'm.room.message', unread: 1 }) })
    page = await ctx.newPage()
    await page.goto(server.url)
    const note = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready
      for (let i = 0; i < 50; i++) {
        const list = await r.getNotifications()
        const hit = list.find((x) => x.body === 'flat payload from Sygnal')
        if (hit) return { title: hit.title, body: hit.body, actions: hit.actions.map((a) => a.action) }
        await new Promise((res) => setTimeout(res, 200))
      }
      return null
    })
    assert.ok(note, 'the flat payload gave no readable notification (generic "New message" at best)')
    assert.match(note.title, new RegExp(data.bob.name))
    assert.deepEqual(note.actions.slice(0, 2), ['reply', 'quick0'])
    await blank.close()
  })

  it('marks the message as read from the notification, with a private receipt', async () => {
    const sent = await send(data.bob, data.room, { msgtype: 'm.text', body: 'please mark me read' })
    await page.evaluate(async ([room, event]) => (await navigator.serviceWorker.ready).active.postMessage({ type: 'read', room_id: room, event_id: event }), [data.room, sent.event_id])
    // the unread count the server keeps for alice drops to nothing
    // Synapse keeps an identical initial sync's answer for a while, so each request differs (its timeout) to get a fresh one:
    // asking the same thing again read a stale count, and the test failed now and then in CI with the receipt in place.
    let n = 0
    const sync = (token) => api(token, 'GET', `/_matrix/client/v3/sync?timeout=${n++}`)
    const before = (await sync(data.alice.token)).rooms?.join?.[data.room]?.unread_notifications?.notification_count
    let count = before
    for (let i = 0; i < 30 && count !== 0; i++) {
      count = (await sync(data.alice.token)).rooms?.join?.[data.room]?.unread_notifications?.notification_count
      if (count !== 0) await new Promise((r) => setTimeout(r, 300))
    }
    assert.equal(count, 0, 'the unread count was not cleared')
    const seen = true
    const pub = await sync(data.bob.token)
    const shown = (pub.rooms?.join?.[data.room]?.ephemeral?.events ?? []).some((e) => e.type === 'm.receipt' && e.content?.[sent.event_id]?.['m.read']?.[data.alice.id])
    assert.equal(shown, false, 'nobody else sees that alice read it')
  })

  it('replies to the message from the notification, as a reply to it', async () => {
    const sent = await send(data.bob, data.room, { msgtype: 'm.text', body: 'can you answer from the notification?' })
    await page.evaluate(async ([room, event]) => (await navigator.serviceWorker.ready).active.postMessage({ type: 'reply', room_id: room, event_id: event, text: 'answered from the notification' }), [data.room, sent.event_id])
    let reply
    for (let i = 0; i < 30 && !reply; i++) {
      const m = await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=10`)
      reply = m.chunk.find((e) => e.sender === data.alice.id && e.content?.body === 'answered from the notification')
      if (!reply) await new Promise((r) => setTimeout(r, 300))
    }
    assert.ok(reply, 'the reply was not sent')
    assert.equal(reply.content['m.relates_to']?.['m.in_reply_to']?.event_id, sent.event_id, 'it is a reply to that message')
  })

  it('sends a quick reply from the notification as a reply to the message, and ignores a bad action', async () => {
    const sent = await send(data.bob, data.room, { msgtype: 'm.text', body: 'can I have a one-tap answer?' })
    const post = (m) => page.evaluate(async (msg) => (await navigator.serviceWorker.ready).active.postMessage(msg), m)
    // An action that is not a quick reply, or a number with no text behind it, sends nothing.
    await post({ type: 'quick', room_id: data.room, event_id: sent.event_id, action: 'reply', data: { quick: ['nope'] } })
    await post({ type: 'quick', room_id: data.room, event_id: sent.event_id, action: 'quick5', data: { quick: ['nope'] } })
    await post({ type: 'quick', room_id: data.room, event_id: sent.event_id, action: 'quick0', data: { quick: ['   '] } })
    await post({ type: 'quick', room_id: data.room, event_id: sent.event_id, action: 'quick1', data: { quick: ['OK', 'Thanks'] } })
    let reply
    for (let i = 0; i < 30 && !reply; i++) {
      const m = await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=10`)
      reply = m.chunk.find((e) => e.sender === data.alice.id && e.content?.body === 'Thanks')
      if (!reply) await new Promise((r) => setTimeout(r, 300))
    }
    assert.ok(reply, 'the quick reply was not sent')
    assert.equal(reply.content['m.relates_to']?.['m.in_reply_to']?.event_id, sent.event_id, 'it is a reply to that message')
    const mine = (await api(data.alice.token, 'GET', `/_matrix/client/v3/rooms/${enc(data.room)}/messages?dir=b&limit=10`)).chunk.filter((e) => e.sender === data.alice.id && e.content?.body === 'nope')
    assert.equal(mine.length, 0, 'a bad action sent nothing')
  })

  it('edits the quick replies in Settings, keeps them in the account, shows them as buttons, and can turn them off', async () => {
    const notificationFor = async (body) => {
      const sent = await send(data.bob, data.room, { msgtype: 'm.text', body })
      await page.close()
      const blank = await ctx.newPage()
      const cdp = await ctx.newCDPSession(blank)
      const regs = []
      cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => regs.push(...e.registrations))
      await cdp.send('ServiceWorker.enable')
      await new Promise((r) => setTimeout(r, 500))
      const reg = regs.find((r) => r.scopeURL.startsWith(server.url))
      await cdp.send('ServiceWorker.deliverPushMessage', { origin: server.url, registrationId: reg.registrationId, data: JSON.stringify({ notification: { event_id: sent.event_id, room_id: data.room } }) })
      page = await ctx.newPage()
      await page.goto(server.url)
      const note = await page.evaluate(async (b) => {
        const r = await navigator.serviceWorker.ready
        for (let i = 0; i < 40; i++) {
          const n = (await r.getNotifications()).find((x) => x.body === b)
          if (n) return { actions: n.actions.map((a) => ({ action: a.action, title: a.title })), data: n.data }
          await new Promise((res) => setTimeout(res, 200))
        }
        return null
      }, body)
      await blank.close()
      assert.ok(note, `no notification for "${body}"`)
      return note
    }
    const saved = async () => api(data.alice.token, 'GET', `/_matrix/client/v3/user/${enc(data.alice.id)}/account_data/ovh.hbenali.tessera.quick_replies`).catch(() => null)
    const dlg = () => page.getByRole('dialog', { name: 'Settings' })
    await page.getByRole('navigation', { name: 'Rooms' }).waitFor()
    await notifySettings()
    const input = (n) => dlg().getByLabel(`Quick reply ${n}`, { exact: true })
    assert.equal(await input(1).inputValue(), 'OK', 'the defaults to start with')
    assert.equal(await dlg().getByRole('button', { name: 'Save', exact: true }).isDisabled(), true, 'nothing to save yet')
    await input(1).fill('Yes')
    await input(2).fill('  No  ')
    await dlg().getByRole('button', { name: 'Remove Quick reply 3' }).click()
    await dlg().getByRole('button', { name: 'Save', exact: true }).click()
    for (let i = 0; i < 30 && !((await saved())?.replies?.[0] === 'Yes'); i++) await new Promise((r) => setTimeout(r, 200))
    assert.deepEqual((await saved()).replies, ['Yes', 'No'], 'saved in the account data, tidied')
    const note = await notificationFor('quick buttons please')
    assert.deepEqual(note.actions.slice(0, 2).map((a) => [a.action, a.title]), [['reply', 'Reply'], ['quick0', 'Yes']])
    assert.deepEqual(note.data.quick, ['Yes', 'No'])
    // Off: no replies left, so the buttons are Reply and Mark as read, as before.
    await page.getByRole('navigation', { name: 'Rooms' }).waitFor()
    await notifySettings()
    // The client gets the saved list through sync: wait for it, or the dialog still shows the defaults.
    for (let i = 0; i < 50 && (await input(1).inputValue()) !== 'Yes'; i++) await new Promise((r) => setTimeout(r, 200))
    assert.equal(await input(1).inputValue(), 'Yes', 'the dialog shows the saved replies')
    await dlg().getByRole('button', { name: 'Remove Quick reply 1' }).click()
    await dlg().getByRole('button', { name: 'Remove Quick reply 1' }).click()
    await dlg().getByRole('button', { name: 'Save', exact: true }).click()
    for (let i = 0; i < 30 && (await saved())?.replies?.length !== 0; i++) await new Promise((r) => setTimeout(r, 200))
    assert.deepEqual((await saved()).replies, [], 'an empty list is kept as off, not reset to the defaults')
    const off = await notificationFor('no quick buttons now')
    assert.deepEqual(off.actions.slice(0, 2).map((a) => a.action), ['reply', 'read'])
    assert.deepEqual(off.data.quick, [])
  })

  it('likes the message from the notification with the stored session', async () => {
    const sent = await send(data.bob, data.room, { msgtype: 'm.text', body: 'quick like please' })
    await page.evaluate(async ([room, event]) => (await navigator.serviceWorker.ready).active.postMessage({ type: 'like', room_id: room, event_id: event }), [data.room, sent.event_id])
    let mine
    for (let i = 0; i < 30 && !mine; i++) {
      const rel = await api(data.alice.token, 'GET', `/_matrix/client/v1/rooms/${enc(data.room)}/relations/${enc(sent.event_id)}/m.annotation`)
      mine = rel.chunk.find((e) => e.sender === data.alice.id && e.content['m.relates_to'].key === '👍')
      if (!mine) await new Promise((r) => setTimeout(r, 300))
    }
    assert.ok(mine, 'the reaction was not sent')
  })

  it('offers no Reply or Like for an event the worker cannot read, such as an encrypted one', async () => {
    const { room_id } = await api(data.bob.token, 'POST', '/_matrix/client/v3/createRoom', { name: 'secret', invite: [data.alice.id], preset: 'private_chat', initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }] })
    await api(data.alice.token, 'POST', `/_matrix/client/v3/join/${enc(room_id)}`, {})
    const sent = await api(data.bob.token, 'PUT', `/_matrix/client/v3/rooms/${enc(room_id)}/send/m.room.encrypted/enc1`, { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x', device_id: 'X', sender_key: 'Y', session_id: 'Z' })
    await ctx.pages()[0].close().catch(() => {})
    const blank = await ctx.newPage()
    const cdp = await ctx.newCDPSession(blank)
    const regs = []
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => regs.push(...e.registrations))
    await cdp.send('ServiceWorker.enable')
    await new Promise((r) => setTimeout(r, 500))
    const reg = regs.find((r) => r.scopeURL.startsWith(server.url))
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: server.url, registrationId: reg.registrationId, data: JSON.stringify({ notification: { event_id: sent.event_id, room_id } }) })
    page = await ctx.newPage()
    await page.goto(server.url)
    const note = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready
      for (let i = 0; i < 50; i++) {
        const list = (await r.getNotifications()).filter((n) => n.body === 'Encrypted message')
        if (list.length) return { body: list[0].body, actions: list[0].actions.map((a) => a.action) }
        await new Promise((res) => setTimeout(res, 200))
      }
      return { missing: (await r.getNotifications()).map((n) => `${n.tag}: ${n.title} / ${n.body}`) }
    })
    assert.ok(note && !note.missing, `no notification for the encrypted event; the notifications that exist: ${JSON.stringify(note?.missing)}`)
    assert.deepEqual(note.actions, ['read'], 'an encrypted message can be marked read but not replied to or liked: the worker cannot encrypt')
    await blank.close()
  })

  it('opens the room when the worker asks the window to', async () => {
    await page.getByRole('navigation', { name: 'Rooms' }).waitFor({ timeout: 30_000 })
    await page.evaluate((room) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open', hash: `#/room/${encodeURIComponent(room)}` } })), data.room)
    await page.getByRole('combobox', { name: 'Message' }).waitFor({ timeout: 15_000 })
    assert.equal(await page.locator('main header h1').innerText(), 'e2e room')
  })

  it('ignores a message that is not a room link', async () => {
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open', hash: 'javascript:alert(1)' } })))
    assert.match(await page.evaluate(() => location.hash), /^#\/room\//)
  })

  it('removes the pusher, the subscription and the stored session when turned off', async () => {
    await notifySettings()
    await page.getByRole('button', { name: 'Turn off' }).click()
    await page.getByText('Off.', { exact: true }).waitFor({ timeout: 15_000 })
    assert.deepEqual(await pushers(), [])
    assert.equal(await page.evaluate(() => localStorage.getItem('fakeSub')), null)
    const has = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('tessera-push', 1); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('session'); g.onsuccess = () => res(!!g.result) } }))
    assert.equal(has, false)
  })
})
