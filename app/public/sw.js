// Minimal offline shell. Only same-origin GETs are cached; homeserver traffic
// (a different origin) and anything with credentials never touches the cache.
// The build fills this in (see precache.ts): everything the app needs to start with no network. In dev it stays empty.
const PRECACHE = { core: [], large: [], version: 'dev' }; // @precache
const CACHE = `tessera-shell-${PRECACHE.version}`

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.core.length ? PRECACHE.core : ['/', '/icon.svg', '/manifest.webmanifest', '/badge-96.png'])).then(() => self.skipWaiting()))
})

// The big files (the encryption module) are fetched after install, when the page asks, so installing stays quick.
async function warm() {
  const c = await caches.open(CACHE)
  await Promise.allSettled(PRECACHE.large.map(async (u) => { if (!(await c.match(u))) await c.add(u) }))
}

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  )
})

// ---- Share target: text, links and files sent to Tessera from another app's share sheet --------------------------------------
// The files arrive in a POST. The worker keeps them in IndexedDB (the page cannot receive a POST), then sends the person to the
// app with the text in the address; the app takes the files out when a room is chosen. The limits match share.ts.
const MAX_FILES = 10
const MAX_FILE_BYTES = 100 * 1024 * 1024
async function receiveShare(req) {
  let form
  try { form = await req.formData() } catch { return Response.redirect('/', 303) }
  const q = new URLSearchParams({ share: '1' })
  for (const k of ['title', 'text', 'url']) { const v = form.get(k); if (typeof v === 'string' && v.trim()) q.set(k, v.slice(0, 4000)) }
  const files = form.getAll('files').filter((f) => typeof f !== 'string' && f.size > 0 && f.size <= MAX_FILE_BYTES).slice(0, MAX_FILES)
  if (files.length) {
    await new Promise((resolve) => {
      const r = indexedDB.open('tessera-share', 1)
      r.onupgradeneeded = () => r.result.createObjectStore('files', { autoIncrement: true })
      r.onerror = () => resolve()
      r.onsuccess = () => {
        const tx = r.result.transaction('files', 'readwrite')
        const st = tx.objectStore('files')
        st.clear() // a new share replaces one that was never used
        for (const f of files) st.add({ name: f.name, type: f.type, blob: f })
        tx.oncomplete = () => { r.result.close(); resolve() }
        tx.onerror = () => resolve()
      }
    })
    q.set('files', String(files.length))
  }
  return Response.redirect('/?' + q.toString(), 303)
}

// ---- Video streaming ------------------------------------------------------------------------------------------------
// Media needs the access token, which a <video src> cannot send, so a video used to be downloaded whole before it played.
// Instead the page opens a stream here: a random id for one media download URL. The player asks for /stream/<id> with its
// byte ranges, and the worker asks the homeserver with the token and the same range, passing the answer through as it
// comes. Streams live in this worker's memory only (never stored), expire, and can only point at a media download.
// Encrypted videos are not streamed: they must be checked against their hash and decrypted whole.
const streams = new Map()
const STREAM_LIFE = 6 * 3600_000
const MEDIA_DOWNLOAD = /^\/_matrix\/(client\/v1\/media|media\/v3)\/download\/[^/?#]+\/[^/?#]+$/
function openStream(d) {
  let url
  try { url = new URL(d.url) } catch { return false }
  if (!/^[0-9a-f-]{36}$/.test(String(d.id)) || !/^https?:$/.test(url.protocol) || url.username || url.password || !MEDIA_DOWNLOAD.test(url.pathname)) return false
  if (typeof d.token !== 'string' || !d.token || d.token.length > 4096) return false
  const now = Date.now()
  for (const [k, s] of streams) if (s.until < now) streams.delete(k)
  while (streams.size >= 32) streams.delete(streams.keys().next().value)
  const type = typeof d.mimetype === 'string' && /^video\/[\w.+-]{1,60}$/.test(d.mimetype) ? d.mimetype : ''
  streams.set(d.id, { url: url.href, token: d.token, type, until: now + STREAM_LIFE })
  return true
}
async function serveStream(req, id) {
  const s = streams.get(id)
  if (!s || s.until < Date.now()) return new Response(null, { status: 404 })
  const headers = { Authorization: `Bearer ${s.token}` }
  const range = req.headers.get('range')
  if (range && /^bytes=\d*-\d*$/.test(range)) headers.Range = range
  let res
  try { res = await fetch(s.url, { headers, cache: 'no-store', credentials: 'omit', redirect: 'error' }) } catch { return new Response(null, { status: 502 }) }
  if (!res.ok) return new Response(null, { status: res.status === 404 ? 404 : 502 })
  // Only what a player needs: no cookies, no policies or names from the homeserver.
  const out = new Headers({ 'Content-Type': s.type || res.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  for (const h of ['content-length', 'content-range', 'accept-ranges']) { const v = res.headers.get(h); if (v) out.set(h, v) }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-target') {
    e.respondWith(receiveShare(req))
    return
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return
  const stream = /^\/stream\/([0-9a-f-]{36})$/.exec(url.pathname)
  if (stream) {
    e.respondWith(serveStream(req, stream[1]))
    return
  }
  if (req.mode === 'navigate') {
    // Network first so a new deploy shows up; fall back to the cached shell offline.
    e.respondWith(fetch(req).catch(() => caches.match('/', { ignoreSearch: true })))
    return
  }
  // Hashed build assets never change: cache first. `ignoreVary` matters: module scripts are fetched with an Origin header and a
  // server that answers "Vary: Origin" would otherwise make every cached copy a miss, which is a blank page offline.
  if (url.pathname.startsWith('/assets/') || PRECACHE.core.includes(url.pathname)) {
    e.respondWith(
      caches.match(req, { ignoreVary: true }).then((hit) => hit ?? fetch(req).then((res) => {
        if (res.ok && url.pathname.startsWith('/assets/')) caches.open(CACHE).then((c) => c.put(req, res.clone()))
        return res
      })),
    )
  }
})

// ---- Web Push -------------------------------------------------------------------------------------------------
// The homeserver sends only an event id through the push gateway. If background notifications are on, the app has
// stored the session in IndexedDB (and removes it when they are turned off), so the text is fetched here, straight
// from the homeserver. Encrypted rooms cannot be read in a worker and show a generic message.
const storedSession = () => stored('session')
// Each account that turned background notifications on in this browser keeps its own session, and a push names its
// account (the pusher's default_payload carries user_id): the text is fetched, and Reply, Like and Mark as read are
// done, as that account and never as another one that happens to be open. A push that names an account with no session
// here gets the generic text and no buttons.
async function sessionFor(userId) {
  if (typeof userId !== 'string' || !userId) return storedSession()
  const own = await stored('session:' + userId)
  if (own) return own
  const last = await storedSession() // stored before sessions were kept per account
  return last?.userId === userId ? last : null
}
function stored(key) {
  return new Promise((resolve) => {
    const r = indexedDB.open('tessera-push', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('kv')
    r.onerror = () => resolve(null)
    r.onsuccess = () => {
      try {
        const get = r.result.transaction('kv').objectStore('kv').get(key)
        get.onsuccess = () => resolve(get.result ?? null)
        get.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    }
  })
}

const enc = encodeURIComponent
async function matrix(s, path) {
  const res = await fetch(`${s.baseUrl}/_matrix/client/v3${path}`, { headers: { Authorization: `Bearer ${s.accessToken}` } })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

// A quick reaction from the notification itself. Only readable (unencrypted) events offer it: a worker cannot
// encrypt, and a reaction sent in the clear into an encrypted room would be refused or leak that it exists.
async function likeEvent(roomId, eventId, userId) {
  const s = await sessionFor(userId)
  if (!s) throw new Error('no session')
  const txn = `tessera-like-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const res = await fetch(`${s.baseUrl}/_matrix/client/v3/rooms/${enc(roomId)}/send/m.reaction/${txn}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${s.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ 'm.relates_to': { rel_type: 'm.annotation', event_id: eventId, key: '👍' } }),
  })
  if (!res.ok) throw new Error(String(res.status))
}

// Reply from the notification: a quote-reply to the message, in a readable room only (the worker cannot encrypt).
async function replyEvent(roomId, eventId, text, userId) {
  const s = await sessionFor(userId)
  const body = String(text ?? '').trim().slice(0, 4000)
  if (!s || !body) throw new Error('nothing to send')
  const txn = `tessera-reply-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const content = { msgtype: 'm.text', body }
  if (eventId) content['m.relates_to'] = { 'm.in_reply_to': { event_id: eventId } }
  const res = await fetch(`${s.baseUrl}/_matrix/client/v3/rooms/${enc(roomId)}/send/m.room.message/${txn}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${s.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(content),
  })
  if (!res.ok) throw new Error(String(res.status))
}

// Mark as read from the notification. A private receipt: it clears the unread count on every device without telling anyone
// you have read it (which also matches "read quietly"). It works for encrypted rooms too, since it needs only the event id.
async function readEvent(roomId, eventId, userId) {
  const s = await sessionFor(userId)
  if (!s) throw new Error('no session')
  const res = await fetch(`${s.baseUrl}/_matrix/client/v3/rooms/${enc(roomId)}/receipt/m.read.private/${enc(eventId)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.accessToken}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!res.ok) throw new Error(String(res.status))
}

self.addEventListener('message', (e) => {
  // Only this app's own pages may ask the worker to act with the stored session.
  if (e.origin !== self.location.origin) return
  const d = e.data
  if (d?.type === 'warm') e.waitUntil(warm().catch(() => {}))
  if (d?.type === 'stream') e.ports[0]?.postMessage(openStream(d) ? 'ok' : 'refused')
  if (d?.type === 'stream-end' && typeof d.id === 'string') streams.delete(d.id)
  if (d?.type === 'stream-clear') streams.clear()
  // An OpenID Connect access token lasts minutes: when the page renews it, the streams that carry the old one follow.
  if (d?.type === 'stream-token' && typeof d.from === 'string' && typeof d.to === 'string' && d.to && d.to.length <= 4096) for (const s of streams.values()) if (s.token === d.from) s.token = d.to
  const who = typeof d?.user_id === 'string' ? d.user_id : undefined
  if (d?.type === 'read' && typeof d.room_id === 'string' && typeof d.event_id === 'string') e.waitUntil(readEvent(d.room_id, d.event_id, who).catch(() => {}))
  if (d?.type === 'reply' && typeof d.room_id === 'string' && typeof d.text === 'string') e.waitUntil(replyEvent(d.room_id, typeof d.event_id === 'string' ? d.event_id : undefined, d.text, who).catch(() => {}))
  if (d?.type === 'quick' && typeof d.room_id === 'string' && typeof d.event_id === 'string') e.waitUntil(replyEvent(d.room_id, d.event_id, quickTextOf(d.data, d.action), who).catch(() => {}))
  if (d?.type === 'like' && typeof d.room_id === 'string' && typeof d.event_id === 'string') e.waitUntil(likeEvent(d.room_id, d.event_id, who).catch(() => {}))
})

// ---- The notification picture -------------------------------------------------------------------------------------------
// A group room: the room's picture as the main tile with the sender as a small round badge in the corner. A direct chat:
// the sender's picture alone, since room and sender are the same person. Pictures need the access token on current servers
// (a bare icon URL cannot carry it), so the worker fetches them and draws the combination itself; with no picture a
// coloured tile with initials is drawn, in the same palette as the app. Any failure just means the app icon.
const TONES = ['#f08a72', '#efc352', '#52c2b2', '#8f9dff', '#f093b9', '#9fd16f']
const toneOf = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 997; return TONES[h % 6] }
const initialsOf = (n) => n.replace(/^[#@!]/, '').trim().slice(0, 2).toUpperCase() || '?'

async function mediaBitmap(s, mxc, size) {
  const m = /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(mxc ?? '')
  if (!m) return null
  const q = `${enc(m[1])}/${enc(m[2])}?width=${size}&height=${size}&method=crop`
  for (const path of [`/_matrix/client/v1/media/thumbnail/${q}`, `/_matrix/media/v3/thumbnail/${q}`]) {
    try {
      const res = await fetch(s.baseUrl + path, { headers: { Authorization: `Bearer ${s.accessToken}` } })
      if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) continue
      const blob = await res.blob()
      if (blob.size > 400_000) return null
      return await createImageBitmap(blob)
    } catch {
      /* try the next endpoint */
    }
  }
  return null
}

/** Draw a picture, or a coloured tile with initials, into a square or a circle. */
function drawTile(g, x, y, size, round, label, bitmap) {
  g.save()
  g.beginPath()
  if (round) g.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2)
  else g.roundRect(x, y, size, size, size * 0.23)
  g.clip()
  if (bitmap) {
    const side = Math.min(bitmap.width, bitmap.height) // centre-crop to a square
    g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, x, y, size, size)
  } else {
    g.fillStyle = toneOf(label)
    g.fillRect(x, y, size, size)
    g.fillStyle = '#12141a'
    g.font = `700 ${Math.round(size * 0.4)}px system-ui, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(initialsOf(label), x + size / 2, y + size / 2 + size * 0.02)
  }
  g.restore()
}

async function composeIcon(room, sender) {
  const S = 192
  const c = new OffscreenCanvas(S, S)
  const g = c.getContext('2d')
  if (!room) {
    drawTile(g, 0, 0, S, false, sender.name, sender.bitmap)
  } else {
    drawTile(g, 0, 0, S, false, room.name, room.bitmap)
    const d = 92
    const x = S - d - 2
    const y = S - d - 2
    g.fillStyle = '#ffffff' // a ring that separates the badge from the picture behind it
    g.beginPath()
    g.arc(x + d / 2, y + d / 2, d / 2 + 7, 0, Math.PI * 2)
    g.fill()
    drawTile(g, x, y, d, true, sender.name, sender.bitmap)
  }
  const blob = await c.convertToBlob({ type: 'image/png' })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:image/png;base64,${btoa(bin)}`
}

async function describePush(n) {
  const s = n.event_id && n.room_id ? await sessionFor(n.user_id) : null
  if (!s) return { title: 'Tessera', body: 'New message', canLike: false, canRead: false }
  const [event, room, roomAvatar, members] = await Promise.all([
    matrix(s, `/rooms/${enc(n.room_id)}/event/${enc(n.event_id)}`).catch(() => null),
    matrix(s, `/rooms/${enc(n.room_id)}/state/m.room.name`).catch(() => null),
    matrix(s, `/rooms/${enc(n.room_id)}/state/m.room.avatar`).catch(() => null),
    matrix(s, `/rooms/${enc(n.room_id)}/joined_members`).catch(() => null),
  ])
  if (!event) return { title: 'Tessera', body: 'New message', canLike: false, canRead: false }
  const profile = await matrix(s, `/profile/${enc(event.sender)}`).catch(() => null)
  const who = profile?.displayname || event.sender
  const c = event.content ?? {}
  const body =
    event.type === 'm.room.encrypted' ? 'Encrypted message'
    : c.msgtype === 'm.image' ? 'Sent a photo'
    : c.msgtype === 'm.file' ? 'Sent a file'
    : typeof c.body === 'string' ? c.body.slice(0, 160)
    : 'New message'
  let icon = null
  try {
    // An unnamed room of two people or fewer is a direct chat: the sender's picture alone. Any named room, or a bigger one,
    // gets the room's picture with the sender as a badge.
    const direct = !room?.name && (members ? Object.keys(members.joined ?? {}).length <= 2 : true)
    const sender = { name: who, bitmap: await mediaBitmap(s, profile?.avatar_url, direct ? 192 : 96) }
    const group = direct ? null : { name: room?.name || 'Room', bitmap: await mediaBitmap(s, roomAvatar?.url, 192) }
    icon = await composeIcon(group, sender)
  } catch {
    icon = null // the app icon is used instead
  }
  return { title: room?.name ? `${who} in ${room.name}` : who, body, canLike: event.type === 'm.room.message', canRead: true, icon }
}

// Quiet hours (a copy of inSchedule in src/lib/dnd.ts: keep them in step). A browser requires every push to show a
// notification, so during do-not-disturb the worker cannot hide it; it shows it silently, without sound or vibration.
function inSchedule(s, when) {
  const mins = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN }
  if (!s || !s.enabled || !Array.isArray(s.days) || !s.days.length) return false
  const from = mins(s.from), to = mins(s.to)
  if (Number.isNaN(from) || Number.isNaN(to)) return false
  const now = when.getHours() * 60 + when.getMinutes()
  const today = when.getDay(), yesterday = (today + 6) % 7
  if (from === to) return s.days.includes(today)
  if (from < to) return s.days.includes(today) && now >= from && now < to
  return (s.days.includes(today) && now >= from) || (s.days.includes(yesterday) && now < to)
}
async function quietNow() {
  const d = await stored('dnd')
  if (!d) return false
  const manual = d.manualUntil === null || (typeof d.manualUntil === 'number' && d.manualUntil > Date.now())
  return manual || inSchedule(d.schedule, new Date())
}

// Quick replies: one-tap buttons that send a short text as a reply (a copy of the rules in src/lib/quickreplies.ts: keep them
// in step). Not stored yet means the defaults; a stored empty list means the person turned them off.
const DEFAULT_QUICK = ['OK', 'Thanks', 'On my way']
async function quickList() {
  const q = await stored('quick')
  if (!Array.isArray(q)) return DEFAULT_QUICK
  return q.filter((x) => typeof x === 'string' && x.trim() && x.length <= 40).slice(0, 3)
}
// The text behind a "quick1" style action, from the replies the notification itself carries.
const quickTextOf = (data, action) => {
  const m = /^quick(\d)$/.exec(String(action ?? ''))
  const t = m && Array.isArray(data?.quick) ? data.quick[Number(m[1])] : ''
  return typeof t === 'string' ? t.trim() : ''
}

self.addEventListener('push', (e) => {
  e.waitUntil(
    (async () => {
      let n = {}
      try {
        // Sygnal (the usual gateway) sends the fields flat ({event_id, room_id, ...}); some gateways nest them under "notification".
        const j = e.data?.json()
        n = j?.notification ?? j ?? {}
      } catch {
        /* not JSON: show the generic text below */
      }
      // The window the person is looking at already shows the message.
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (wins.some((w) => w.visibilityState === 'visible' && w.focused)) return
      const [{ title, body, canLike, canRead, icon }, quiet] = await Promise.all([describePush(n), quietNow()])
      // A browser shows only as many buttons as it has room for (two on Android and often on desktop), so they are chosen in
      // order of use: Reply, the first quick reply, Mark as read, Like, then the other quick replies.
      const quick = canLike ? await quickList().catch(() => []) : []
      const max = Math.max(1, Number(typeof Notification !== 'undefined' ? Notification.maxActions : 0) || 2)
      const buttons = [
        ...(canLike ? [{ action: 'reply', type: 'text', title: 'Reply', placeholder: 'Write a reply…' }] : []),
        ...(quick[0] ? [{ action: 'quick0', title: quick[0] }] : []),
        ...(canRead && n.room_id && n.event_id ? [{ action: 'read', title: 'Mark as read' }] : []),
        ...(canLike ? [{ action: 'like', title: '👍 Like' }] : []),
        ...quick.slice(1).map((t, i) => ({ action: `quick${i + 1}`, title: t })),
      ].slice(0, max)
      await self.registration.showNotification(title, {
        body,
        icon: icon || '/icon-192.png',
        // The small status-bar icon: Android uses only its transparency, so it must be a shape on a transparent background, not the app icon.
        badge: '/badge-96.png',
        tag: n.room_id || 'tessera',
        renotify: !quiet,
        silent: quiet,
        data: { room_id: n.room_id, event_id: n.event_id, user_id: typeof n.user_id === 'string' ? n.user_id : undefined, quick },
        actions: buttons,
      })
    })(),
  )
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const { room_id: room, event_id: event, user_id: who } = e.notification.data ?? {}
  const hash = room ? `#/room/${enc(room)}${event ? '/' + enc(event) : ''}` : ''
  e.waitUntil(
    (async () => {
      if (e.action === 'read' && room && event) {
        try {
          await readEvent(room, event, who)
          return
        } catch {
          /* could not mark it: open the room so the person can */
        }
      }
      if (e.action === 'reply' && room && typeof e.reply === 'string' && e.reply.trim()) {
        try {
          await replyEvent(room, event, e.reply, who)
          return
        } catch {
          /* could not send: open the room, the person can write it there */
        }
      }
      if (/^quick\d$/.test(e.action) && room && event) {
        const text = quickTextOf(e.notification.data, e.action)
        if (text) {
          try {
            await replyEvent(room, event, text, who)
            return
          } catch {
            /* could not send: open the room, the person can answer there */
          }
        }
      }
      if (e.action === 'like' && room && event) {
        try {
          await likeEvent(room, event, who)
          return // done without opening anything
        } catch {
          /* could not react: open the room so the person can */
        }
      }
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const win = wins.find((w) => w.visibilityState === 'visible') ?? wins[0]
      if (win) {
        // Tell the open window to show the room instead of reloading it.
        win.postMessage({ type: 'open', hash })
        await win.focus()
      } else {
        await self.clients.openWindow('/' + hash)
      }
    })(),
  )
})
