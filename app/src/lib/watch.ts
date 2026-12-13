// Keeping an eye on the saved accounts that are not the open one, so they still count unread messages and notify.
// SDK-free and deliberately not /sync: a second sync on the same device would take its to-device messages (the room
// keys of encrypted rooms) away from the account's real session. /notifications and /joined_rooms read without consuming.
import type { Account } from './accounts'
import { refreshAccount, type OidcTokens } from './oidc'

export interface Notif {
  room: string
  event: string
  sender: string
  type: string
  ts: number
  read: boolean
  highlight: boolean
  /** The plain text of an unencrypted message; undefined for anything else. */
  body?: string
  encrypted: boolean
  invite: boolean
}

export interface Unread {
  /** Unread notifications, capped by what one page of /notifications holds. */
  count: number
  highlights: number
  /** Rooms with something unread, and how much. */
  rooms: Record<string, number>
  /** More unread than one page shows. */
  more: boolean
}

const PAGE = 50
const str = (v: unknown, max = 300): string | undefined => (typeof v === 'string' && v.length <= max ? v : undefined)

/** Read /notifications, which comes from another server: anything malformed is dropped, and sizes are bounded. */
export function readNotifications(json: unknown): Notif[] {
  const list = (json as { notifications?: unknown })?.notifications
  if (!Array.isArray(list)) return []
  const out: Notif[] = []
  for (const n of list.slice(0, PAGE)) {
    const x = n as Record<string, unknown>
    const ev = (x?.event ?? {}) as Record<string, unknown>
    const room = str(x?.room_id)
    const event = str(ev.event_id)
    const sender = str(ev.sender)
    const type = str(ev.type, 100)
    if (!room || !event || !sender || !type) continue
    const content = (ev.content && typeof ev.content === 'object' ? ev.content : {}) as Record<string, unknown>
    const actions = Array.isArray(x.actions) ? x.actions : []
    const highlight = actions.some((a) => (a as { set_tweak?: string; value?: unknown })?.set_tweak === 'highlight' && (a as { value?: unknown }).value !== false)
    const body = type === 'm.room.message' && typeof content.body === 'string' ? content.body.slice(0, 1000) : undefined
    out.push({
      room, event, sender, type,
      ts: typeof x.ts === 'number' ? x.ts : typeof ev.origin_server_ts === 'number' ? ev.origin_server_ts : 0,
      read: x.read === true,
      highlight,
      body,
      encrypted: type === 'm.room.encrypted',
      invite: type === 'm.room.member' && content.membership === 'invite',
    })
  }
  return out
}

export function countUnread(list: readonly Notif[]): Unread {
  const rooms: Record<string, number> = {}
  let count = 0
  let highlights = 0
  for (const n of list) {
    if (n.read) continue
    count++
    if (n.highlight) highlights++
    rooms[n.room] = (rooms[n.room] ?? 0) + 1
  }
  return { count, highlights, rooms, more: list.length >= PAGE && count >= PAGE }
}

/** What is new since the last look: unread, not seen before, and not on the first look (that is history, not news). */
export function freshOnes(seen: ReadonlySet<string> | null, list: readonly Notif[], me: string): Notif[] {
  if (!seen) return []
  return list.filter((n) => !n.read && !seen.has(n.event) && n.sender !== me)
}

export interface WatchHooks {
  update(u: Unread): void
  fresh(n: Notif[]): void
  /** The server says this session is gone (signed out elsewhere, or its token revoked). */
  ended(): void
  /** An OpenID Connect account's tokens were renewed: save them, the old refresh token is spent. */
  renewed?(a: Account): void
  /** What is saved for this account now: another tab may have renewed it since this watcher took its copy. */
  stored?(): Account | undefined
}

type Fetch = typeof fetch

/** Looks at one account every so often, until stopped. */
export class Watcher {
  private seen: Set<string> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private stopped = false
  private joinedAt = 0
  private joinedRooms: Promise<Set<string>> | null = null
  private names = new Map<string, Promise<string | undefined>>()

  account: Account
  private renewing: Promise<boolean> | null = null

  constructor(account: Account, private hooks: WatchHooks, private every = 20_000, private fetcher: Fetch = (...a) => fetch(...a), private refresher: (a: { tokenEndpoint?: string; clientId: string; refreshToken: string }) => Promise<OidcTokens> = refreshAccount) {
    this.account = account
  }

  /**
   * Renew an OpenID Connect account's short-lived access token (one renewal at a time: the provider rotates the refresh
   * token, so a second use of the old one would sign the account out). False when there is nothing to renew with, the
   * provider refused (the session is over), or it could not be reached (then the answer is a throw, to look again later).
   */
  private renew(): Promise<boolean> {
    if (!this.account.clientId || !this.account.refreshToken) return Promise.resolve(false)
    this.renewing ??= this.locked(() => this.renewNow())
      .finally(() => { this.renewing = null })
    return this.renewing
  }

  /** One renewal at a time across tabs too, where the browser can say so: the provider rotates refresh tokens. */
  private locked<T>(run: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    return locks ? locks.request('tessera-renew-' + this.account.userId, run) : run()
  }

  /** Take what another tab saved, if its tokens are newer than this watcher's copy. */
  private adoptStored(): boolean {
    const s = this.hooks.stored?.()
    if (!s || !s.refreshToken || s.refreshToken === this.account.refreshToken) return false
    this.account = s
    return true
  }

  private async renewNow(): Promise<boolean> {
    if (this.adoptStored()) return true // another tab already renewed: its token is the one to use
    const a = this.account
    try {
      const t = await this.refresher({ tokenEndpoint: a.tokenEndpoint, clientId: a.clientId!, refreshToken: a.refreshToken! })
      this.account = { ...a, accessToken: t.accessToken, refreshToken: t.refreshToken ?? a.refreshToken, expiresAt: t.expiresAt }
      this.hooks.renewed?.(this.account) // even when stopped meanwhile: the old refresh token is spent, the new one must be kept
      return true
    } catch (e) {
      const status = (e as { status?: number })?.status
      if (status !== 400 && status !== 401) throw e // unreachable: look again later
      // refused: the token was spent. Unless another tab spent it for a newer one, the session is over.
      return this.adoptStored()
    }
  }

  /** A renewal is under way (checked without waiting, so that a switch with none does not yield). */
  get renewalPending(): boolean { return this.renewing !== null }

  /** Resolves when a renewal under way has finished (and saved its tokens). */
  settled(): Promise<void> {
    return (this.renewing ?? Promise.resolve(false)).then(() => {}, () => {})
  }

  start() {
    this.stopped = false
    void this.tick()
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  /** Look now instead of at the next tick (the window came back into view, the network returned). */
  poke() {
    if (this.stopped) return
    // a look already under way: one more right after it, never a second loop beside it
    if (this.running) { this.again = true; return }
    clearTimeout(this.timer)
    void this.tick()
  }
  private running = false
  private again = false

  private async get(path: string, renewed = false): Promise<unknown> {
    const res = await this.fetcher(this.account.baseUrl.replace(/\/+$/, '') + path, { headers: { Authorization: `Bearer ${this.account.accessToken}` }, cache: 'no-store' })
    const json = await res.json().catch(() => ({}))
    if (this.stopped) throw new Error('stopped') // a late answer for a watcher already let go says nothing
    const unknownToken = res.status === 401 && (json as { errcode?: string }).errcode === 'M_UNKNOWN_TOKEN'
    // an OpenID Connect access token expires after minutes: that is a renewal, not the end of the session
    if (unknownToken && !renewed && this.account.refreshToken && (await this.renew())) return this.get(path, true)
    if (unknownToken && !(json as { soft_logout?: boolean }).soft_logout) {
      this.stop()
      this.hooks.ended()
      throw new Error('signed out')
    }
    if (!res.ok) throw new Error(`${res.status}`)
    return json
  }

  private async tick() {
    this.running = true
    let wait = this.every
    try {
      const list = readNotifications(await this.get(`/_matrix/client/v3/notifications?limit=${PAGE}`))
      if (this.stopped) return
      const fresh = freshOnes(this.seen, list, this.account.userId)
      this.seen = new Set([...(this.seen ?? []), ...list.map((n) => n.event)])
      if (this.seen.size > 2000) this.seen = new Set(list.map((n) => n.event))
      this.hooks.update(countUnread(list))
      if (fresh.length) this.hooks.fresh(fresh)
    } catch {
      wait = this.every * 3 // offline or the server is struggling: look again later
    }
    this.running = false
    if (this.again) { this.again = false; wait = 0 }
    if (!this.stopped) this.timer = setTimeout(() => void this.tick(), wait)
  }

  /** The rooms this account is in, kept for a minute. */
  joined(): Promise<Set<string>> {
    if (!this.joinedRooms || Date.now() - this.joinedAt > 60_000) {
      this.joinedAt = Date.now()
      this.joinedRooms = this.get('/_matrix/client/v3/joined_rooms')
        .then((j) => new Set(Array.isArray((j as { joined_rooms?: unknown }).joined_rooms) ? ((j as { joined_rooms: unknown[] }).joined_rooms.filter((x) => typeof x === 'string') as string[]) : []))
        .catch(() => { this.joinedRooms = null; return new Set<string>() })
    }
    return this.joinedRooms
  }

  /** A room's name, for a notification title; undefined when it has none (a direct chat) or it cannot be read. */
  roomName(room: string): Promise<string | undefined> {
    let p = this.names.get(room)
    if (!p) {
      p = this.get(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.name/`)
        .then((j) => str((j as { name?: unknown }).name, 200)?.trim() || undefined)
        .catch(() => undefined)
      this.names.set(room, p)
    }
    return p
  }
}
