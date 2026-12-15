import { buildTree, MAX_DEPTH, MAX_ROWS, type TreeRow } from './spacetree'
import { t } from './i18n.svelte'
import { allDrafts, clearDrafts, forgetDrafts, setDraft, setDraftOwner } from './drafts'
import { describe as describePreview, isPreviewable, previewLine, sortRooms, stripReplyFallback, type PreviewKind, type RoomOrder } from './roompreview'
import { inviteTarget } from './commands'
import { safeFileName } from './files'
import { mentionPills, mentionsUser, plainMentions, type MentionPill } from './mentions'
import { foreignHtml, plainMarkdown, richContent, spoilerContent, spoilerSource } from './markdown'
import { blurhashSize } from './blurhash'
import { imageInfo, videoInfo } from './mediainfo'
import { parseSaved, SAVED_TYPE, toggleSaved, type Saved } from './saved'
import { parsePack, limitPacks, ROOM_PACK_TYPE, shortcodeFor, stickerContent, USER_PACK_TYPE, withSticker, type Sticker, type StickerPack } from './stickers'
import { GIF_KEY, giphyUrl, readGifPrefs } from './gif'
import { delayFor, FEATURE as DELAYED_EVENTS, parseScheduled, remember, type Scheduled } from './scheduled'
import { dueReminders, parseReminders, REMINDERS_TYPE, setReminder, type Reminder } from './reminders'
import { newSince, type NewSince } from './newsince'
import { toggled } from './pins'
import type { Device } from './devices'
import { keywordActions, keywordRuleId, normalizeKeyword, readKeywords } from './keywords'
import { rank, splitServer, toPublicRoom, type PublicRoom } from './directory'
import { firstUnread } from './jump'
import { calls } from './calls.svelte'
import { parseMatrixLink, parseMatrixToHash, type MatrixLink } from './matrixuri'
import { Watcher, type Notif } from './watch'
import { ui } from './ui.svelte'
import { activityTs, memberNotice } from './membership'
import { mergeRoomTheme, parseRoomTheme, type Layout, type RoomTheme } from './layout'
import { clearSnapshot, writeSnapshot } from './snapshot'
import { shareContent, forwardContent } from './forward'
import { accountLabel, after, readAccounts, remove as removeAccount, save as saveAccounts, upsert, type Account } from './accounts'
import { readBridge, type Bridge } from './bridge'
import { SHARE_KEY } from './share'
import { takeShared } from './sharedfiles'
import { parsePollStart, pollContent, tally, type PollStart, type Tally } from './poll'
import { parseGeo } from './location'
import { firstUrl, toPreview, type Preview as LinkCard } from './linkpreview'
import { decryptKeyFile, encryptKeyFile } from './keyfile'
import { canBan, canKick, canRedactOthers, canSetLevel, canSetState, levelOf, withLevel, type History, type JoinRule, type PowerLevels } from './moderation'
import * as sdk from 'matrix-js-sdk'
import { security } from './security.svelte'
import { discover } from './discover'
import { accountUrl, exchangeCode, readCallback, whoami } from './oidc'
import { setOriginalLoader, setThumbLoader } from './media'
import { thisDeviceName } from './devicename'
import type { Pusher } from './pushdevices'
import { cleanQuickReplies, parseQuickReplies, DEFAULT_QUICK } from './quickreplies'
import { decryptAttachment, encryptAttachment, isEncryptedFile, type EncryptedFile } from './attachments'
import { beep, unlockAudio } from './sound'
import { format, parse, type Route } from './route'
import { within, PUSH_APP_ID, currentSubscription, hasPushSession, storePushSession, storeWorkerDnd, storeWorkerQuick, subscribe, unsubscribe, type PushConfig } from './push'
import { DEFAULT_REPLY, DEFAULT_SCHEDULE, inSchedule, parseAutoReply, parseSchedule, replyText, scheduleEnd, type AutoReply, type Schedule } from './dnd'

const SESSION_KEY = 'tessera.session'

/** A picture dimension from an event's info (anyone can send anything): a sane positive integer, or nothing. */
const dim = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100_000 ? Math.round(v) : undefined)

/**
 * An event's relation (reply, edit, reaction, poll vote), read from the event as it was sent: in an encrypted room it travels
 * outside the ciphertext, so the decrypted content can lack it, and an edited message's content is the edit's new content,
 * which has none. Reading it from getContent() alone lost replies after an edit or a reload, and showed encrypted edits as
 * separate "* text" messages.
 */
const relationOf = (ev: sdk.MatrixEvent): Record<string, any> | undefined => ev.getWireContent()['m.relates_to'] ?? ev.getContent()['m.relates_to']

/** Strip SDK noise ("MatrixError: [403] ... (url)") so people see the server's own message. */
export const friendlyError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(/^\w*Error:\s*(\[\d+\]\s*)?/, '').replace(/\s*\(https?:[^)]*\)\s*$/, '') || t('Something went wrong')

export interface Session {
  baseUrl: string
  accessToken: string
  userId: string
  deviceId: string
  clientId?: string
  tokenEndpoint?: string
  refreshToken?: string
  expiresAt?: number
}

export interface Msg {
  id: string
  sender: string
  senderName: string
  body: string
  /** Safe HTML of a message another app sent with formatting; messages written here are shown from their Markdown body. */
  html?: string
  /** A message that is one whole spoiler: the text to edit (see spoilerSource). */
  spoiler?: string
  ts: number
  mine: boolean
  pending: boolean
  edited: boolean
  replyTo?: string
  reactions: Record<string, number>
  /** Who reacted with each emoji; eventId lets me take my own reaction back. */
  reactors: Record<string, { id: string; name: string; eventId?: string }[]>
  imageMxc?: string
  /** Set when the image is encrypted: how to decrypt it. */
  imageFile?: EncryptedFile
  /** The picture's size as its message announces it (untrusted: only used to reserve its box while it loads). */
  imageW?: number
  imageH?: number
  /** A blurred preview of the picture or video (blurhash), already checked. */
  blurhash?: string
  /** A video, played in the chat; `attachment` still describes it as a file (shared media, export, download). */
  video?: { mxc: string; file?: EncryptedFile; w?: number; h?: number; duration?: number; mimetype?: string; size?: number; thumbMxc?: string; thumbFile?: EncryptedFile }
  /** An audio message or a voice recording. */
  /** A file (or video) to download: shown as a card. */
  attachment?: { mxc: string; file?: EncryptedFile; name: string; size?: number; mimetype?: string; caption?: string }
  audio?: { mxc: string; file?: EncryptedFile; duration?: number; waveform?: number[]; voice: boolean; name: string }
  undecryptable?: boolean
  decrypting?: boolean
  threadReplies: number
  mentionsMe: boolean
  pinned: boolean
  /** People whose read position is at this message, most recent first. */
  seenBy?: { id: string; name: string; avatar?: string; ts?: number; me?: boolean }[]
  /** Delivery of my own messages: sending, failed, sent to the server, or read by someone. */
  state?: 'sending' | 'failed' | 'sent' | 'seen'
  senderAvatar?: string
  /** "/me" messages are shown as an action: * Name does something. */
  emote?: boolean
  /** People mentioned by name in the text (messages from other clients), to draw as pills. */
  pills?: MentionPill[]
  poll?: { start: PollStart; tally: Tally; creator: boolean }
  location?: { lat: number; lon: number; label: string }
  /** A sticker is shown as an image without a bubble. */
  sticker?: boolean
  /** A system line (join, leave, name change) rather than a message. */
  notice?: string
}

export interface RoomItem {
  id: string
  name: string
  unread: number
  highlight: number
  lastTs: number
  isSpace: boolean
  parents: string[]
  isDM: boolean
  encrypted: boolean
  invited: boolean
  preview: string
  previewKind: PreviewKind
  /** The latest message is still being fetched: show nothing rather than the topic. */
  previewLoading: boolean
  /** Unsent text in the message box for this room. */
  draft: string
  lowPriority: boolean
  topic: string
  memberCount: number
  avatar?: string
  /** The other person in a direct chat. */
  dmUser?: string
  /** Notification level for this room, from my push rules. */
  notifs: 'all' | 'mentions' | 'mute'
  favourite: boolean
  bridge?: Bridge
  /** The room's own look (layout and accent), kept in its account data so it follows me between devices. */
  theme: RoomTheme
  /** Flagged unread by hand ("Mark as unread"), shared with other clients through room account data. */
  markedUnread: boolean
  /** Someone else is typing here right now. */
  typing: boolean
}

export type Presence = 'online' | 'unavailable' | 'offline'
const ROOM_THEME = 'ovh.hbenali.tessera.room'
const POLL_START = ['m.poll.start', 'org.matrix.msc3381.poll.start']
const POLL_RESPONSE = ['m.poll.response', 'org.matrix.msc3381.poll.response']
const POLL_END = ['m.poll.end', 'org.matrix.msc3381.poll.end']
const ORDER_KEY = 'tessera.roomOrder'
const readOrder = (): RoomOrder => {
  try {
    const v = localStorage.getItem(ORDER_KEY)
    return v === 'unread' || v === 'name' ? v : 'activity'
  } catch {
    return 'activity'
  }
}
const PRESENCE_KEY = 'tessera.presence'
const readPresence = (): Presence => {
  try {
    const v = localStorage.getItem(PRESENCE_KEY)
    return v === 'unavailable' || v === 'offline' ? v : 'online'
  } catch {
    return 'online'
  }
}

export interface MessageHit {
  roomId: string
  roomName: string
  eventId: string
  sender: string
  /** The sender's Matrix id, for filtering by person. */
  senderId?: string
  snippet: string
  ts: number
  /** What kind of message it is, and whether it has a web link or mentions me: used by the advanced filters. */
  kind?: 'text' | 'image' | 'file'
  link?: boolean
  mentionsMe?: boolean
}

/** Facts about a message used to filter search results. */
export function hitFacts(content: Record<string, unknown>, me: string, myName?: string | null): Pick<MessageHit, 'kind' | 'link' | 'mentionsMe'> {
  const type = content.msgtype
  return {
    kind: type === 'm.image' ? 'image' : type === 'm.file' || type === 'm.video' || type === 'm.audio' ? 'file' : 'text',
    link: typeof content.body === 'string' && /https?:\/\//i.test(content.body),
    mentionsMe: mentionsUser(content, me, myName ?? undefined),
  }
}

export interface Member {
  id: string
  name: string
  avatar?: string
  level: number
}

/** What the active room is set to, and what I may change in it. */
export interface RoomSettings {
  joinRule: JoinRule
  history: History
  banned: { id: string; name: string; reason?: string }[]
  can: { joinRules: boolean; history: boolean; encrypt: boolean; powerLevels: boolean; redact: boolean }
}

// Set once per page (see bindPage), and the background watchers of the accounts that are not open: neither is reset by
// an account switch.
let pageBound = false
let bounced: { room: string; at: number } | null = null
let starting: Promise<void> | null = null
let switching = false
let queued: { userId: string; hash: string } | null = null
const watchers = new Map<string, Watcher>()

class Chat {
  client: sdk.MatrixClient | null = null
  userId = $state('')
  ready = $state(false)
  error = $state('')
  rooms = $state<RoomItem[]>([])
  /** How the room list is ordered (activity, unread first, or A to Z). Favourites stay on top. */
  roomOrder = $state<RoomOrder>(readOrder())
  setRoomOrder(o: RoomOrder) {
    this.roomOrder = o
    try { localStorage.setItem(ORDER_KEY, o) } catch { /* storage may be blocked */ }
    this.refreshRooms()
  }
  activeSpace = $state<string | null>(null)
  activeRoom = $state<string | null>(null)
  /** A room named in the URL that this account has not joined; the timeline offers to join it. */
  routeMissing = $state<string | null>(null)
  private routed = false
  messages = $state<Msg[]>([])
  /** Joins, leaves and name or avatar changes of the open room; filled only when the setting to show them is on. */
  notices = $state<{ id: string; ts: number; text: string }[]>([])
  typing = $state<string[]>([])
  /** Presence of people we have seen, kept reactive because the SDK's User objects are not. */
  presence = $state<Record<string, Presence>>({})
  myStatus = $state<Presence>(readPresence())
  /** Background (web push) notifications are on for this browser and account. */
  pushOn = $state(false)
  me = $state<{ name: string; avatar?: string }>({ name: '' })
  loadingOlder = $state(false)
  focusEvent = $state<string | null>(null)
  pinnedIds = $state<string[]>([])
  olderAvailable = $state(false)
  pinned = $state<{ id: string; sender: string; body: string }[]>([])
  canPin = $state(false)
  private pinToken = 0
  threadRoot = $state<string | null>(null)
  threadMessages = $state<Msg[]>([])
  members = $state<Member[]>([])
  settings = $state<RoomSettings | null>(null)
  powerLevels = $state<PowerLevels>({})
  ignored = $state<string[]>([])

  loadSession(): Session | null {
    try {
      return JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null')
    } catch {
      return null
    }
  }

  /** Finish an SSO redirect if the URL carries a login token. Returns true when handled. */
  async finishSso(): Promise<boolean> {
    const url = new URL(location.href)
    const token = url.searchParams.get('loginToken')
    const baseUrl = sessionStorage.getItem('tessera.sso.baseUrl')
    if (!token || !baseUrl) return false
    url.searchParams.delete('loginToken')
    history.replaceState(null, '', url.pathname + url.search)
    sessionStorage.removeItem('tessera.sso.baseUrl')
    try {
      const r = await sdk.createClient({ baseUrl }).loginRequest({ type: 'm.login.token', token, initial_device_display_name: thisDeviceName() })
      const session: Session = { baseUrl, accessToken: r.access_token, userId: r.user_id, deviceId: r.device_id }
      localStorage.setItem(SESSION_KEY, JSON.stringify(session))
      await this.start(session)
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    }
    return true
  }

  /** Finish an OpenID Connect sign-in if the URL is the provider's way back (?code=&state=). Returns true when handled. */
  async finishOidc(): Promise<boolean> {
    let cb: ReturnType<typeof readCallback>
    try { cb = readCallback(location.href) } catch { return false }
    if (!cb) return false
    const url = new URL(location.href)
    for (const k of ['code', 'state', 'error', 'error_description', 'iss']) url.searchParams.delete(k)
    history.replaceState(null, '', url.pathname + url.search + url.hash)
    if ('error' in cb) { this.error = cb.error; return true }
    try {
      const tok = await exchangeCode(cb)
      const who = await whoami(cb.pending.baseUrl, tok.accessToken)
      const session: Session = { baseUrl: cb.pending.baseUrl, accessToken: tok.accessToken, userId: who.userId, deviceId: who.deviceId, clientId: cb.pending.clientId, tokenEndpoint: cb.pending.meta.token_endpoint, refreshToken: tok.refreshToken, expiresAt: tok.expiresAt }
      localStorage.setItem(SESSION_KEY, JSON.stringify(session))
      await this.start(session)
    } catch (e) {
      this.error = friendlyError(e)
    }
    return true
  }

  /** Signed in through the homeserver's provider: its own page manages passwords, sessions and the account itself. */
  oidc = $state(false)
  /** A link to the provider's account page (for an action such as the session list), once known. */
  private accountPage = $state<string | undefined>()
  providerUrl(action?: string): string | undefined {
    return accountUrl({ account_management_uri: this.accountPage }, action)
  }

  /** The SDK renewed the tokens of an OpenID Connect session: every place that holds the old ones must take the new. */
  private tokensRenewed(s: Session, old: string, next: { accessToken: string; refreshToken?: string; expiry?: Date }) {
    const renewed: Session = { ...s, accessToken: next.accessToken, refreshToken: next.refreshToken ?? s.refreshToken, expiresAt: next.expiry?.getTime() }
    const saved = readAccounts()
    if (!saved.some((x) => x.userId === s.userId)) return // signed out meanwhile: never bring a dead account back
    saveAccounts(upsert(saved, renewed))
    try {
      const cur = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null
      if (cur?.userId === s.userId) localStorage.setItem(SESSION_KEY, JSON.stringify({ ...cur, ...renewed }))
    } catch { /* the saved account above is what a restart reads next */ }
    // the service worker answers pushes and streams video with the token it was given
    navigator.serviceWorker?.controller?.postMessage({ type: 'stream-token', from: old, to: next.accessToken })
    void hasPushSession(s.userId).then(async (on) => { if (on) await storePushSession({ baseUrl: s.baseUrl, accessToken: next.accessToken, userId: s.userId }) }).catch(() => {})
    s.accessToken = next.accessToken
    if (next.refreshToken) s.refreshToken = next.refreshToken
  }

  /** Start with a session made elsewhere (sign-up). */
  async adopt(session: Session) {
    this.error = ''
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session))
      await this.start(session)
    } catch (e) {
      this.error = friendlyError(e)
    }
  }

  async login(server: string, user: string, password: string) {
    this.error = ''
    try {
      const baseUrl = await discover(server)
      const tmp = sdk.createClient({ baseUrl })
      const r = await tmp.loginRequest({ type: 'm.login.password', identifier: { type: 'm.id.user', user }, password, initial_device_display_name: thisDeviceName() })
      const session: Session = {
        baseUrl,
        accessToken: r.access_token,
        userId: r.user_id,
        deviceId: r.device_id,
      }
      localStorage.setItem(SESSION_KEY, JSON.stringify(session))
      await this.start(session)
    } catch (e) {
      this.error = friendlyError(e)
    }
  }

  /** Listeners on the page itself, set once: they outlive an account switch, which starts a new client but not a new page. */
  private bindPage() {
    if (pageBound) return
    pageBound = true
    // A tapped notification asks the open window to show its room. Listen from the very start: the room list can
    // appear from the local cache well before the first sync, and the hash is read again when it completes.
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.type === 'open' && typeof e.data.hash === 'string' && e.data.hash.startsWith('#/room/')) {
        // Clicking the same notification again leaves the hash unchanged, so no hashchange fires: apply it by hand.
        if (location.hash === e.data.hash) this.applyRoute()
        else location.hash = e.data.hash
      }
    })
    window.addEventListener('popstate', () => this.routed && this.applyRoute())
    // The browser knows the network is gone before the next sync fails, and knows it is back before the sync retries.
    window.addEventListener('offline', () => { this.netDown = true; this.offline = true })
    window.addEventListener('online', () => { this.netDown = false; this.retryNow() })
    // A message that arrives in the room I am looking at is read: say so (once the tab is visible, and in a burst only once).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return
      this.readOpenRoomSoon()
      // A reminder that came due while the tab slept (timers are slowed or stopped in a hidden tab).
      void this.checkReminders()
      for (const w of watchers.values()) w.poke()
    })
    setInterval(() => { this.clock++; if (this.scheduled.some((s) => s.at < Date.now() + 5000)) void this.loadScheduled() }, 30_000)
  }

  /** Start a session. A switch waits for a start in progress to finish, so two clients never run into each other. */
  async start(s: Session) {
    const run = this.run(s)
    starting = run
    try { await run } finally { if (starting === run) starting = null }
  }

  private async run(s: Session) {
    this.userId = s.userId
    this.scheduledText = {}; this.scheduled = []; this.scheduleOk = false // nothing of a previous account stays
    setDraftOwner(s.userId)
    saveAccounts(upsert(readAccounts(), s))
    this.accounts = readAccounts()
    this.bindPage()
    this.syncWatchers()
    const store = new sdk.IndexedDBStore({
      indexedDB: window.indexedDB,
      localStorage: window.localStorage,
      dbName: `tessera-sync-${s.userId}`,
    })
    const client = sdk.createClient({
      baseUrl: s.baseUrl,
      accessToken: s.accessToken,
      userId: s.userId,
      deviceId: s.deviceId,
      // an OpenID Connect session: the SDK renews the short-lived access token with the refresh token, and revokes both on sign-out
      ...(s.clientId && s.refreshToken ? { oauthClientId: s.clientId, refreshToken: s.refreshToken, onTokenRefresh: (n: { accessToken: string; refreshToken?: string; expiry?: Date }) => this.tokensRenewed(s, s.accessToken, n) } : {}),
      store,
      cryptoCallbacks: security.callbacks,
      verificationMethods: ['m.sas.v1', 'm.qr_code.scan.v1', 'm.qr_code.show.v1', 'm.reciprocate.v1'],
    })
    this.client = client
    this.oidc = !!s.clientId
    this.accountPage = undefined
    if (s.clientId) client.getAuthMetadata().then((m) => { if (this.client === client) this.accountPage = m.account_management_uri }, () => {})
    await store.startup()
    await client.initRustCrypto({ cryptoDatabasePrefix: `tessera-crypto-${s.userId}` })
    security.attach(client)
    calls.attach(client)
    // The server ended this session (signed out from another device, or its token was revoked): do not sit on a dead sync.
    client.on(sdk.HttpApiEvent.SessionLoggedOut, () => void this.sessionEnded())
    calls.dnd = () => this.dndActive
    setThumbLoader((m, s, method) => this.thumb(m, s, method))
    setOriginalLoader((m, f, k) => this.original(m, f, k))
    security.refresh()
    client.on(sdk.MatrixEventEvent.Decrypted, (ev) => {
      // Paging back in an encrypted room decrypts dozens of events one after another: rebuild once for the lot (and not
      // at all while loadOlder is waiting for them: it rebuilds when they are all readable).
      const rid = ev.getRoomId()
      const flight = this.olderInFlight
      const paging = !!flight && flight.room === rid && ev.getTs() < flight.before
      if ((!rid || rid === this.activeRoom) && !paging) this.refreshMessagesSoon()
      this.maybeNotify(ev)
      this.maybeAutoReply(ev)
    })
    client.on(sdk.ClientEvent.Sync, (state) => {
      if (state === 'PREPARED' || state === 'SYNCING') {
        this.ready = true
        this.refreshKeywords()
        this.refreshRooms()
        this.refreshMessages()
        if (!this.routed) { this.routed = true; this.applyRoute(true) }
        const wasOffline = this.offline
        this.offline = false
        if (wasOffline) void this.resendUnsent()
      } else if (state === 'ERROR' || state === 'RECONNECTING') {
        this.error = t('Connection lost, retrying…')
        this.offline = true
      }
    })
    client.on(sdk.RoomEvent.Timeline, (ev, _room, toStart, _removed, data) => {
      // Paging back adds events to the start one by one (50 per page), and the room list only shows the newest: rebuilding
      // everything for each of them made scrolling up a long, busy room stutter. loadOlder rebuilds once when the page is in.
      // While loadOlder runs it rebuilds itself, once the whole page is in and readable; any other paging back is batched here.
      if (toStart) { if (_room?.roomId === this.activeRoom && this.olderInFlight?.room !== _room.roomId) this.refreshMessagesSoon(); return }
      this.refreshRooms()
      if (!_room || _room.roomId === this.activeRoom) this.refreshMessages()
      if (!toStart && data?.liveEvent && ev.getType() === 'm.room.message') {
        this.maybeNotify(ev)
        this.maybeAutoReply(ev)
      }
      if (!toStart && data?.liveEvent && _room?.roomId === this.activeRoom && ev.getSender() !== this.userId) this.readOpenRoomSoon()
    })
    client.on(sdk.RoomEvent.Receipt, () => { this.refreshRooms(); this.scheduleRefresh() })
    client.on(sdk.ThreadEvent.Update as never, (() => this.scheduleRefresh()) as never)
    client.on(sdk.ThreadEvent.NewReply as never, (() => this.scheduleRefresh()) as never)
    client.on('Thread.new' as never, (() => this.scheduleRefresh()) as never)
    // Push rules and tags change from other devices too, and the list shows both.
    client.on(sdk.ClientEvent.AccountData, (ev) => {
      if (ev.getType() === 'm.push_rules') { this.refreshRooms(); this.refreshKeywords() }
      if (ev.getType() === Chat.QUIET) this.loadQuiet()
      if (ev.getType() === Chat.PRIVACY) this.loadPrivacy()
      if (ev.getType() === Chat.DND) this.loadDnd()
      if (ev.getType() === Chat.SCHEDULE) this.loadSchedule()
      if (ev.getType() === Chat.AUTO_REPLY) this.loadAutoReply()
      if (ev.getType() === Chat.QUICK) this.loadQuickReplies()
      if (ev.getType() === SAVED_TYPE) this.loadSaved()
      if (ev.getType() === REMINDERS_TYPE) this.loadReminders()
      if (ev.getType() === USER_PACK_TYPE || ev.getType() === 'im.ponies.emote_rooms') this.loadStickers()
    })
    client.on(sdk.RoomEvent.Tags, () => this.refreshRooms())
    client.on(sdk.RoomEvent.AccountData, (ev) => { if (/marked_unread$/.test(ev.getType()) || ev.getType() === ROOM_THEME) this.refreshRooms() })
    client.on(sdk.RoomMemberEvent.Typing, () => { this.refreshTyping(); this.refreshRooms() })
    client.on(sdk.UserEvent.Presence, (_e, u) => { this.presence[u.userId] = u.presence as Presence })
    client.on(sdk.RoomEvent.LocalEchoUpdated, () => this.refreshMessages())
    client.on(sdk.RoomStateEvent.Events, () => this.refreshRooms())
    await client.startClient({ initialSyncLimit: 30, lazyLoadMembers: true, threadSupport: true })
    this.loadProfile()
    this.setStatus(this.myStatus)
    unlockAudio()
    this.refreshPush()
    this.loadQuiet()
    this.loadPrivacy()
    this.loadDnd()
    this.loadSchedule()
    this.loadAutoReply()
    this.loadQuickReplies()
    this.loadSaved()
    this.loadReminders()
    void this.loadScheduled()
    this.loadStickers()
  }

  /** Read from the client, not from the room list, which may not have caught up with a room that just turned encryption on. */
  roomEncrypted(id: string): boolean { return !!this.client?.isRoomEncrypted(id) }

  async logout() {
    await within(this.disablePush(), 6000).catch(() => {}) // never let a stuck push cleanup keep you signed in
    try {
      await this.client?.logout(true)
    } catch {
      /* token may already be invalid */
    }
    this.client?.stopClient()
    navigator.serviceWorker?.controller?.postMessage({ type: 'stream-clear' }) // video streams hold the old token
    await this.client?.clearStores().catch(() => {})
    // Other saved accounts stay signed in: carry on with the next one instead of showing the sign-in page.
    const all = readAccounts()
    const next = after(all, this.userId)
    saveAccounts(removeAccount(all, this.userId))
    clearTimeout(this.snapTimer)
    clearSnapshot(this.userId)
    if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next))
    else localStorage.removeItem(SESSION_KEY)
    if (!next) { clearDrafts(); localStorage.removeItem('tessera.ai') } // the assistant key must not outlive the last session
    else forgetDrafts(this.userId)
    history.replaceState(null, '', location.pathname)
    location.reload()
  }

  private async sessionEnded() {
    if (this.ending) return
    this.ending = true
    this.client?.stopClient()
    navigator.serviceWorker?.controller?.postMessage({ type: 'stream-clear' }) // video streams hold the old token
    await this.client?.clearStores().catch(() => {})
    const all = readAccounts()
    const next = after(all, this.userId)
    saveAccounts(removeAccount(all, this.userId))
    clearTimeout(this.snapTimer)
    clearSnapshot(this.userId)
    if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next))
    else { localStorage.removeItem(SESSION_KEY); clearDrafts(); localStorage.removeItem('tessera.ai') }
    if (next) forgetDrafts(this.userId)
    try { sessionStorage.setItem('tessera.ended', this.userId) } catch { /* the notice is optional */ }
    history.replaceState(null, '', location.pathname)
    location.reload()
  }
  private ending = false

  /** Every account saved in this browser (the active one included). */
  accounts = $state<Account[]>([])
  private activeAccount(): Account | undefined {
    return readAccounts().find((a) => a.userId === this.userId)
  }
  /**
   * Carry on as another saved account, without reloading the page: the open client stops, everything it showed is
   * forgotten, and the other account starts (from its local cache, so its rooms appear at once). `hash` is where to go
   * there (a room route); without one it reopens the room that account had open last.
   */
  async switchTo(userId: string, hash = ''): Promise<void> {
    // A switch asked for while another runs (a notification tapped, an account picked) is done next, not dropped.
    if (switching) { queued = { userId, hash }; return }
    const a = readAccounts().find((x) => x.userId === userId)
    if (!a) return
    if (userId === this.userId) { if (hash) location.hash = hash; return }
    if (calls.active && calls.active.phase !== 'ended') { this.error = t('End the call before switching accounts.'); return }
    switching = true
    try {
      // A renewal under way for this account (in the background until now) spends the refresh token: take the new one it saves.
      const w = watchers.get(userId)
      if (w?.renewalPending) await w.settled() // only then: a switch that yields first lets the page's own route handling run in between
      const fresh = readAccounts().find((x) => x.userId === userId) ?? a
      // The open account may still be starting (its encryption store opening): let it finish before stopping it.
      if (starting) await starting.catch(() => {})
      this.teardown()
      localStorage.setItem(SESSION_KEY, JSON.stringify(fresh))
      history.replaceState(null, '', location.pathname + location.search + hash)
      this.reset()
      await this.start(fresh)
    } catch {
      // Half started (its store or encryption would not open): the page starts again on that account, from scratch.
      location.reload()
      return
    } finally {
      switching = false
    }
    const next = queued
    queued = null
    if (next) await this.switchTo(next.userId, next.hash)
  }

  /** Stop the open account's client and timers; its local stores stay, for when it is opened again. */
  private teardown() {
    const c = this.client
    for (const tm of [this.snapTimer, this.dndTimer, this.readTimer, this.refreshTimer, this.remindTimer]) clearTimeout(tm)
    if (this.ready && this.userId) writeSnapshot(this.userId, this.rooms)
    c?.stopClient()
    c?.removeAllListeners()
    navigator.serviceWorker?.controller?.postMessage({ type: 'stream-clear' }) // video streams hold the old token
    security.reset()
    for (const m of this.media.values()) void m.then((u) => URL.revokeObjectURL(u)).catch(() => {})
    ui.modal = null
    ui.roomMenu = null
    ui.userCard = null
    ui.viewer = null
    ui.details = false
    ui.media = false
    ui.roomSearch = false
    ui.exportImage = null
    ui.exportDialog = false
    ui.newPrefill = null
    ui.linkChoice = null
  }

  /**
   * Put every field back as a new Chat has it. Read from a fresh instance, so a field added later is reset too; what
   * belongs to the browser rather than the account (the saved accounts, the others' counts, the list order) is kept.
   */
  private reset() {
    const fresh = new Chat() as unknown as Record<string, unknown>
    const self = this as unknown as Record<string, unknown>
    const keys = new Set(Object.keys(fresh))
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(Chat.prototype))) if (d.get && d.set) keys.add(k)
    // pinToken keeps counting, so a pinned list still loading for the last account can never pass for this one's
    for (const k of ['accounts', 'others', 'roomOrder', 'offline', 'pinToken']) keys.delete(k)
    for (const k of keys) if (typeof fresh[k] !== 'function') self[k] = fresh[k]
  }

  /**
   * The other saved accounts, looked at in the background while this one is open: their unread counts, whether the
   * server ended their session. Keyed by user id, so two accounts on the same server are kept apart.
   */
  others = $state<Record<string, { count: number; highlights: number; more: boolean; rooms: Record<string, number> }>>({})
  /** Unread notifications across the other accounts, for the badge and the title. */
  get othersUnread(): number {
    return Object.values(this.others).reduce((n, o) => n + o.count, 0)
  }

  /** Start watching every saved account but the open one, and stop watching the open one and any that went away. */
  private syncWatchers() {
    const all = readAccounts()
    for (const [id, w] of watchers) {
      if (id !== this.userId && all.some((a) => a.userId === id && a.accessToken === w.account.accessToken)) continue
      w.stop()
      watchers.delete(id)
      delete this.others[id]
    }
    for (const a of all) {
      if (a.userId === this.userId || watchers.has(a.userId)) continue
      const w = new Watcher(a, {
        update: (u) => { if (watchers.get(a.userId) === w) this.others[a.userId] = u },
        fresh: (list) => { if (watchers.get(a.userId) === w) void this.notifyOther(w, list) },
        ended: () => { if (watchers.get(a.userId) === w && a.userId !== this.userId) this.otherEnded(a.userId) },
        // saved even if this watcher was let go meanwhile (a switch): the old refresh token is spent. Never re-adds a removed account.
        renewed: (n) => {
          const cur = readAccounts()
          if (!cur.some((x) => x.userId === n.userId)) return
          saveAccounts(upsert(cur, n)); this.accounts = readAccounts()
          // the service worker answers this account's pushes with the token it was given
          void hasPushSession(n.userId).then(async (on) => { if (on) await storePushSession({ baseUrl: n.baseUrl, accessToken: n.accessToken, userId: n.userId }) }).catch(() => {})
        },
        stored: () => readAccounts().find((x) => x.userId === a.userId),
      })
      watchers.set(a.userId, w)
      w.start()
    }
  }

  /** Another account's session was ended by its server: forget it here, as signing out of it would. */
  private otherEnded(userId: string) {
    watchers.get(userId)?.stop()
    watchers.delete(userId)
    delete this.others[userId]
    saveAccounts(removeAccount(readAccounts(), userId))
    clearSnapshot(userId)
    forgetDrafts(userId)
    this.accounts = readAccounts()
  }

  /** A desktop notification for a message to an account that is not the open one; clicking it opens it there. */
  private async notifyOther(w: Watcher, list: Notif[]) {
    if (this.dndActive) return
    // with background notifications on for that account, its pushes already notify on this device
    if (await hasPushSession(w.account.userId).catch(() => false)) return
    const fresh = list.filter((n) => n.ts > Date.now() - 5 * 60_000).slice(0, 3)
    if (!fresh.length) return
    beep(fresh.some((n) => n.highlight) ? 'mention' : 'message')
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const who = accountLabel(w.account, readAccounts())
    for (const n of fresh) {
      const room = await w.roomName(n.room)
      const what = n.invite ? t('Invited you') : n.body !== undefined ? plainMarkdown(plainMentions(stripReplyFallback(n.body), () => undefined)).replace(/\s+/g, ' ').trim().slice(0, 200) : n.encrypted ? t('Encrypted message') : t('New message')
      const note = new Notification(`${room ?? n.sender} · ${who}`, { body: room ? `${n.sender}: ${what}` : what, tag: `${w.account.userId} ${n.room}` })
      note.onclick = () => { window.focus(); void this.switchTo(w.account.userId, n.invite ? '' : format({ room: n.room, event: n.event })) }
    }
  }

  /** The other accounts that are in a room, as far as their servers say. */
  async othersIn(roomId: string): Promise<string[]> {
    const ids = await Promise.all([...watchers.values()].map(async (w) => ((await w.joined()).has(roomId) ? w.account.userId : '')))
    return ids.filter(Boolean)
  }
  /** Show the sign-in page to add another account, remembering which one to come back to. */
  addAccount() {
    try { sessionStorage.setItem('tessera.adding', this.userId) } catch { /* the page still works without a way back */ }
    localStorage.removeItem(SESSION_KEY)
    history.replaceState(null, '', location.pathname)
    location.reload()
  }

  private dmRoomIds(): Set<string> {
    const direct = this.client?.getAccountData('m.direct' as never)?.getContent() ?? {}
    return new Set(Object.values(direct).flat() as string[])
  }

  /** Latest message of rooms whose loaded window held none (only joins, reactions, state): fetched on demand. */
  private backfilled = new Map<string, { line: string; kind: PreviewKind; ts: number } | 'pending' | 'none'>()

  private describeEvent(room: sdk.Room, ev: sdk.MatrixEvent) {
    const p = describePreview({ type: ev.getType(), sender: ev.getSender() ?? '', content: ev.getContent() }, this.userId, (id) => room.getMember(id)?.name, (b) => plainMarkdown(plainMentions(b, (id) => room.getMember(id)?.name)))
    return { line: previewLine(p, this.dmRoomIds().has(room.roomId)), kind: p.kind, ts: ev.getTs() }
  }

  private previewOf(room: sdk.Room): { line: string; kind: PreviewKind; ts: number; loading?: boolean } {
    const ev = room.getLiveTimeline().getEvents().findLast((e) => isPreviewable({ type: e.getType(), sender: e.getSender() ?? '', content: e.getContent(), redacted: e.isRedacted() }))
    if (ev) return this.describeEvent(room, ev)
    const got = this.backfilled.get(room.roomId)
    if (got === 'none') return { line: '', kind: 'none', ts: 0 }
    if (got && got !== 'pending') return got
    if (!got && room.getMyMembership() === 'join') void this.backfillPreview(room)
    return { line: '', kind: 'none', ts: 0, loading: true }
  }

  private async backfillPreview(room: sdk.Room) {
    const c = this.client
    if (!c) return
    const backfilled = this.backfilled // an account switch replaces it: a late answer lands in the old one
    backfilled.set(room.roomId, 'pending')
    try {
      const filter = new sdk.Filter(this.userId)
      filter.setDefinition({ room: { timeline: { types: ['m.room.message', 'm.room.encrypted', 'm.sticker', 'm.poll.start'] } } } as never)
      const res = await c.createMessagesRequest(room.roomId, null, 10, sdk.Direction.Backward, filter)
      const mapper = c.getEventMapper()
      for (const raw of res.chunk) {
        const ev = mapper(raw)
        await c.decryptEventIfNeeded(ev).catch(() => {})
        if (!isPreviewable({ type: ev.getType(), sender: ev.getSender() ?? '', content: ev.getContent(), redacted: ev.isRedacted() })) continue
        backfilled.set(room.roomId, this.describeEvent(room, ev))
        this.refreshRooms()
        return
      }
      backfilled.set(room.roomId, 'none')
    } catch {
      backfilled.set(room.roomId, 'none') // e.g. an invitation we cannot read yet; not retried in a loop
    }
    this.refreshRooms()
  }

  refreshRooms() {
    const c = this.client
    if (!c) return
    const dms = this.dmRoomIds()
    const drafts = allDrafts()
    const items: RoomItem[] = []
    for (const room of c.getRooms()) {
      const membership = room.getMyMembership()
      if (membership !== 'join' && membership !== 'invite') continue
      const create = room.currentState.getStateEvents('m.room.create', '')
      const pv = this.previewOf(room)
      const parents = room.currentState
        .getStateEvents('m.space.parent')
        .map((e) => e.getStateKey() as string)
      items.push({
        id: room.roomId,
        name: room.name,
        unread: room.getUnreadNotificationCount(sdk.NotificationCountType.Total) ?? 0,
        highlight: room.getUnreadNotificationCount(sdk.NotificationCountType.Highlight) ?? 0,
        lastTs: pv.ts || activityTs(room.getLiveTimeline().getEvents().map((e) => ({ type: e.getType(), ts: e.getTs() })), membership === 'invite'),
        isSpace: create?.getContent().type === 'm.space',
        parents,
        isDM: dms.has(room.roomId),
        encrypted: c.isRoomEncrypted(room.roomId),
        invited: membership === 'invite',
        preview: pv.line,
        previewLoading: !!pv.loading,
        previewKind: pv.kind,
        draft: drafts[room.roomId] ?? '',
        lowPriority: !!room.tags['m.lowpriority'],
        topic: room.currentState.getStateEvents('m.room.topic', '')?.getContent().topic ?? '',
        memberCount: room.getJoinedMemberCount(),
        dmUser: dms.has(room.roomId) ? this.otherMember(room)?.userId : undefined,
        notifs: this.roomNotifs(room.roomId),
        favourite: !!room.tags['m.favourite'],
        theme: parseRoomTheme(room.getAccountData(ROOM_THEME as never)?.getContent()),
        bridge: readBridge([...room.currentState.getStateEvents('m.bridge'), ...room.currentState.getStateEvents('uk.half-shot.bridge')].map((e) => e.getContent())),
        markedUnread: !!(room.getAccountData('m.marked_unread')?.getContent().unread ?? room.getAccountData('com.famedly.marked_unread')?.getContent().unread),
        typing: room.getMembers().some((m) => m.typing && m.userId !== this.userId),
        avatar: room.getMxcAvatarUrl() ?? (dms.has(room.roomId) ? this.otherMember(room)?.getMxcAvatarUrl() : undefined) ?? undefined,
      })
    }
    const sorted = sortRooms(items, this.roomOrder)
    // Children of a space are declared on the space via m.space.child
    for (const sp of items.filter((i) => i.isSpace)) {
      const room = c.getRoom(sp.id)!
      for (const ev of room.currentState.getStateEvents('m.space.child')) {
        const child = items.find((i) => i.id === ev.getStateKey())
        if (child && Object.keys(ev.getContent()).length && !child.parents.includes(sp.id))
          child.parents.push(sp.id)
      }
    }
    this.rooms = sorted
    // keep a small picture of the list for the next reload (see snapshot.ts); not before the first sync, which would save a partial one
    if (this.ready) {
      clearTimeout(this.snapTimer)
      this.snapTimer = setTimeout(() => writeSnapshot(this.userId, this.rooms), 1500)
    }
  }
  private snapTimer: ReturnType<typeof setTimeout> | undefined

  /** Rooms visible for the current space filter, DMs shown under "Home". */
  get visibleRooms(): RoomItem[] {
    const rooms = this.rooms.filter((r) => !r.isSpace)
    if (this.activeSpace) return rooms.filter((r) => r.parents.includes(this.activeSpace!))
    return rooms
  }

  get spaces(): RoomItem[] {
    return this.rooms.filter((r) => r.isSpace)
  }

  get active(): RoomItem | undefined {
    return this.rooms.find((r) => r.id === this.activeRoom)
  }

  /** The people who have joined a room (not those only invited). */
  joinedIdsOf(roomId: string): string[] {
    return (this.client?.getRoom(roomId)?.getMembers() ?? []).filter((m) => m.membership === 'join').map((m) => m.userId)
  }

  /** Everyone in a room, joined or invited (a direct chat is still one-to-one while the other person has not accepted yet). */
  memberIdsOf(roomId: string): string[] {
    return (this.client?.getRoom(roomId)?.getMembers() ?? []).filter((m) => m.membership === 'join' || m.membership === 'invite').map((m) => m.userId)
  }

  /** Put the open room in the address bar so it can be bookmarked, shared and reached with Back. */
  private pushRoute(r: Route) {
    const h = format(r)
    if (location.hash === h || (!h && !location.hash)) return
    history.pushState(null, '', h || location.pathname + location.search)
  }

  /** The room I had open last time, per account, so the app comes back where I left it. */
  private lastKey = () => `tessera.lastRoom.${this.userId}`
  private rememberRoom(id: string | null) {
    try {
      if (id) localStorage.setItem(this.lastKey(), id)
      else localStorage.removeItem(this.lastKey())
    } catch {
      /* storage blocked: nothing to remember with */
    }
  }
  private lastRoom(): string | null {
    try {
      return localStorage.getItem(this.lastKey())
    } catch {
      return null
    }
  }

  /** Open whatever the address bar names. On a first start with no link, reopen the last room. */
  applyRoute(initial = false) {
    // Tessera's address in the matrix.to shape (https://tessera.example/#/#room:server): open it as a link, and tidy the address.
    if (parseMatrixToHash(location.hash)) {
      const link = 'https://matrix.to/' + location.hash
      history.replaceState(null, '', location.pathname + location.search)
      void this.openMatrixLink(link)
      return
    }
    let r = parse(location.hash)
    this.routeMissing = null
    if (!r.room && initial) {
      const last = this.lastRoom()
      if (last && this.client?.getRoom(last)?.getMyMembership() === 'join') {
        r = { room: last }
        history.replaceState(null, '', format(r)) // show it in the address bar without adding a Back step
      }
    }
    if (!r.room) {
      this.activeRoom = null
      return
    }
    const room = r.room.startsWith('#') ? this.client?.getRooms().find((x) => x.getCanonicalAlias() === r.room || x.getAltAliases().includes(r.room!)) : this.client?.getRoom(r.room)
    if (room?.getMyMembership() === 'join') {
      this.openRoom(room.roomId, false).then(() => { if (r.event) return this.jumpToEvent(r.event) })
    } else {
      this.activeRoom = null
      this.routeMissing = r.room
      if (this.routeHint?.room !== r.room) this.routeHint = null
      void this.elsewhere(r)
    }
  }

  /** How to join the room the address names, when a link said more than its id: the alias it was given as, servers to join through. */
  routeHint = $state<{ room: string; label: string; via: string[]; event?: string } | null>(null)

  /**
   * The address names a room this account is not in (a tapped notification, a pasted link): if exactly one of the other
   * saved accounts is in it, carry on there. Never twice in a row for one room, so stale membership cannot bounce between two.
   */
  private async elsewhere(r: Route) {
    if (!r.room?.startsWith('!') || this.accounts.length < 2) return
    if (bounced && bounced.room === r.room && Date.now() - bounced.at < 15_000) return
    const there = await this.othersIn(r.room)
    if (there.length !== 1 || this.routeMissing !== r.room) return
    bounced = { room: r.room, at: Date.now() }
    await this.switchTo(there[0], format(r))
  }

  /** Join the room the address names, through the servers its link gave, and show the message it pointed at. */
  async joinRoute() {
    const room = this.routeMissing
    if (!room) return
    const hint = this.routeHint?.room === room ? this.routeHint : null
    await this.joinRoom(hint?.label.startsWith('#') ? hint.label : room, hint?.via ?? [])
    if (hint?.event) await this.jumpToEvent(hint.event)
  }

  closeRoom() {
    this.rememberRoom(null) // going back to the list on purpose: do not reopen it next time
    this.activeRoom = null
    this.routeMissing = null
    this.pushRoute({})
  }

  /** A link to a room, or to one message in it, that works when pasted into this app's address bar. */
  permalink(roomId: string, eventId?: string): string {
    return location.origin + location.pathname + format({ room: roomId, event: eventId })
  }

  async openRoom(id: string, push = true) {
    if (this.rooms.find((r) => r.id === id)?.markedUnread) void this.setMarkedUnread(id, false).catch(() => {}) // opening a room is reading it
    this.refreshRooms() // shows or clears the draft line of the room just left
    this.activeRoom = id
    this.olderError = false
    this.routeMissing = null
    if (push) this.pushRoute({ room: id })
    this.rememberRoom(id)
    this.closeThread()
    this.messages = []
    this.notices = []
    this.refreshMessages()
    this.refreshTyping()
    const room = this.client?.getRoom(id)
    // Where the unread messages start, worked out before this visit marks them read (see newsince.ts).
    this.newSince = null
    if (room && this.userId) {
      const events = room.getLiveTimeline().getEvents().filter((e) => !!e.getId()?.startsWith('$')).map((e) => ({
        id: e.getId()!,
        sender: e.getSender() ?? '',
        type: e.getType(),
        ts: e.getTs(),
        replace: e.getRelation()?.rel_type === 'm.replace',
        thread: !!e.threadRootId && e.threadRootId !== e.getId(),
      }))
      const ns = newSince(events, room.getEventReadUpTo(this.userId, true), this.userId)
      this.newSince = ns ? { room: id, ...ns } : null
    }
    if (room) {
      const last = room.getLiveTimeline().getEvents().at(-1)
      if (last) await this.sendRead(room.roomId, last)
    }
  }
  /** The unread messages there were when the open room was opened: a line before the first, and a bar to jump to it. */
  newSince = $state<(NewSince & { room: string }) | null>(null)

  /**
   * Do not disturb. While on, there are no desktop notifications here. If background push is on, Matrix's master
   * push rule (.m.rule.master) is also switched on, because that is the only way to stop the homeserver pushing; the
   * cost is that the server then does not count new messages as unread. Without background push nothing server-side
   * changes, so unread counts stay right. `until` is a time in ms, or null for "until I turn it off". `master`
   * records that this feature switched the rule on, so ending it never turns off a master rule I set myself.
   */
  dnd = $state<{ until: number | null; master: boolean } | null>(null)
  private static DND = 'ovh.hbenali.tessera.dnd'
  private dndTimer: ReturnType<typeof setTimeout> | undefined
  /** Recurring quiet hours, evaluated here and (for background push) by the service worker. */
  schedule = $state<Schedule>({ ...DEFAULT_SCHEDULE })
  private static SCHEDULE = 'ovh.hbenali.tessera.dnd_schedule'
  /** Bumped every so often so the getters below, which read the clock, are re-read. */
  private clock = $state(0)
  get manualDnd() {
    this.clock
    return !!this.dnd && (this.dnd.until === null || this.dnd.until > Date.now())
  }
  get quietNow() {
    this.clock
    return inSchedule(this.schedule, new Date())
  }
  get dndActive() {
    return this.manualDnd || this.quietNow
  }

  /**
   * Automatic reply while do-not-disturb or quiet hours are on. Matrix has no server-side auto-responder, so this runs
   * only while Tessera is open in some browser. It answers a mention (and optionally a direct message) with an m.notice,
   * the type bots use, which nobody's auto-reply answers, so two people cannot start a loop.
   */
  autoReply = $state<AutoReply>({ ...DEFAULT_REPLY })
  private static AUTO_REPLY = 'ovh.hbenali.tessera.dnd_reply'
  private static AUTO_FLAG = 'ovh.hbenali.tessera.auto_reply'
  private replySent: number[] = []

  private loadAutoReply() {
    this.autoReply = parseAutoReply(this.client?.getAccountData(Chat.AUTO_REPLY as never)?.getContent())
  }

  async setAutoReply(patch: Partial<AutoReply>) {
    this.autoReply = parseAutoReply({ ...this.autoReply, ...patch })
    await this.client!.setAccountData(Chat.AUTO_REPLY as never, { ...this.autoReply } as never)
  }

  /** When the current do-not-disturb ends, if it has an end. */
  private dndEnd(): Date | null {
    const manual = this.manualDnd && this.dnd?.until ? new Date(this.dnd.until) : null
    const scheduled = this.quietNow ? scheduleEnd(this.schedule, new Date()) : null
    if (manual && scheduled) return manual > scheduled ? manual : scheduled
    return manual ?? scheduled
  }

  private maybeAutoReply(ev: sdk.MatrixEvent) {
    const c = this.client
    const id = ev.getId()
    const roomId = ev.getRoomId()
    if (!c || !this.ready || !id || !roomId || !this.autoReply.enabled || !this.dndActive) return
    const sender = ev.getSender()
    const content = ev.getContent()
    if (!sender || sender === this.userId || ev.getType() !== 'm.room.message') return
    if (content.msgtype === 'm.notice' || content[Chat.AUTO_FLAG]) return // another auto-reply: never answer, or we could loop
    if (ev.getTs() < Date.now() - 60_000) return // history, not live
    const room = c.getRoom(roomId)
    if (!room || room.getMyMembership() !== 'join') return
    const mentioned = mentionsUser(content, this.userId, c.getUser(this.userId)?.displayName)
    if (!mentioned && !(this.autoReply.dms && this.dmRoomIds().has(roomId))) return
    if (this.autoReplied.has(id)) return
    // At most one reply per room every six hours; the timeline check also covers a reload or another open device.
    const since = Date.now() - 6 * 3600_000
    if (room.getLiveTimeline().getEvents().some((e) => e.getSender() === this.userId && e.getTs() > since && e.getContent()[Chat.AUTO_FLAG])) return
    // And no more than 20 in an hour overall, so a flood of mentions cannot make this a flood of replies.
    this.replySent = this.replySent.filter((t) => t > Date.now() - 3600_000)
    if (this.replySent.length >= 20) return
    this.replySent.push(Date.now())
    this.autoReplied.add(id)
    c.sendMessage(roomId, {
      msgtype: 'm.notice',
      body: replyText(this.autoReply.message, this.dndEnd()),
      'm.relates_to': { 'm.in_reply_to': { event_id: id } },
      'm.mentions': { user_ids: [sender] },
      [Chat.AUTO_FLAG]: true,
    } as never).catch(() => {})
  }
  private autoReplied = new Set<string>()

  private loadSchedule() {
    this.schedule = parseSchedule(this.client?.getAccountData(Chat.SCHEDULE as never)?.getContent())
    this.syncWorkerDnd()
  }

  async setSchedule(patch: Partial<Schedule>) {
    this.schedule = parseSchedule({ ...this.schedule, ...patch })
    await this.client!.setAccountData(Chat.SCHEDULE as never, { ...this.schedule } as never)
    this.syncWorkerDnd()
  }

  /** One-tap replies shown as buttons on push notifications. In the account data, so they follow you between devices. */
  quickReplies = $state<string[]>([...DEFAULT_QUICK])
  private static QUICK = 'ovh.hbenali.tessera.quick_replies'

  private loadQuickReplies() {
    this.quickReplies = parseQuickReplies(this.client?.getAccountData(Chat.QUICK as never)?.getContent())
    this.syncWorkerQuick()
  }

  async setQuickReplies(list: string[]) {
    this.quickReplies = cleanQuickReplies(list)
    await this.client!.setAccountData(Chat.QUICK as never, { replies: this.quickReplies } as never)
    this.syncWorkerQuick()
  }

  /** Give the service worker the quick replies, only while background push is on. */
  private syncWorkerQuick() {
    if (!this.pushOn) return
    storeWorkerQuick($state.snapshot(this.quickReplies)).catch(() => {})
  }

  /** Give the service worker the do-not-disturb settings, only while background push is on. */
  private syncWorkerDnd() {
    if (!this.pushOn) return
    // A plain copy: IndexedDB cannot store the reactive proxy objects that $state makes.
    storeWorkerDnd({ manualUntil: this.dnd ? this.dnd.until : undefined, schedule: $state.snapshot(this.schedule) }).catch(() => {})
  }

  private masterOn() {
    return !!this.client?.pushRules?.global?.override?.some((r) => r.rule_id === '.m.rule.master' && r.enabled)
  }

  private loadDnd() {
    const c = this.client?.getAccountData(Chat.DND as never)?.getContent() as { until?: unknown; master?: unknown } | undefined
    clearTimeout(this.dndTimer)
    if (!c || (c.until !== null && typeof c.until !== 'number')) {
      this.dnd = null
      return
    }
    this.dnd = { until: c.until as number | null, master: c.master === true }
    if (this.dnd.until === null) return
    if (this.dnd.until <= Date.now()) {
      this.endDnd().catch(() => {})
    } else {
      // setTimeout cannot wait longer than about 24 days; check again then.
      this.dndTimer = setTimeout(() => this.loadDnd(), Math.min(this.dnd.until - Date.now(), 2 ** 31 - 1))
    }
  }

  /** Turn do-not-disturb on until a time, or indefinitely with null. */
  async setDnd(until: number | null) {
    const c = this.client!
    let master = this.dnd?.master === true // keep ownership when only changing the end time
    if (this.pushOn && !this.masterOn()) {
      await c.setPushRuleEnabled('global', sdk.PushRuleKind.Override, '.m.rule.master', true)
      master = true
    }
    this.dnd = { until, master }
    this.syncWorkerDnd()
    await c.setAccountData(Chat.DND as never, { ...this.dnd } as never)
    this.loadDnd()
  }

  async endDnd() {
    const c = this.client!
    const owned = this.dnd?.master
    this.dnd = null
    clearTimeout(this.dndTimer)
    this.syncWorkerDnd()
    await c.setAccountData(Chat.DND as never, {} as never)
    if (owned && this.masterOn()) await c.setPushRuleEnabled('global', sdk.PushRuleKind.Override, '.m.rule.master', false)
  }

  /** What I let other people see about me, for every room. Stored as account data so it follows me between devices. */
  privacy = $state({ typing: true, receipts: true, linkPreviews: true })
  private static PRIVACY = 'ovh.hbenali.tessera.privacy'

  private loadPrivacy() {
    const c = this.client?.getAccountData(Chat.PRIVACY as never)?.getContent() as { typing?: unknown; receipts?: unknown; linkPreviews?: unknown } | undefined
    this.privacy = { typing: c?.typing !== false, receipts: c?.receipts !== false, linkPreviews: c?.linkPreviews !== false }
  }

  async setPrivacy(patch: Partial<{ typing: boolean; receipts: boolean; linkPreviews: boolean }>) {
    this.privacy = { ...this.privacy, ...patch }
    await this.client!.setAccountData(Chat.PRIVACY as never, { ...this.privacy } as never)
  }

  /** Rooms where I read quietly: my read state is kept, but other people are not shown that I have read. */
  quietRooms = $state<string[]>([])
  private static QUIET = 'ovh.hbenali.tessera.quiet_rooms'
  isQuiet = (roomId: string) => this.quietRooms.includes(roomId)

  private loadQuiet() {
    const c = this.client?.getAccountData(Chat.QUIET as never)?.getContent() as { rooms?: unknown } | undefined
    this.quietRooms = Array.isArray(c?.rooms) ? c.rooms.filter((r): r is string => typeof r === 'string') : []
  }

  /** Stored as account data, so the choice follows you to your other devices. */
  async setQuiet(roomId: string, on: boolean) {
    const rooms = on ? [...new Set([...this.quietRooms, roomId])] : this.quietRooms.filter((r) => r !== roomId)
    this.quietRooms = rooms
    await this.client!.setAccountData(Chat.QUIET as never, { rooms } as never)
  }

  private readTimer: ReturnType<typeof setTimeout> | undefined
  /** Mark the open room read a moment from now, if the tab is visible: new messages there are being looked at. */
  private readOpenRoomSoon() {
    clearTimeout(this.readTimer)
    this.readTimer = setTimeout(() => {
      const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
      if (!room || document.visibilityState !== 'visible') return
      const last = room.getLiveTimeline().getEvents().findLast((e) => !e.status && e.getId())
      if (last && room.getEventReadUpTo(this.userId) !== last.getId()) void this.sendRead(room.roomId, last)
    }, 600)
  }

  /**
   * Mark a room read up to an event. A quiet room uses a private receipt (m.read.private): the server still counts
   * the room as read for me and my other devices, but no one else sees "seen". The fully-read marker is private anyway.
   */
  private async sendRead(roomId: string, last: sdk.MatrixEvent) {
    const c = this.client!
    if (this.isQuiet(roomId) || !this.privacy.receipts) {
      await c.sendReadReceipt(last, sdk.ReceiptType.ReadPrivate).catch(() => {})
      await c.setRoomReadMarkers(roomId, last.getId()!, undefined, last).catch(() => {})
    } else {
      await c.sendReadReceipt(last).catch(() => {})
    }
  }

  refreshTyping() {
    const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
    this.typing = room
      ? room
          .getMembers()
          .filter((m) => m.typing && m.userId !== this.userId)
          .map((m) => m.name)
      : []
  }

  /** Turn raw events (main timeline or a thread) into display messages, folding in edits and reactions. */
  private build(events: sdk.MatrixEvent[], room: sdk.Room): Msg[] {
    const c = this.client!
    const reactions = new Map<string, Record<string, number>>()
    const reactors = new Map<string, Msg['reactors']>()
    const edits = new Map<string, string>()
    const editContent = new Map<string, Record<string, unknown>>()
    for (const ev of events) {
      const rel = relationOf(ev)
      if (ev.getType() === 'm.reaction' && rel?.event_id && rel.key) {
        const r = reactions.get(rel.event_id) ?? {}
        r[rel.key] = (r[rel.key] ?? 0) + 1
        reactions.set(rel.event_id, r)
        const who = reactors.get(rel.event_id) ?? {}
        const from = ev.getSender() ?? ''
        ;(who[rel.key] ??= []).push({ id: from, name: room.getMember(from)?.name ?? from, eventId: ev.getId() })
        reactors.set(rel.event_id, who)
      } else if (rel?.rel_type === 'm.replace' && ev.getContent()['m.new_content']) {
        edits.set(rel.event_id as string, ev.getContent()['m.new_content'].body)
        editContent.set(rel.event_id as string, ev.getContent()['m.new_content'])
      }
    }
    // Reactions that arrive in the first sync window while their message is older never sit next to it in the list above,
    // so also ask the SDK, which attaches every reaction to its message whatever order things were loaded in.
    const counted = new Set([...reactors.values()].flatMap((r) => Object.values(r).flat().map((u) => u.eventId)))
    for (const ev of events) {
      const id = ev.getId()
      if (!id) continue
      const sorted = room.relations.getChildEventsForEvent(id, sdk.RelationType.Annotation, 'm.reaction')?.getSortedAnnotationsByKey()
      for (const [key, set] of sorted ?? []) {
        for (const re of set) {
          const rid = re.getId()
          if (re.isRedacted() || (rid && counted.has(rid))) continue
          if (rid) counted.add(rid)
          const r = reactions.get(id) ?? {}
          r[key] = (r[key] ?? 0) + 1
          reactions.set(id, r)
          const who = reactors.get(id) ?? {}
          const from = re.getSender() ?? ''
          ;(who[key] ??= []).push({ id: from, name: room.getMember(from)?.name ?? from, eventId: rid ?? undefined })
          reactors.set(id, who)
        }
      }
    }
    const pollVotes = new Map<string, { sender: string; ts: number; selections: string[] }[]>()
    const pollEnds = new Map<string, number>()
    const starters = new Map(events.filter((e) => POLL_START.includes(e.getType())).map((e) => [e.getId(), e]))
    for (const ev of events) {
      const t = ev.getType()
      const target = relationOf(ev)?.event_id as string | undefined
      if (!target || ev.isRedacted()) continue
      if (POLL_RESPONSE.includes(t)) {
        const sel = ev.getContent()['m.selections'] ?? ev.getContent()['org.matrix.msc3381.poll.response']?.answers
        ;(pollVotes.get(target) ?? pollVotes.set(target, []).get(target)!).push({ sender: ev.getSender() ?? '', ts: ev.getTs(), selections: Array.isArray(sel) ? sel.filter((x: unknown) => typeof x === 'string') : [] })
      } else if (POLL_END.includes(t)) {
        const starter = starters.get(target)
        const by = ev.getSender() ?? ''
        // only the poll's author, or someone who may remove messages, can end it
        if (starter && (starter.getSender() === by || canRedactOthers(room.currentState.getStateEvents('m.room.power_levels', '')?.getContent() ?? {}, by))) pollEnds.set(target, Math.min(pollEnds.get(target) ?? Infinity, ev.getTs()))
      }
    }
    const out: Msg[] = []
    for (const ev of events) {
      const encrypted = ev.getType() === 'm.room.encrypted'
      const kind = ev.getType()
      if ((kind !== 'm.room.message' && kind !== 'm.sticker' && !POLL_START.includes(kind) && !encrypted) || ev.isRedacted()) continue
      const content = ev.getContent()
      if (relationOf(ev)?.rel_type === 'm.replace') continue
      const id = ev.getId() ?? ev.getTxnId() ?? String(ev.getTs())
      const sender = ev.getSender() ?? ''
      const bad = (encrypted && ev.isDecryptionFailure()) || content.msgtype === 'm.bad.encrypted'
      // A plain attachment has `url`; one in an encrypted room has `file` (url plus key).
      const file = isEncryptedFile(content.file) ? content.file : undefined
      const mediaMxc: string | undefined = typeof content.url === 'string' ? content.url : file?.url
      const imageMxc: string | undefined = content.msgtype === 'm.image' || kind === 'm.sticker' ? mediaMxc : undefined
      const pollStart = POLL_START.includes(kind) ? parsePollStart(content) : undefined
      const geo = content.msgtype === 'm.location' ? parseGeo(content.geo_uri) : undefined
      const filename = typeof content.filename === 'string' ? content.filename : undefined
      const attachment: Msg['attachment'] =
        (content.msgtype === 'm.file' || content.msgtype === 'm.video') && mediaMxc
          ? {
              mxc: mediaMxc,
              file,
              name: safeFileName(filename ?? (typeof content.body === 'string' ? content.body : undefined)),
              size: Number.isFinite(content.info?.size) ? content.info.size : undefined,
              mimetype: typeof content.info?.mimetype === 'string' ? content.info.mimetype : undefined,
              // Since Matrix 1.10 the body can be a caption for a file that has its own `filename`.
              caption: filename && typeof content.body === 'string' && content.body.trim() && content.body !== filename ? content.body : undefined,
            }
          : undefined
      const rawWave = content['org.matrix.msc1767.audio']?.waveform
      const audio: Msg['audio'] =
        content.msgtype === 'm.audio' && mediaMxc
          ? {
              mxc: mediaMxc,
              file,
              duration: Number.isFinite(content.info?.duration) ? content.info.duration : Number.isFinite(content['org.matrix.msc1767.audio']?.duration) ? content['org.matrix.msc1767.audio'].duration : undefined,
              waveform: Array.isArray(rawWave) ? rawWave.filter((n: unknown): n is number => typeof n === 'number').slice(0, 512) : undefined,
              voice: !!content['org.matrix.msc3245.voice'],
              name: typeof content.body === 'string' ? content.body : 'Audio',
            }
          : undefined
      const replyTo = relationOf(ev)?.['m.in_reply_to']?.event_id as string | undefined
      const info = content.info && typeof content.info === 'object' ? content.info : {}
      const video: Msg['video'] =
        content.msgtype === 'm.video' && mediaMxc
          ? {
              mxc: mediaMxc,
              file,
              w: dim(info.w),
              h: dim(info.h),
              duration: Number.isFinite(info.duration) && info.duration > 0 ? info.duration : undefined,
              mimetype: typeof info.mimetype === 'string' ? info.mimetype : undefined,
              size: Number.isFinite(info.size) ? info.size : undefined,
              thumbMxc: typeof info.thumbnail_url === 'string' && info.thumbnail_url.startsWith('mxc://') ? info.thumbnail_url : undefined,
              thumbFile: isEncryptedFile(info.thumbnail_file) ? info.thumbnail_file : undefined,
            }
          : undefined
      const hash = imageMxc || video ? info['xyz.amorgan.blurhash'] ?? info.blurhash : undefined
      out.push({
        id,
        sender,
        senderName: room.getMember(sender)?.name ?? sender,
        body: bad
          ? t('Cannot decrypt this message. It was probably sent before this device had access to the room keys. Verify this session or restore your recovery key in Settings.')
          : encrypted
            ? t('Decrypting…')
            // Other apps put the quoted message in a reply's plain body ("> <@a:b> text"): the quote is drawn from the
            // original instead, so those lines are not shown a second time.
            : (edits.get(id) ?? (replyTo ? stripReplyFallback(content.body ?? '') : (content.body ?? ''))),
        html: bad || encrypted ? undefined : foreignHtml((editContent.get(id) ?? content) as Record<string, unknown>),
        spoiler: bad || encrypted || sender !== this.userId ? undefined : spoilerSource((editContent.get(id) ?? content) as Record<string, unknown>),
        undecryptable: bad,
        decrypting: encrypted && !bad,
        ts: ev.getTs(),
        mine: sender === this.userId,
        pending: ev.status != null,
        edited: edits.has(id),
        replyTo,
        reactions: reactions.get(id) ?? {},
        reactors: reactors.get(id) ?? {},
        imageMxc,
        imageFile: imageMxc ? file : undefined,
        imageW: imageMxc ? dim(content.info?.w) : undefined,
        imageH: imageMxc ? dim(content.info?.h) : undefined,
        blurhash: blurhashSize(hash) ? (hash as string) : undefined,
        video,
        attachment,
        audio,
        poll: pollStart ? { start: pollStart, tally: tally(pollStart, pollVotes.get(id) ?? [], pollEnds.get(id), this.userId), creator: sender === this.userId } : undefined,
        location: geo ? { ...geo, label: typeof content.body === 'string' ? content.body : 'Location' } : undefined,
        sticker: kind === 'm.sticker',
        threadReplies: ev.isThreadRoot ? (ev.getThread()?.length ?? 0) : 0,
        senderAvatar: room.getMember(sender)?.getMxcAvatarUrl() ?? undefined,
        emote: content.msgtype === 'm.emote',
        pills: bad || encrypted ? undefined : mentionPills(editContent.get(id) ?? content, (uid) => room.getMember(uid)?.name),
        pinned: this.pinnedIds.includes(id),
        mentionsMe: sender !== this.userId && mentionsUser(content, this.userId, this.client?.getUser(this.userId)?.displayName),
      })
    }
    const byId = new Map(events.map((e) => [e.getId() ?? e.getTxnId(), e]))
    // Where each other member has read up to, as an index into this event list. A receipt often sits on an event
    // that is not shown (a reaction, a join), so compare positions instead of asking per message.
    const pos = new Map(events.map((e, i) => [e.getId(), i]))
    const readers = room
      .getJoinedMembers()
      .filter((m) => m.userId !== this.userId)
      .map((m) => ({ m, at: pos.get(room.getEventReadUpTo(m.userId) ?? '') ?? -1, ts: room.getReadReceiptForUserId(m.userId)?.data?.ts }))
      .filter((r) => r.at >= 0)
    // Where I have read up to (an option, on by default): it shows where I stopped, on this device or another one. It is
    // not counted as someone else having seen my messages.
    const me = ui.showMySeen ? room.getMember(this.userId) : null
    // Sending a message means I have read up to it, though no receipt says so (the server sets none for my own events), so
    // my position is the later of my receipt and my last sent message; on my own message it is not drawn (see below).
    const lastSent = events.findLastIndex((e) => e.getSender() === this.userId && !!e.getId()?.startsWith('$'))
    const mine = me ? { m: me, at: Math.max(pos.get(room.getEventReadUpTo(this.userId) ?? '') ?? -1, lastSent), ts: room.getReadReceiptForUserId(this.userId)?.data?.ts } : null
    // Each reader is shown once, on the last shown message at or before their position: that is where they stopped.
    const at = out.map((m) => pos.get(m.id) ?? -1)
    for (const r of mine && mine.at >= 0 ? [...readers, mine] : readers) {
      let i = out.length - 1
      while (i >= 0 && !(at[i] >= 0 && at[i] <= r.at)) i--
      if (i < 0 || out[i].sender === r.m.userId) continue // sending a message already says you saw it
      ;(out[i].seenBy ??= []).push({ id: r.m.userId, name: r.m.name, avatar: r.m.getMxcAvatarUrl() ?? undefined, ts: r.ts, me: r.m.userId === this.userId || undefined })
    }
    // Newest reader first; my own picture always last, so it never stands for someone else having seen a message.
    for (const m of out) m.seenBy?.sort((x, y) => Number(!!x.me) - Number(!!y.me) || (y.ts ?? 0) - (x.ts ?? 0))
    // My message is "seen" once anyone has read at or after it: a receipt on a later event covers the earlier ones.
    const furthest = Math.max(-1, ...readers.map((r) => r.at))
    out.forEach((m) => {
      if (!m.mine) return
      const st = byId.get(m.id)?.status
      m.state = st === 'not_sent' ? 'failed' : m.pending ? 'sending' : (pos.get(m.id) ?? Infinity) <= furthest ? 'seen' : 'sent'
    })
    return out
  }

  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  /** Thread state settles just after its events fire, so refresh a beat later. */
  scheduleRefresh() {
    clearTimeout(this.refreshTimer)
    this.refreshTimer = setTimeout(() => this.refreshMessages(), 120)
  }

  private buildNotices(room: sdk.Room) {
    const out: { id: string; ts: number; text: string }[] = []
    for (const e of room.getLiveTimeline().getEvents()) {
      if (e.getType() !== 'm.room.member') continue
      const text = memberNotice({ sender: e.getSender() ?? '', stateKey: e.getStateKey() ?? '', content: e.getContent(), prev: e.getPrevContent() }, (id) => room.getMember(id)?.name ?? id)
      if (text) out.push({ id: e.getId() ?? String(e.getTs()), ts: e.getTs(), text })
    }
    return out
  }

  private refreshQueued: ReturnType<typeof setTimeout> | undefined
  /** Rebuild the open room's messages once for a burst of changes (a page of history, a batch of decryptions). */
  refreshMessagesSoon() {
    if (this.refreshQueued) return
    this.refreshQueued = setTimeout(() => this.refreshMessages(), 16)
  }

  refreshMessages() {
    clearTimeout(this.refreshQueued)
    this.refreshQueued = undefined
    const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
    if (!this.client || !room) return
    this.pinnedIds = (room.currentState.getStateEvents('m.room.pinned_events', '')?.getContent().pinned as string[] | undefined) ?? []
    this.canPin = room.currentState.maySendStateEvent('m.room.pinned_events', this.userId)
    this.messages = this.build(room.getLiveTimeline().getEvents(), room)
    this.notices = ui.showMembership ? this.buildNotices(room) : []
    this.loadPinned(room)
    this.olderAvailable = this.hasOlder()
    this.members = room
      .getJoinedMembers()
      .map((m) => ({ id: m.userId, name: m.name, avatar: m.getMxcAvatarUrl() ?? undefined, level: m.powerLevel }))
      .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name))
    this.refreshSettings(room)
    this.refreshThread()
  }

  private refreshSettings(room: sdk.Room) {
    const st = room.currentState
    const pl = (st.getStateEvents('m.room.power_levels', '')?.getContent() ?? {}) as PowerLevels
    this.powerLevels = pl
    const me = this.userId
    this.settings = {
      joinRule: ((st.getStateEvents('m.room.join_rules', '')?.getContent().join_rule as string) === 'public' ? 'public' : (st.getStateEvents('m.room.join_rules', '')?.getContent().join_rule as string) === 'knock' ? 'knock' : 'invite') as JoinRule,
      history: ((st.getStateEvents('m.room.history_visibility', '')?.getContent().history_visibility as History | undefined) ?? 'shared'),
      banned: room.getMembersWithMembership('ban').map((m) => ({ id: m.userId, name: m.name, reason: m.events.member?.getContent().reason })),
      can: {
        joinRules: canSetState(pl, me, 'm.room.join_rules'),
        history: canSetState(pl, me, 'm.room.history_visibility'),
        encrypt: canSetState(pl, me, 'm.room.encryption'),
        powerLevels: canSetState(pl, me, 'm.room.power_levels'),
        redact: canRedactOthers(pl, me),
      },
    }
    this.ignored = this.client?.getIgnoredUsers() ?? []
  }

  /** Run a call that may need the account password (user-interactive auth), asking for it only if the server does. */
  private async withPassword<T>(password: string, call: (auth?: sdk.AuthDict) => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (e) {
      const err = e as sdk.MatrixError
      if (err?.httpStatus !== 401 || !err.data?.flows) throw e
      if (!password) throw new Error(t('Enter your account password to confirm'))
      const flows = err.data.flows as { stages: string[] }[]
      if (!flows.some((f) => f.stages.every((st) => st === 'm.login.password')))
        throw new Error(t('Your homeserver asks for a way to confirm that Tessera cannot do yet (for example single sign-on). Use your homeserver\'s own account page.'))
      try {
        return await call({ type: 'm.login.password', identifier: { type: 'm.id.user', user: this.userId }, password, session: err.data.session } as sdk.AuthDict)
      } catch (e2) {
        if ((e2 as sdk.MatrixError)?.httpStatus === 401) throw new Error(t('That password is not right'))
        throw e2
      }
    }
  }

  async loadDevices(): Promise<Device[]> {
    const c = this.client!
    const { devices } = await c.getDevices()
    const crypto = c.getCrypto()
    return Promise.all(
      devices.map(async (d) => ({
        id: d.device_id,
        name: d.display_name ?? '',
        lastIp: d.last_seen_ip,
        lastTs: d.last_seen_ts,
        current: d.device_id === c.getDeviceId(),
        verified: crypto ? !!(await crypto.getDeviceVerificationStatus(this.userId, d.device_id).catch(() => null))?.crossSigningVerified : undefined,
      })),
    )
  }
  async renameDevice(id: string, name: string) {
    await this.client!.setDeviceDetails(id, { display_name: name.trim() })
  }
  async signOutDevices(ids: string[], password: string) {
    await this.withPassword(password, (auth) => this.client!.deleteMultipleDevices(ids, auth))
  }
  async changePassword(current: string, next: string, signOutOthers: boolean) {
    await this.withPassword(current, (auth) => this.client!.setPassword(auth as sdk.AuthDict, next, signOutOthers))
  }
  async deactivateAccount(password: string, erase: boolean) {
    await this.withPassword(password, (auth) => this.client!.deactivateAccount(auth, erase))
    await this.logout()
  }
  async threePids(): Promise<{ medium: string; address: string }[]> {
    return (await this.client!.getThreePids()).threepids.map((t) => ({ medium: t.medium, address: t.address }))
  }
  async removeThreePid(medium: string, address: string) {
    await this.client!.deleteThreePid(medium, address)
  }
  /** The keys of every encrypted room this device can read, as an Element-compatible file protected by a passphrase. */
  async exportKeys(passphrase: string): Promise<string> {
    const crypto = this.client?.getCrypto()
    if (!crypto) throw new Error(t('Encryption is not ready yet'))
    return encryptKeyFile(await crypto.exportRoomKeysAsJson(), passphrase)
  }
  async importKeys(file: string, passphrase: string) {
    const crypto = this.client?.getCrypto()
    if (!crypto) throw new Error(t('Encryption is not ready yet'))
    await crypto.importRoomKeysAsJson(await decryptKeyFile(file, passphrase))
  }

  private cards = new Map<string, Promise<LinkCard | undefined>>()
  /** A card for the first link in a message. The homeserver fetches the page, so this is off in encrypted rooms and can be switched off. */
  linkPreview(body: string): Promise<LinkCard | undefined> {
    const url = firstUrl(body)
    if (!url || !this.client) return Promise.resolve(undefined)
    let p = this.cards.get(url)
    if (!p) {
      p = this.client.getUrlPreview(url, Date.now()).then((r) => toPreview(url, r as Record<string, unknown>), () => undefined)
      this.cards.set(url, p)
    }
    return p
  }

  private eventOf(id: string): sdk.MatrixEvent | undefined {
    return this.client?.getRoom(this.activeRoom ?? '')?.findEventById(id)
  }
  /** Copy a message into another room. Replies, threads and edit markers are left behind. */
  async forwardMessage(id: string, toRoom: string) {
    const ev = this.eventOf(id)
    if (!ev) throw new Error(t('That message is not loaded any more'))
    const r = forwardContent(ev.getContent(), !!this.client!.isRoomEncrypted(toRoom))
    if ('error' in r) throw new Error(r.error)
    await this.client!.sendMessage(toRoom, r.content as never)
  }
  /** Share a message with one conversation: an optional comment first, then the message with "Shared from <author>" above it. */
  async shareMessage(id: string, toRoom: string, comment = '') {
    const ev = this.eventOf(id)
    if (!ev) throw new Error(t('That message is not loaded any more'))
    const sender = ev.getSender() ?? ''
    const author = this.client?.getRoom(this.activeRoom ?? '')?.getMember(sender)?.name ?? sender
    const r = shareContent(ev.getContent(), !!this.client!.isRoomEncrypted(toRoom), author)
    if ('error' in r) throw new Error(r.error)
    if (comment.trim()) await this.client!.sendMessage(toRoom, { msgtype: 'm.text', body: comment, ...richContent(comment) } as never)
    for (const c of r.contents) await this.client!.sendMessage(toRoom, c as never)
  }
  /** The event as the server has it (and, once decrypted, its clear content), for the View source dialog. */
  sourceOf(id: string): string {
    const ev = this.eventOf(id)
    if (!ev) return ''
    const out: Record<string, unknown> = { ...ev.getEffectiveEvent() }
    if (ev.isEncrypted()) out.encrypted_as = ev.getWireContent()
    return JSON.stringify(out, null, 2)
  }
  async removeMessage(id: string, reason?: string) {
    await this.client!.redactEvent(this.activeRoom!, id, undefined, reason?.trim() ? { reason: reason.trim() } : undefined)
  }
  mayRemoveOthers = () => canRedactOthers(this.powerLevels, this.userId)

  mayKick = (id: string) => canKick(this.powerLevels, this.userId, id)
  mayBan = (id: string) => canBan(this.powerLevels, this.userId, id)
  maySetLevel = (id: string, level: number) => canSetLevel(this.powerLevels, this.userId, id, level)
  levelOf = (id: string) => levelOf(this.powerLevels, id)

  async kick(userId: string, reason?: string) {
    await this.client!.kick(this.activeRoom!, userId, reason?.trim() || undefined)
  }
  async ban(userId: string, reason?: string) {
    await this.client!.ban(this.activeRoom!, userId, reason?.trim() || undefined)
  }
  async unban(userId: string) {
    await this.client!.unban(this.activeRoom!, userId)
  }
  async setLevel(userId: string, level: number) {
    await this.client!.sendStateEvent(this.activeRoom!, 'm.room.power_levels' as never, withLevel(this.powerLevels, userId, level) as never, '')
  }
  async setJoinRule(rule: JoinRule) {
    await this.client!.sendStateEvent(this.activeRoom!, 'm.room.join_rules' as never, { join_rule: rule } as never, '')
  }
  async setHistory(v: History) {
    await this.client!.sendStateEvent(this.activeRoom!, 'm.room.history_visibility' as never, { history_visibility: v } as never, '')
  }
  /** Turns on end-to-end encryption. It cannot be turned off again. */
  async enableEncryption() {
    await this.client!.sendStateEvent(this.activeRoom!, 'm.room.encryption' as never, { algorithm: 'm.megolm.v1.aes-sha2' } as never, '')
  }
  async ignoreUser(userId: string, on: boolean) {
    const c = this.client!
    const next = on ? [...new Set([...c.getIgnoredUsers(), userId])] : c.getIgnoredUsers().filter((u) => u !== userId)
    await c.setIgnoredUsers(next)
    this.ignored = next
  }
  /** Tell the homeserver administrators about a message (they decide what to do). */
  async reportEvent(eventId: string, reason: string) {
    await this.client!.reportEvent(this.activeRoom!, eventId, -100, reason.trim())
  }
  async reportRoom(reason: string) {
    await this.client!.http.authedRequest(sdk.Method.Post, `/rooms/${encodeURIComponent(this.activeRoom!)}/report`, undefined, { reason: reason.trim() } as never)
  }
  isIgnored = (id: string) => this.ignored.includes(id)


  refreshThread() {
    const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
    const thread = this.threadRoot ? room?.getThread(this.threadRoot) : null
    if (!room || !this.threadRoot) {
      this.threadMessages = []
      return
    }
    // The root is always part of the thread view, even before the server has replies for it.
    const root = room.findEventById(this.threadRoot)
    const events = thread ? thread.events : root ? [root] : []
    this.threadMessages = this.build(events, room)
  }

  openThread(rootId: string) {
    this.threadRoot = rootId
    this.refreshThread()
  }

  closeThread() {
    this.threadRoot = null
    this.threadMessages = []
  }

  async sendInThread(body: string) {
    if (!this.activeRoom || !this.threadRoot || !body.trim()) return
    await this.client!.sendMessage(this.activeRoom, this.threadRoot, { msgtype: 'm.text', body } as never)
    this.scheduleRefresh()
  }

  /** Saved messages, newest first: ids only (see saved.ts), synced between devices through account data. */
  saved = $state<Saved[]>([])
  private loadSaved() {
    this.saved = parseSaved(this.client?.getAccountData(SAVED_TYPE as never)?.getContent())
  }
  isSaved = (id: string) => this.saved.some((s) => s.event === id)

  /** Save or unsave a message of the open room. The list changes at once and goes back if the server refuses. */
  async setSaved(id: string, on: boolean) {
    const room = this.activeRoom
    if (!room || !id.startsWith('$')) return
    const before = this.saved
    this.saved = toggleSaved(before, room, id, on)
    try {
      await this.client!.setAccountData(SAVED_TYPE as never, { items: $state.snapshot(this.saved) } as never)
    } catch (e) {
      this.saved = before
      throw e
    }
  }

  /** Reminders, soonest first: ids and a time only (see reminders.ts), synced between devices through account data. */
  reminders = $state<Reminder[]>([])
  /** Reminders that came due here, shown until dismissed (newest first). */
  fired = $state<Reminder[]>([])
  private remindTimer: ReturnType<typeof setTimeout> | undefined
  private firing = false
  private loadReminders() {
    this.reminders = parseReminders(this.client?.getAccountData(REMINDERS_TYPE as never)?.getContent())
    void this.checkReminders()
  }
  reminderFor = (id: string) => this.reminders.find((r) => r.event === id)

  private async writeReminders(next: Reminder[]) {
    const before = this.reminders
    this.reminders = next
    try { await this.client!.setAccountData(REMINDERS_TYPE as never, { items: $state.snapshot(next) } as never) } catch (e) { this.reminders = before; throw e }
    void this.checkReminders()
  }
  /** Remind me about a message of the open room at `due`, or cancel its reminder with null. */
  async setReminder(id: string, due: number | null) {
    const room = this.activeRoom
    if (!room || !id.startsWith('$')) return
    if (due !== null && (!Number.isFinite(due) || due <= Date.now())) throw new Error(t('Choose a time in the future'))
    await this.writeReminders(setReminder(this.reminders, room, id, due))
  }
  /** Cancel a reminder, whatever room it is in. */
  cancelReminder = (event: string) => this.writeReminders(this.reminders.filter((r) => r.event !== event))
  dismissFired = (event: string) => { this.fired = this.fired.filter((r) => r.event !== event) }

  /**
   * Fire the reminders that are due, then wait for the next one. Another open device may fire them at the same moment, so
   * the server's copy decides and the fired ones are taken out of it first: each reminder shows once, or at worst on two
   * devices that were open at the same second.
   */
  private async checkReminders() {
    clearTimeout(this.remindTimer)
    const c = this.client
    if (!c) return
    if (dueReminders(this.reminders, Date.now()).length && !this.firing) {
      this.firing = true
      try {
        const server = parseReminders(await c.getAccountDataFromServer(REMINDERS_TYPE as never))
        if (c !== this.client) return // switched to another account meanwhile: these are not its reminders
        const now = Date.now()
        const go = dueReminders(server, now)
        const left = server.filter((r) => r.due > now)
        if (go.length) await c.setAccountData(REMINDERS_TYPE as never, { items: left } as never)
        if (c !== this.client) return
        this.reminders = left
        if (go.length) {
          this.fired = [...go.filter((g) => !this.fired.some((f) => f.event === g.event)), ...this.fired].slice(0, 20)
          void this.notifyReminders(go)
        }
      } catch { /* offline: try again at the next check */ } finally { if (c === this.client) this.firing = false }
    }
    if (c !== this.client) return
    // The next one, checked at least every minute (the clock can jump, and a slept laptop wakes late).
    const next = this.reminders.find((r) => r.due > Date.now())
    this.remindTimer = setTimeout(() => void this.checkReminders(), next ? Math.min(Math.max(next.due - Date.now(), 250), 60_000) : 60_000)
  }

  private async notifyReminders(list: Reminder[]) {
    beep('mention', { force: false })
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const rows = await this.savedDetails(list.map((r) => ({ room: r.room, event: r.event, at: r.due }))).catch(() => [])
    for (const r of rows) {
      const text = r.kind === 'text' ? r.text : r.kind === 'missing' ? t('This message is no longer available') : t('Open it in {room}', { room: r.roomName })
      const n = new Notification(t('Reminder'), { body: `${r.sender ? r.sender + ': ' : ''}${text}`.slice(0, 200), tag: `remind-${r.event}` })
      n.onclick = () => { window.focus(); location.hash = format({ room: r.room, event: r.event }); this.dismissFired(r.event) }
    }
  }

  /** Remove a saved message from the list, whatever room it is in. */
  async unsave(event: string) {
    const before = this.saved
    this.saved = before.filter((s) => s.event !== event)
    try { await this.client!.setAccountData(SAVED_TYPE as never, { items: $state.snapshot(this.saved) } as never) } catch (e) { this.saved = before; throw e }
  }

  /**
   * What the saved messages say, for the list: from the loaded timeline, else fetched and decrypted on this device (the
   * text is never stored with the list). A message that is gone or that this device cannot read says so.
   */
  async savedDetails(items: readonly Saved[]): Promise<{ room: string; event: string; at: number; roomName: string; sender: string; ts: number; text: string; kind: 'text' | 'image' | 'video' | 'file' | 'audio' | 'other' | 'missing' | 'locked' }[]> {
    const c = this.client
    if (!c) return []
    const one = async (s: Saved) => {
      const room = c.getRoom(s.room)
      const base = { ...s, roomName: room?.name ?? s.room, sender: '', ts: 0, text: '' }
      let ev = room?.findEventById(s.event) ?? null
      if (!ev) {
        try {
          ev = new sdk.MatrixEvent(await c.fetchRoomEvent(s.room, s.event))
          await c.decryptEventIfNeeded(ev)
        } catch { return { ...base, kind: 'missing' as const } }
      }
      const sender = ev.getSender() ?? ''
      const who = room?.getMember(sender)?.name ?? c.getUser(sender)?.displayName ?? sender
      if (ev.isRedacted()) return { ...base, sender: who, ts: ev.getTs(), kind: 'missing' as const }
      if (ev.isDecryptionFailure() || ev.getType() === 'm.room.encrypted') return { ...base, sender: who, ts: ev.getTs(), kind: 'locked' as const }
      const content = ev.getContent()
      const kind = ({ 'm.image': 'image', 'm.video': 'video', 'm.file': 'file', 'm.audio': 'audio' } as Record<string, 'image' | 'video' | 'file' | 'audio'>)[String(content.msgtype)] ?? (typeof content.body === 'string' ? 'text' : 'other')
      const body = typeof content.body === 'string' ? content.body : ''
      const text = plainMentions(plainMarkdown(stripReplyFallback(body)), (u) => room?.getMember(u)?.name).slice(0, 300)
      return { ...base, sender: who, ts: ev.getTs(), text, kind }
    }
    const out: Awaited<ReturnType<typeof one>>[] = []
    // A few at a time: a long list must not fire hundreds of requests at once.
    for (let i = 0; i < items.length; i += 6) out.push(...(await Promise.all(items.slice(i, i + 6).map(one))))
    return out
  }

  /** Text of each pinned message, from the loaded timeline or fetched (and decrypted) when it is older. */
  private async loadPinned(room: sdk.Room) {
    const token = ++this.pinToken
    const c = this.client!
    const out: { id: string; sender: string; body: string }[] = []
    for (const id of this.pinnedIds) {
      let ev = room.findEventById(id) ?? null
      if (!ev) {
        try {
          ev = new sdk.MatrixEvent(await c.fetchRoomEvent(room.roomId, id))
          await c.decryptEventIfNeeded(ev)
        } catch { /* not visible to us: show a placeholder */ }
      }
      const body = ev && !ev.isDecryptionFailure() ? ev.getContent().body : undefined
      out.push({ id, sender: ev ? (room.getMember(ev.getSender() ?? '')?.name ?? ev.getSender() ?? '') : '', body: plainMentions(String(body ?? 'Pinned message'), (u) => room.getMember(u)?.name) })
    }
    if (token === this.pinToken) this.pinned = out
  }

  async togglePin(id: string) {
    if (!this.activeRoom) return
    await this.client!.sendStateEvent(this.activeRoom, 'm.room.pinned_events' as never, { pinned: toggled(this.pinnedIds, id) } as never, '')
  }

  /** False once the start of the room's history has been reached. */
  hasOlder(): boolean {
    const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
    return !!room?.getLiveTimeline().getPaginationToken(sdk.Direction.Backward)
  }

  /** Set when the last attempt to page back failed (e.g. the server refused or rate-limited it); cleared by the next success. */
  olderError = $state(false)
  /** The page being loaded: its room, and the time of the oldest event before it (older ones belong to the page). */
  private olderInFlight: { room: string; run: Promise<boolean>; before: number } | null = null

  /**
   * Page back one step in the open room. Resolves true when it worked, false when it failed, so callers that loop
   * stop instead of retrying a room the server will not give. A call made while another is running shares it.
   */
  loadOlder(): Promise<boolean> {
    const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
    if (!room) return Promise.resolve(false)
    if (this.olderInFlight?.room === room.roomId) return this.olderInFlight.run
    if (this.olderInFlight) return this.olderInFlight.run.then(() => this.loadOlder())
    this.loadingOlder = true
    const run = async () => {
      try {
        await this.client!.scrollback(room, 50)
        // Events in an encrypted room arrive sealed; wait for them to be readable so a search sees them.
        await Promise.all(room.getLiveTimeline().getEvents().filter((e) => e.isBeingDecrypted()).map((e) => e.getDecryptionPromise()?.catch(() => {})))
        // The page's events arrived without a rebuild each (see the Timeline listener): show them now, so a caller that
        // looks for an event right after this resolves finds it.
        if (this.activeRoom === room.roomId) this.refreshMessages()
        // A room whose newest events show nothing (reactions, edits) gets its preview and time from the page.
        this.refreshRooms()
        this.olderError = false
        return true
      } catch {
        this.olderError = true
        // Whatever of the page did arrive, and decryptions held back meanwhile, still need showing.
        if (this.activeRoom === room.roomId) this.refreshMessagesSoon()
        return false
      } finally {
        this.loadingOlder = false
        this.olderInFlight = null
        this.olderAvailable = this.hasOlder()
      }
    }
    const flight = { room: room.roomId, before: room.getLiveTimeline().getEvents()[0]?.getTs() ?? Infinity, run: run() }
    this.olderInFlight = flight
    return flight.run
  }

  private messageContent(body: string, replyTo?: string, msgtype: 'm.text' | 'm.emote' = 'm.text'): Record<string, unknown> {
    const content: Record<string, unknown> = { msgtype, body, ...richContent(body) }
    // Structured mentions so the right people are notified even if display names change.
    const ids = this.members.map((m) => m.id).filter((id) => id !== this.userId && body.includes(id))
    if (ids.length) content['m.mentions'] = { user_ids: ids }
    if (replyTo) content['m.relates_to'] = { 'm.in_reply_to': { event_id: replyTo } }
    return content
  }

  async send(body: string, replyTo?: string, msgtype: 'm.text' | 'm.emote' = 'm.text') {
    if (!this.activeRoom || !body.trim()) return
    await this.client!.sendMessage(this.activeRoom, this.messageContent(body, replyTo, msgtype) as never)
  }

  /** Sticker packs: mine (account data), the open room's, and those of rooms I turned on everywhere (MSC2545). */
  stickerPacks = $state<StickerPack[]>([])
  loadStickers() {
    const c = this.client
    if (!c) return
    const packs: StickerPack[] = []
    const mine = parsePack(c.getAccountData(USER_PACK_TYPE as never)?.getContent(), 'user', 'My stickers')
    if (mine) packs.push(mine)
    // The open room's packs, and from the rooms I turned on everywhere only the packs I chose (MSC2545: rooms[room][stateKey]).
    const g = (c.getAccountData('im.ponies.emote_rooms' as never)?.getContent() as { rooms?: Record<string, Record<string, unknown>> } | undefined)?.rooms
    const chosen = new Map<string, Set<string> | 'all'>()
    for (const [id, keys] of Object.entries(g && typeof g === 'object' ? g : {}).slice(0, 30)) chosen.set(id, new Set(keys && typeof keys === 'object' ? Object.keys(keys) : []))
    if (this.activeRoom) chosen.set(this.activeRoom, 'all')
    for (const [id, only] of chosen) {
      const room = c.getRoom(id)
      if (!room) continue
      for (const ev of room.currentState.getStateEvents(ROOM_PACK_TYPE as never) as sdk.MatrixEvent[]) {
        if (only !== 'all' && !only.has(ev.getStateKey() ?? '')) continue
        const p = parsePack(ev.getContent(), `${id}|${ev.getStateKey()}`, room.name)
        if (p) packs.push(p)
      }
    }
    this.stickerPacks = limitPacks(packs)
  }
  /** `room` is the one the picker was opened in: never whichever is open by the time the send happens. */
  async sendSticker(room: string, s: Sticker) {
    if (!room || room !== this.activeRoom) throw new Error(t('The room changed. Open it again to schedule this message.'))
    await this.client!.sendEvent(room, 'm.sticker' as never, stickerContent(s) as never)
  }
  /** Add a picture to my own pack. The file is uploaded as it is: a sticker pack is public to whoever reads the room or account. */
  async addSticker(file: File) {
    const c = this.client!
    if (!file.type.startsWith('image/') || file.size > 2_000_000) throw new Error(t('A sticker must be a picture under 2 MB'))
    const info = await imageInfo(file).catch(() => undefined)
    const { content_uri } = await c.uploadContent(file, { name: file.name, type: file.type })
    const content = c.getAccountData(USER_PACK_TYPE as never)?.getContent() as { images?: Record<string, unknown> } | undefined
    const code = shortcodeFor(file.name, Object.keys(content?.images ?? {}))
    await c.setAccountData(USER_PACK_TYPE as never, withSticker(content, code, content_uri, { w: info?.w, h: info?.h, mimetype: file.type, size: file.size }) as never)
    this.loadStickers()
  }
  async removeSticker(shortcode: string) {
    const c = this.client!
    const content = c.getAccountData(USER_PACK_TYPE as never)?.getContent() as { images?: Record<string, unknown> } | undefined
    if (!content?.images || !(shortcode in content.images)) return
    const { [shortcode]: _gone, ...rest } = content.images
    await c.setAccountData(USER_PACK_TYPE as never, { ...content, images: rest } as never)
    this.loadStickers()
  }

  /** GIF search is off until switched on in Privacy with the person's own Giphy key (see gif.ts). */
  gifPrefs = $state(readGifPrefs(typeof localStorage !== 'undefined' ? localStorage.getItem(GIF_KEY) : null))
  setGifPrefs(p: { on: boolean; key: string }) {
    const next = readGifPrefs(JSON.stringify(p))
    this.gifPrefs = next
    try { localStorage.setItem(GIF_KEY, JSON.stringify({ on: p.on, key: next.key || p.key.trim() })) } catch { /* kept for this visit only */ }
  }
  /** Fetch the chosen GIF and send it from the person's own homeserver, so the room never contacts Giphy. */
  async sendGif(room: string, url: string, title: string) {
    const safe = giphyUrl(url)
    if (!safe) throw new Error(t('That GIF is not available'))
    if (!room || room !== this.activeRoom) throw new Error(t('The room changed. Open it again to schedule this message.'))
    const MAX = 15_000_000
    // no redirects (the host was checked), and the size is held while it downloads, not after
    const res = await fetch(safe, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(20_000) })
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim()
    if (!res.ok || !res.body || !/^image\/(gif|webp)$/.test(type) || Number(res.headers.get('content-length') ?? 0) > MAX) throw new Error(t('That GIF is not available'))
    const parts: Uint8Array[] = []
    let size = 0
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX) { void reader.cancel(); throw new Error(t('That GIF is not available')) }
      parts.push(value)
    }
    if (room !== this.activeRoom) throw new Error(t('The room changed. Open it again to schedule this message.'))
    const name = (title || 'giphy').replace(/[^\w -]+/g, '').trim().slice(0, 40) || 'giphy'
    await this.upload(new File(parts as BlobPart[], `${name}.${type === 'image/webp' ? 'webp' : 'gif'}`, { type }), undefined, room)
  }

  /** The homeserver can hold a message and send it later (delayed events, MSC4140). */
  scheduleOk = $state(false)
  /** My messages waiting to be sent, soonest first, as the homeserver lists them. */
  scheduled = $state<Scheduled[]>([])
  /**
   * What encrypted messages I scheduled said, for the list (the server holds only their ciphertext). In memory only: plain
   * text of an encrypted room is never written to the disk, as with drafts. After a reload the list says "A message you scheduled".
   */
  private scheduledText: Record<string, string> = {}
  async loadScheduled() {
    const c = this.client
    if (!c) return
    try {
      const ok = await c.doesServerSupportUnstableFeature(DELAYED_EVENTS)
      if (c !== this.client) return
      this.scheduleOk = ok
      if (!ok) { this.scheduled = []; return }
      const known = Object.keys(this.scheduledText)
      const answer = await c._unstable_getDelayedEvents('scheduled')
      if (c !== this.client) return
      const list = parseScheduled(answer, this.scheduledText)
      this.scheduled = list
      // forget only what was known before asking and is no longer listed (sent or cancelled), and never on an answer with no list
      const a = answer as { scheduled?: unknown; delayed_events?: unknown }
      if (Array.isArray(a?.scheduled) || Array.isArray(a?.delayed_events)) {
        const gone = new Set(known.filter((id) => !list.some((s) => s.id === id)))
        this.scheduledText = Object.fromEntries(Object.entries(this.scheduledText).filter(([id]) => !gone.has(id)))
      }
    } catch { /* offline or the server is struggling: keep what was shown */ }
  }
  /** Send this text to the open room at `at` (ms), even if no Tessera is open then. Throws what to tell the person. */
  async scheduleSend(room: string, body: string, replyTo: string | undefined, at: number) {
    // the room the person was looking at when they chose: never whichever one is open by the time the answer comes
    if (!room || room !== this.activeRoom || !body.trim()) throw new Error(t('The room changed. Open it again to schedule this message.'))
    const c = this.client!
    const d = delayFor(at, Date.now())
    if ('error' in d) throw new Error(d.error === 'past' ? t('Pick a time at least a few seconds from now') : t('That is too far ahead'))
    try {
      const encrypted = c.isRoomEncrypted(room)
      const r = await c._unstable_sendDelayedEvent(room, d.ms, null, 'm.room.message' as never, this.messageContent(body, replyTo) as never)
      if (encrypted && c === this.client) this.scheduledText = remember(this.scheduledText, r.delay_id, body)
    } catch (e) {
      const data = (e as { data?: Record<string, unknown> })?.data
      if (data?.['org.matrix.msc4140.errcode'] === 'M_MAX_DELAY_EXCEEDED') throw new Error(t('Your homeserver does not hold messages that long. Pick an earlier time.'))
      throw new Error(friendlyError(e))
    }
    await this.loadScheduled()
  }
  async cancelScheduled(id: string) {
    await this.client!._unstable_cancelScheduledDelayedEvent(id)
    await this.loadScheduled()
  }
  async sendScheduledNow(id: string) {
    await this.client!._unstable_sendScheduledDelayedEvent(id)
    await this.loadScheduled()
  }

  /** A message hidden behind a spoiler until it is pressed (/spoiler). */
  async sendSpoiler(text: string, replyTo?: string) {
    if (!this.activeRoom || !text.trim()) return
    const content = spoilerContent(text)
    if (replyTo) content['m.relates_to'] = { 'm.in_reply_to': { event_id: replyTo } }
    await this.client!.sendMessage(this.activeRoom, content as never)
  }

  /** Edit a message; a spoiler stays a spoiler, and its text stays out of the plain bodies. */
  async edit(id: string, body: string, spoiler = false) {
    if (!this.activeRoom) return
    if (spoiler) {
      const next = spoilerContent(body)
      await this.client!.sendMessage(this.activeRoom, {
        msgtype: 'm.text',
        body: '* [Spoiler]',
        format: 'org.matrix.custom.html',
        formatted_body: `* ${next.formatted_body}`,
        'm.new_content': next,
        'm.relates_to': { rel_type: 'm.replace', event_id: id },
      } as never)
      return
    }
    await this.client!.sendMessage(this.activeRoom, {
      msgtype: 'm.text',
      body: `* ${body}`,
      'm.new_content': { msgtype: 'm.text', body, ...richContent(body) },
      'm.relates_to': { rel_type: 'm.replace', event_id: id },
    } as never)
  }

  private pendingEvent(id: string) {
    const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
    // Local echoes live in the timeline itself in this mode (getPendingEvents is only for the detached mode).
    const ev = room?.getLiveTimeline().getEvents().find((e) => e.status !== null && (e.getId() ?? e.getTxnId()) === id)
    return room && ev ? { room, ev } : null
  }

  /** No connection to the homeserver right now (the network is down, or its last sync failed). Messages wait in the outbox. */
  offline = $state(typeof navigator !== 'undefined' && !navigator.onLine)
  /** The browser reports no network at all (as opposed to a network that works while the homeserver does not answer). */
  netDown = $state(typeof navigator !== 'undefined' && !navigator.onLine)
  /** Try to reach the homeserver again now instead of waiting for the next retry. */
  retryNow() { this.client?.retryImmediately(); for (const w of watchers.values()) w.poke() }

  /**
   * A link opened in Tessera (matrix:, matrix.to, Tessera's own address in the matrix.to shape, or a bare id): go to the
   * room or message, or offer to message the person. It never joins or creates anything without a click. With several
   * accounts it opens in the one that is in the room, and asks which when that is not clear; `account` is the answer.
   */
  async openMatrixLink(uri: string, account?: string): Promise<void> {
    const link = parseMatrixLink(uri)
    if (!link) { this.error = t('That Matrix link is not one Tessera can open.'); return }
    if (account && account !== this.userId) {
      if (!this.accounts.some((a) => a.userId === account)) return
      ui.pending = { matrix: uri, account } // picked up by the shell once the other account is ready
      await this.switchTo(account)
      return
    }
    const many = this.accounts.length > 1
    if (link.kind === 'user') {
      if (many && !account) { ui.linkChoice = { uri, label: link.id, joined: [] }; return }
      ui.newPrefill = link.id
      ui.open('dm')
      return
    }
    const target = await this.resolveLink(link)
    if (!target) { this.error = t('Could not find {ref}.', { ref: link.ref }); return }
    if (many && !account && this.client?.getRoom(target.room)?.getMyMembership() !== 'join') {
      const there = await this.othersIn(target.room)
      if (there.length === 1) return this.openMatrixLink(uri, there[0])
      ui.linkChoice = { uri, label: link.ref, joined: there }
      return
    }
    this.routeHint = { room: target.room, label: link.ref, via: target.via, event: link.event }
    const hash = format({ room: target.room, event: link.event })
    if (location.hash === hash) this.applyRoute()
    else location.hash = hash
  }

  /** The room id a link names, and servers that can be asked to join it (the link's own, or the alias's). */
  private async resolveLink(link: Extract<MatrixLink, { kind: 'room' }>): Promise<{ room: string; via: string[] } | null> {
    const serverOf = (id: string) => (id.includes(':') ? [id.slice(id.indexOf(':') + 1)] : [])
    if (!link.ref.startsWith('#')) return { room: link.ref, via: link.via.length ? link.via : serverOf(link.ref) }
    const known = this.client?.getRooms().find((x) => x.getCanonicalAlias() === link.ref || x.getAltAliases().includes(link.ref))
    try {
      const r = await this.client!.getRoomIdForAlias(link.ref)
      return { room: r.room_id, via: link.via.length ? link.via : (r.servers ?? []).slice(0, 8) }
    } catch {
      return known ? { room: known.roomId, via: link.via } : null
    }
  }

  /** The outbox: messages that could not be sent are sent again, oldest first, as soon as the connection is back. */
  async resendUnsent() {
    const c = this.client
    if (!c) return
    const waiting: { ev: sdk.MatrixEvent; room: sdk.Room }[] = []
    for (const room of c.getRooms()) {
      if (room.getMyMembership() !== 'join') continue
      for (const ev of room.getLiveTimeline().getEvents()) if (ev.status === sdk.EventStatus.NOT_SENT) waiting.push({ ev, room })
    }
    waiting.sort((a, b) => a.ev.getTs() - b.ev.getTs())
    for (const { ev, room } of waiting) {
      try { await c.resendEvent(ev, room) } catch { /* it stays "not sent", with its Retry button */ }
    }
    this.refreshMessages()
  }

  /** Send a message that failed again. */
  async retrySend(id: string) {
    const p = this.pendingEvent(id)
    if (p) await this.client!.resendEvent(p.ev, p.room)
    this.refreshMessages()
  }

  /** Give up on a message that failed to send. */
  discardUnsent(id: string) {
    const p = this.pendingEvent(id)
    if (p) this.client!.cancelPendingEvent(p.ev)
    this.refreshMessages()
  }

  /** React with an emoji, or take my own reaction back if I already used it. */
  async react(id: string, key: string) {
    if (!this.activeRoom) return
    const own = [...this.messages, ...this.threadMessages].find((m) => m.id === id)?.reactors[key]?.find((u) => u.id === this.userId)
    if (own?.eventId) {
      await this.client!.redactEvent(this.activeRoom, own.eventId)
      return
    }
    await this.client!.sendEvent(this.activeRoom, 'm.reaction' as never, {
      'm.relates_to': { rel_type: 'm.annotation', event_id: id, key },
    } as never)
  }

  /**
   * Upload a file. In an encrypted room it is encrypted first, so the homeserver stores only ciphertext, and the key goes in
   * the (encrypted) message as `file`; elsewhere it is a plain `url`. `progress` reports bytes sent.
   */
  /** The largest file the homeserver accepts, in bytes; 0 if it does not say. */
  async maxUploadSize(): Promise<number> {
    try {
      return (await this.client!.getMediaConfig())['m.upload.size'] ?? 0
    } catch {
      return 0
    }
  }

  // `room` is the room the file is for, fixed when the send starts: reading the open room later (after the user switched to
  // another one) could upload a file meant for an encrypted room without encrypting it.
  async uploadMedia(blob: Blob, name: string, mimetype: string, progress?: (loaded: number, total: number) => void, room = this.activeRoom): Promise<{ url: string } | { file: EncryptedFile }> {
    const c = this.client!
    const handler = progress ? { progressHandler: (p: { loaded: number; total: number }) => progress(p.loaded, p.total) } : {}
    if (room && c.isRoomEncrypted(room)) {
      const { ciphertext, file } = await encryptAttachment(await blob.arrayBuffer())
      const { content_uri } = await c.uploadContent(new Blob([ciphertext], { type: 'application/octet-stream' }), { name: 'encrypted', type: 'application/octet-stream', ...handler })
      return { file: { ...file, url: content_uri, mimetype } }
    }
    const { content_uri } = await c.uploadContent(blob, { name, type: mimetype, ...handler })
    return { url: content_uri }
  }

  async upload(file: File, progress?: (loaded: number, total: number) => void, room = this.activeRoom) {
    if (!room) return
    const type = file.type || 'application/octet-stream'
    const isImg = type.startsWith('image/')
    // A video the browser can read goes out as a video (with its size, length and a poster frame) so it plays in the chat,
    // here and in other apps; a picture carries its size so its space is reserved before it loads.
    const vid = type.startsWith('video/') ? await videoInfo(file) : undefined
    const img = isImg ? await imageInfo(file) : undefined
    const media = await this.uploadMedia(file, file.name, type, progress, room)
    const info: Record<string, unknown> = { mimetype: type, size: file.size }
    // The blurred preview other apps show while it loads (MSC2448). In an encrypted room it is encrypted with the message.
    if (img) Object.assign(info, { w: img.w, h: img.h }, img.blurhash ? { 'xyz.amorgan.blurhash': img.blurhash } : {})
    if (vid) {
      Object.assign(info, { w: vid.w, h: vid.h, duration: vid.duration || undefined }, vid.blurhash ? { 'xyz.amorgan.blurhash': vid.blurhash } : {})
      if (vid.poster) {
        try {
          const thumb = await this.uploadMedia(vid.poster.blob, 'poster.jpg', 'image/jpeg', undefined, room)
          Object.assign(info, 'url' in thumb ? { thumbnail_url: thumb.url } : { thumbnail_file: thumb.file })
          info.thumbnail_info = { w: vid.poster.w, h: vid.poster.h, mimetype: 'image/jpeg', size: vid.poster.blob.size }
        } catch { /* the video goes without a poster */ }
      }
    }
    await this.client!.sendMessage(room, {
      msgtype: isImg ? 'm.image' : vid ? 'm.video' : 'm.file',
      body: file.name,
      ...media,
      info,
    } as never)
  }

  /** Send a recorded voice message (MSC3245 voice, with the MSC1767 audio details other clients read for the waveform). */
  async sendVoice(rec: { blob: Blob; duration: number; waveform: number[]; mimetype: string }, progress?: (loaded: number, total: number) => void) {
    if (!this.activeRoom) return
    const media = await this.uploadMedia(rec.blob, 'voice-message', rec.mimetype, progress)
    await this.client!.sendMessage(this.activeRoom, {
      msgtype: 'm.audio',
      body: 'Voice message',
      ...media,
      info: { mimetype: rec.mimetype, size: rec.blob.size, duration: Math.round(rec.duration) },
      'org.matrix.msc3245.voice': {},
      'org.matrix.msc1767.audio': { duration: Math.round(rec.duration), waveform: rec.waveform },
    } as never)
  }

  setTyping(on: boolean) {
    if (!this.privacy.typing) return // typing notifications are switched off
    if (this.activeRoom) this.client?.sendTyping(this.activeRoom, on, 5000).catch(() => {})
  }

  async createRoom(name: string, encrypted = true) {
    const r = await this.client!.createRoom({
      name,
      preset: sdk.Preset.PrivateChat,
      initial_state: encrypted
        ? [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }]
        : [],
    })
    this.openRoom(r.room_id)
  }

  private notified = new Set<string>()

  /** Desktop notification for a live message in a room you are not looking at. */
  private maybeNotify(ev: sdk.MatrixEvent) {
    if (this.dndActive) return
    const c = this.client
    const id = ev.getId()
    if (!c || !this.ready || !id || this.notified.has(id)) return
    if (ev.getSender() === this.userId || ev.getType() !== 'm.room.message') return
    if (ev.getTs() < Date.now() - 60_000) return // history, not live
    if (!document.hidden && ev.getRoomId() === this.activeRoom) return
    // The push rules decide, so a muted room stays silent and a mentions-only room only sounds for a mention.
    const actions = c.getPushActionsForEvent(ev)
    if (!actions?.notify) return
    this.notified.add(id)
    beep(actions.tweaks?.highlight ? 'mention' : 'message', { room: ev.getRoomId() ?? undefined })
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const room = c.getRoom(ev.getRoomId())
    const body = ev.getContent().msgtype === 'm.text' ? plainMarkdown(plainMentions(ev.getContent().body, (id) => room?.getMember(id)?.name)) : t('Sent an attachment')
    const n = new Notification(room?.name ?? 'Tessera', { body: `${room?.getMember(ev.getSender() ?? '')?.name ?? ''}: ${body}`, tag: ev.getRoomId() ?? undefined })
    n.onclick = () => { window.focus(); if (ev.getRoomId()) this.openRoom(ev.getRoomId()!) }
  }

  /**
   * Per-room notification level as ordinary push rules, so other clients agree:
   * mentions = room rule with no actions; mute = override rule matching the room (beats mention rules).
   */
  /** Mark everything in a room as read, for me and for the unread badge on other devices. */
  async markRead(roomId: string) {
    const room = this.client?.getRoom(roomId)
    const last = room?.getLiveTimeline().getEvents().at(-1)
    if (!room) return
    if (this.rooms.find((r) => r.id === roomId)?.markedUnread) await this.setMarkedUnread(roomId, false)
    if (!last) return
    await this.sendRead(roomId, last)
    this.refreshRooms()
  }

  /** Flag a room as unread (or clear it) without touching read receipts. */
  /** Change a room's layout or accent; null puts it back to the default. */
  async setRoomTheme(roomId: string, patch: { layout?: Layout | null; accent?: string | null }) {
    const cur = this.rooms.find((r) => r.id === roomId)?.theme ?? {}
    await this.client!.setRoomAccountData(roomId, ROOM_THEME as never, mergeRoomTheme(cur, patch) as never)
    this.refreshRooms()
  }

  async setMarkedUnread(roomId: string, on: boolean) {
    const c = this.client!
    await c.setRoomAccountData(roomId, 'm.marked_unread' as never, { unread: on } as never)
    await c.setRoomAccountData(roomId, 'com.famedly.marked_unread' as never, { unread: on } as never).catch(() => {})
    this.refreshRooms()
  }

  /** Mark many rooms as read, a few at a time so the homeserver is not flooded. Returns how many were cleared. */
  async markAllRead(roomIds: string[]): Promise<number> {
    const todo = roomIds.filter((id) => { const r = this.rooms.find((x) => x.id === id); return r && (r.unread > 0 || r.markedUnread) })
    for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map((id) => this.markRead(id).catch(() => {})))
    return todo.length
  }

  /** Words that notify me wherever they appear (standard push rules). */
  keywords = $state<string[]>([])
  refreshKeywords() {
    this.keywords = readKeywords(this.client?.pushRules?.global?.content as never)
  }
  async addKeyword(word: string) {
    const k = normalizeKeyword(word)
    await this.client!.addPushRule('global', 'content' as never, keywordRuleId(k), { pattern: k, actions: keywordActions() } as never)
    this.keywords = [...this.keywords, k]
  }
  async removeKeyword(word: string) {
    await this.client!.deletePushRule('global', 'content' as never, keywordRuleId(word))
    this.keywords = this.keywords.filter((w) => w !== word)
  }

  async setLowPriority(roomId: string, on: boolean) {
    if (on) {
      await this.client!.setRoomTag(roomId, 'm.lowpriority', { order: 0.5 })
      await this.client!.deleteRoomTag(roomId, 'm.favourite').catch(() => {}) // a room is either one or the other
    } else await this.client!.deleteRoomTag(roomId, 'm.lowpriority')
  }

  async setFavourite(roomId: string, on: boolean) {
    if (on) await this.client!.deleteRoomTag(roomId, 'm.lowpriority').catch(() => {})
    if (on) await this.client!.setRoomTag(roomId, 'm.favourite', { order: 0.5 })
    else await this.client!.deleteRoomTag(roomId, 'm.favourite')
  }

  roomNotifs(roomId: string): 'all' | 'mentions' | 'mute' {
    const rules = this.client?.pushRules?.global
    if (rules?.override?.some((r) => r.enabled && r.rule_id === roomId)) return 'mute'
    return rules?.room?.some((r) => r.enabled && r.rule_id === roomId && r.actions.length === 0) ? 'mentions' : 'all'
  }

  private notifQueue: Promise<unknown> = Promise.resolve()

  /** Changes run one after another: each is several requests, and quick clicks must not interleave. */
  setRoomNotifs(roomId: string, level: 'all' | 'mentions' | 'mute'): Promise<void> {
    const run = this.notifQueue.then(() => this.applyRoomNotifs(roomId, level))
    this.notifQueue = run.catch(() => {})
    return run
  }

  private async applyRoomNotifs(roomId: string, level: 'all' | 'mentions' | 'mute') {
    const c = this.client!
    // The cached rules lag behind the server, so PUT/DELETE rather than trusting them.
    const drop = (kind: string) => c.deletePushRule('global', kind as never, roomId).catch(() => {})
    if (level === 'mute') {
      await c.addPushRule('global', 'override' as never, roomId, {
        actions: [],
        conditions: [{ kind: 'event_match', key: 'room_id', pattern: roomId }],
      } as never)
      await drop('room')
    } else if (level === 'mentions') {
      await c.addPushRule('global', 'room' as never, roomId, { actions: [] })
      await drop('override')
    } else {
      await drop('room')
      await drop('override')
    }
    this.refreshRooms()
  }

  presenceOf = (id: string): Presence | undefined => this.presence[id] ?? (this.client?.getUser(id)?.presence as Presence | undefined)

  private profiles = new Map<string, Promise<{ name: string; avatar?: string }>>()
  /** Name and avatar of anyone, from the homeserver, for people who are not in the open room. Cached. */
  profileOf(id: string): Promise<{ name: string; avatar?: string }> {
    let p = this.profiles.get(id)
    if (!p) {
      p = this.client!.getProfileInfo(id).then((r) => ({ name: r.displayname || id, avatar: r.avatar_url }))
      p.catch(() => this.profiles.delete(id))
      this.profiles.set(id, p)
    }
    return p
  }

  /** Load my own display name and avatar; the sidebar shows them. */
  async loadProfile() {
    const c = this.client
    try {
      const p = await c!.getProfileInfo(this.userId)
      if (c !== this.client) return // switched to another account meanwhile
      this.me = { name: p.displayname || this.userId, avatar: p.avatar_url }
      const mine = this.activeAccount() // gone if the account was just signed out: never write a half account back
      if (mine) { saveAccounts(upsert(readAccounts(), { ...mine, name: this.me.name, avatar: this.me.avatar })); this.accounts = readAccounts() }
    } catch {
      if (c === this.client) this.me = { name: this.userId }
    }
  }

  async setMyAvatar(file: File) {
    const { content_uri } = await this.client!.uploadContent(file, { name: file.name })
    await this.client!.setAvatarUrl(content_uri)
    await this.loadProfile()
  }

  async setMyName(name: string) {
    await this.client!.setDisplayName(name.trim())
    await this.loadProfile()
  }

  /** Change my status. It is also sent with every sync, otherwise the next sync would put it back to online. */
  async setStatus(p: Presence) {
    this.myStatus = p
    try {
      localStorage.setItem(PRESENCE_KEY, p)
    } catch {
      /* not persisted in private mode */
    }
    const c = this.client
    if (!c) return
    await c.setSyncPresence(p as never).catch(() => {})
    await c.setPresence({ presence: p as never }).catch(() => {})
    this.presence[this.userId] = p
  }

  /** Every pusher on the account (this browser's and the other devices' that turned background notifications on). */
  pushers = $state<Pusher[]>([])

  /** Is a pusher registered on the homeserver for this browser's subscription? Also keeps the service worker's session fresh. */
  async refreshPush() {
    try {
      const c = this.client
      const sub = await currentSubscription()
      const { pushers } = await c!.getPushers()
      if (c !== this.client) return // switched to another account meanwhile
      this.pushers = pushers as unknown as Pusher[]
      this.pushOn = !!sub && pushers.some((p) => p.app_id === PUSH_APP_ID && p.pushkey === sub.p256dh)
      if (this.pushOn) {
        await this.storeSession()
        this.syncWorkerDnd()
        this.syncWorkerQuick()
        // Registrations made before devices were named all say "Tessera in a browser": give this browser's a name that tells it apart.
        const mine = pushers.find((p) => p.app_id === PUSH_APP_ID && p.pushkey === sub!.p256dh)
        const name = thisDeviceName()
        if (mine && mine.device_display_name !== name) {
          await this.client!.setPusher({ ...mine, device_display_name: name, append: true } as never).then(
            () => { this.pushers = this.pushers.map((p) => (p === (mine as unknown) ? { ...p, device_display_name: name } : p)) },
            () => { /* best effort: the list just keeps the old name */ },
          )
        }
      }
    } catch {
      this.pushOn = false
    }
  }

  private storeSession() {
    return storePushSession({ baseUrl: this.client!.getHomeserverUrl(), accessToken: this.client!.getAccessToken()!, userId: this.userId })
  }

  /** Subscribe this browser and tell the homeserver to send events to the push gateway. Needs notification permission. */
  async enablePush(cfg: PushConfig) {
    if (Notification.permission !== 'granted') throw new Error(t('Notifications are not allowed in this browser'))
    const sub = await subscribe(cfg)
    await this.storeSession()
    await this.client!.setPusher({
      kind: 'http',
      app_id: PUSH_APP_ID,
      app_display_name: 'Tessera',
      device_display_name: thisDeviceName(),
      pushkey: sub.p256dh,
      lang: navigator.language || 'en',
      // Only the event id travels through the gateway; the service worker fetches the text itself.
      data: { url: cfg.gateway, format: 'event_id_only', endpoint: sub.endpoint, auth: sub.auth, events_only: true, default_payload: { user_id: this.userId } },
      append: true,
    } as never)
    this.pushOn = true
    this.syncWorkerDnd()
    this.syncWorkerQuick()
    void this.refreshPush()
  }

  /** Take another device off the list: it stops getting pushes until it turns background notifications on again. */
  async removePusher(pushkey: string) {
    await this.client!.setPusher({ kind: null, app_id: PUSH_APP_ID, pushkey } as never)
    await this.refreshPush()
  }

  async disablePush() {
    const sub = await currentSubscription().catch(() => null)
    if (sub) await this.client?.setPusher({ kind: null, app_id: PUSH_APP_ID, pushkey: sub.p256dh } as never).catch(() => {})
    await unsubscribe().catch(() => {})
    await storePushSession(null, this.userId).catch(() => {})
    await storeWorkerDnd(null).catch(() => {})
    await storeWorkerQuick(null).catch(() => {})
    this.pushOn = false
    void this.refreshPush()
  }

  /** Display name for a user id, if the room or the client knows it. */
  nameOf = (id: string): string | undefined =>
    this.members.find((m) => m.id === id)?.name ?? this.client?.getUser(id)?.displayName ?? undefined

  private otherMember(room: sdk.Room) {
    return room.getJoinedMembers().find((m) => m.userId !== this.userId)
  }

  private media = new Map<string, Promise<string>>()

  /** Thumbnail of an mxc:// image as a blob URL; authenticated media cannot be used in a bare <img src>. */
  thumb(mxc: string, size: number, method: 'crop' | 'scale' = 'crop'): Promise<string> {
    const key = `${mxc}@${size}${method}`
    let hit = this.media.get(key)
    if (!hit) {
      const c = this.client!
      const url = c.mxcUrlToHttp(mxc, size * 2, size * 2, method, false, true, true)
      hit = url
        ? fetch(url, { headers: { Authorization: `Bearer ${c.getAccessToken()}` } }).then((r) => {
            if (!r.ok) throw new Error(String(r.status))
            return r.blob().then((b) => URL.createObjectURL(b))
          })
        : Promise.reject(new Error('no url'))
      hit.catch(() => this.media.delete(key))
      this.media.set(key, hit)
    }
    return hit
  }

  /** A thumbnail as a Blob, straight from the homeserver (no blob: URL in between, which a strict page policy can refuse to fetch). */
  async thumbBlob(mxc: string, size: number, method: 'crop' | 'scale' = 'crop'): Promise<Blob> {
    const c = this.client!
    const url = c.mxcUrlToHttp(mxc, size * 2, size * 2, method, false, true, true)
    if (!url) throw new Error('no url')
    const r = await fetch(url, { headers: { Authorization: `Bearer ${c.getAccessToken()}` } })
    if (!r.ok) throw new Error(String(r.status))
    return r.blob()
  }

  /**
   * A URL the player can stream an unencrypted video from, through the service worker (see sw.js), or undefined when no
   * worker controls the page (the first visit, a private window): the video is then downloaded first, as before.
   */
  async streamUrl(mxc: string, mimetype?: string): Promise<string | undefined> {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null
    const c = this.client
    const url = c?.mxcUrlToHttp(mxc, undefined, undefined, undefined, false, true, true)
    const token = c?.getAccessToken()
    if (!sw || !url || !token || typeof crypto?.randomUUID !== 'function') return undefined
    const id = crypto.randomUUID()
    const ch = new MessageChannel()
    const answer = new Promise<unknown>((resolve) => {
      ch.port1.onmessage = (e) => resolve(e.data)
      setTimeout(() => resolve('timeout'), 2000)
    })
    sw.postMessage({ type: 'stream', id, url, token, mimetype }, [ch.port2])
    return (await answer) === 'ok' ? `/stream/${id}` : undefined
  }
  /** The player is gone: the worker forgets the stream. */
  endStream(src: string) {
    const id = /^\/stream\/([0-9a-f-]{36})$/.exec(src)?.[1]
    if (id) navigator.serviceWorker?.controller?.postMessage({ type: 'stream-end', id })
  }

  private originals = new Map<string, Promise<Blob>>()

  /** The full-size file, for the image viewer, audio and downloads. Kept for the session so paging back and forth is instant. */
  original(mxc: string, file?: EncryptedFile, keep = true): Promise<Blob> {
    let hit = this.originals.get(mxc)
    if (!hit) {
      const c = this.client!
      const url = c.mxcUrlToHttp(mxc, undefined, undefined, undefined, false, true, true)
      hit = url
        ? fetch(url, { headers: { Authorization: `Bearer ${c.getAccessToken()}` } }).then((r) => {
            if (!r.ok) throw new Error(String(r.status))
            // In an encrypted room the server holds ciphertext: check it against its hash and decrypt it here.
            return file ? r.arrayBuffer().then((buf) => decryptAttachment(buf, file)).then((plain) => new Blob([plain], { type: file.mimetype ?? 'application/octet-stream' })) : r.blob()
          })
        : Promise.reject(new Error('no url'))
      hit.catch(() => this.originals.delete(mxc))
      // A download is not kept: a large file would otherwise sit in memory for the rest of the session.
      if (keep) this.originals.set(mxc, hit)
    }
    return hit
  }

  async setRoomAvatar(roomId: string, file: File) {
    const { content_uri } = await this.client!.uploadContent(file, { name: file.name })
    await this.client!.sendStateEvent(roomId, 'm.room.avatar' as never, { url: content_uri } as never, '')
  }

  async setRoomName(roomId: string, name: string) {
    await this.client!.setRoomName(roomId, name.trim())
  }

  async setRoomTopic(roomId: string, topic: string) {
    await this.client!.setRoomTopic(roomId, topic.trim())
  }

  canEditRoom(roomId: string): boolean {
    const room = this.client?.getRoom(roomId)
    return !!room?.currentState.maySendStateEvent('m.room.name', this.userId)
  }

  async deleteMessage(id: string) {
    if (this.activeRoom) await this.client!.redactEvent(this.activeRoom, id)
  }

  async searchUsers(term: string): Promise<{ id: string; name: string; avatar?: string }[]> {
    const r = await this.client!.searchUserDirectory({ term, limit: 8 })
    return r.results.filter((u) => u.user_id !== this.userId).map((u) => ({ id: u.user_id, name: u.display_name || u.user_id, avatar: u.avatar_url }))
  }

  /** Open the existing direct chat with a user, or create an encrypted one. */
  async startDM(userId: string) {
    const c = this.client!
    const direct = (c.getAccountData('m.direct' as never)?.getContent() ?? {}) as Record<string, string[]>
    const existing = (direct[userId] ?? []).find((rid) => c.getRoom(rid)?.getMyMembership() === 'join')
    if (existing) return this.openRoom(existing)
    const r = await c.createRoom({
      is_direct: true,
      invite: [userId],
      preset: sdk.Preset.TrustedPrivateChat,
      initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }],
    })
    await c.setAccountData('m.direct' as never, { ...direct, [userId]: [...(direct[userId] ?? []), r.room_id] } as never)
    this.openRoom(r.room_id)
  }

  /** Search messages already loaded on this device. Works in encrypted rooms because it reads decrypted events locally. */
  searchMessages(term: string, limit = 20, onlyRoom?: string): MessageHit[] {
    const q = term.trim().toLowerCase()
    const c = this.client
    if (q.length < 2 || !c) return []
    const hits: MessageHit[] = []
    for (const room of c.getRooms()) {
      if (room.getMyMembership() !== 'join' || (onlyRoom && room.roomId !== onlyRoom)) continue
      for (const ev of room.getLiveTimeline().getEvents()) {
        if (ev.getType() !== 'm.room.message' || ev.isRedacted()) continue
        const content = ev.getContent()
        if (relationOf(ev)?.rel_type === 'm.replace') continue
        const body: string = typeof content.body === 'string' ? content.body : ''
        const i = body.toLowerCase().indexOf(q)
        if (i < 0) continue
        hits.push({
          roomId: room.roomId,
          roomName: room.name,
          eventId: ev.getId() ?? '',
          sender: room.getMember(ev.getSender() ?? '')?.name ?? ev.getSender() ?? '',
          senderId: ev.getSender() ?? undefined,
          snippet: (i > 30 ? '…' : '') + body.slice(Math.max(0, i - 30), i + 70),
          ts: ev.getTs(),
          ...hitFacts(content, this.userId, c.getUser(this.userId)?.displayName),
        })
      }
    }
    return hits.sort((a, b) => b.ts - a.ts).slice(0, limit)
  }

  /** Search the homeserver's index. It cannot see inside encrypted rooms, which searchMessages covers on this device. */
  async searchServer(term: string, limit = 20): Promise<MessageHit[]> {
    return (await this.serverSearch(term, limit)).hits
  }

  /** One room's search: the homeserver's index plus a token for the next page. Not available for encrypted rooms. */
  searchRoom(roomId: string, term: string, nextBatch?: string, opts: { sender?: string; media?: boolean } = {}, limit = 25) {
    return this.serverSearch(term, limit, roomId, nextBatch, opts)
  }

  private async serverSearch(term: string, limit: number, roomId?: string, nextBatch?: string, opts: { sender?: string; media?: boolean } = {}): Promise<{ hits: MessageHit[]; next?: string }> {
    const q = term.trim()
    const c = this.client
    if (q.length < 2 || !c) return { hits: [] }
    const r = await c.search({
      next_batch: nextBatch,
      body: {
        search_categories: {
          room_events: {
            search_term: q,
            keys: ['content.body'],
            order_by: 'recent',
            filter: { limit, ...(roomId ? { rooms: [roomId] } : {}), ...(opts.sender ? { senders: [opts.sender] } : {}), ...(opts.media ? { contains_url: true } : {}) },
            event_context: { before_limit: 0, after_limit: 0, include_profile: true },
          },
        },
      },
    } as never)
    const lower = q.toLowerCase()
    const out: MessageHit[] = []
    for (const x of r.search_categories?.room_events?.results ?? []) {
      const e = x.result
      const content = e.content as { body?: unknown; 'm.relates_to'?: { rel_type?: string } }
      if (content['m.relates_to']?.rel_type === 'm.replace' || typeof content.body !== 'string') continue
      const body = content.body
      const i = Math.max(0, body.toLowerCase().indexOf(lower))
      const room = c.getRoom(e.room_id)
      out.push({
        roomId: e.room_id,
        roomName: room?.name ?? e.room_id,
        eventId: e.event_id,
        sender: x.context?.profile_info?.[e.sender]?.displayname ?? room?.getMember(e.sender)?.name ?? e.sender,
        senderId: e.sender,
        snippet: (i > 30 ? '…' : '') + body.slice(Math.max(0, i - 30), i + 70),
        ts: e.origin_server_ts,
        ...hitFacts(content as Record<string, unknown>, this.userId, c.getUser(this.userId)?.displayName),
      })
    }
    return { hits: out, next: r.search_categories?.room_events?.next_batch }
  }

  async openMessage(hit: MessageHit) {
    await this.openRoom(hit.roomId)
    // A server hit can be older than the loaded window: page back until it appears, within reason.
    const room = this.client?.getRoom(hit.roomId)
    for (let i = 0; room && i < 40 && !room.findEventById(hit.eventId) && this.hasOlder(); i++) if (!(await this.loadOlder())) break
    this.refreshMessages()
    this.focusEvent = hit.eventId
  }

  /** Go to a message in the open room (a replied-to one, say), paging back while it is not loaded yet. */
  async jumpToEvent(id: string) {
    const room = this.client?.getRoom(this.activeRoom ?? '')
    if (!room) return
    for (let i = 0; i < 60 && !this.messages.some((m) => m.id === id) && this.hasOlder(); i++) if (!(await this.loadOlder())) break
    this.refreshMessages()
    if (this.messages.some((m) => m.id === id)) this.focusEvent = id
  }

  /** Go to the first message I have not read, paging back if the read marker is older than what is loaded. */
  async jumpToFirstUnread(): Promise<'ok' | 'none'> {
    const room = this.client?.getRoom(this.activeRoom ?? '')
    if (!room) return 'none'
    const readUpTo = room.getEventReadUpTo(this.userId) ?? undefined
    for (let i = 0; i < 60; i++) {
      const r = firstUnread(this.messages.filter((m) => !m.pending), readUpTo)
      if (r === 'none') return 'none'
      if (r !== 'older') { this.focusEvent = r.id; return 'ok' }
      if (!this.hasOlder()) { this.focusEvent = this.messages[0]?.id ?? null; return 'ok' }
      if (!(await this.loadOlder())) break
    }
    return 'none'
  }

  /** Go to the first message on or after a date, asking the server which event that is. */
  async jumpToDate(ts: number) {
    const c = this.client!
    const room = c.getRoom(this.activeRoom ?? '')
    if (!room) return
    const { event_id } = await c.timestampToEvent(room.roomId, ts, sdk.Direction.Forward)
    for (let i = 0; i < 80 && !room.findEventById(event_id) && this.hasOlder(); i++) if (!(await this.loadOlder())) break
    this.refreshMessages()
    // The server answers with any event (often a join or the room's creation): land on the first message shown at or after it.
    const at = room.findEventById(event_id)?.getTs() ?? ts
    const target = this.messages.find((m) => !m.pending && m.ts >= at) ?? this.messages.at(-1)
    this.focusEvent = target?.id ?? null
  }

  async createPoll(question: string, answers: string[], disclosed: boolean, max: number) {
    await this.client!.sendEvent(this.activeRoom!, 'm.poll.start' as never, pollContent(question.trim(), answers.map((a) => a.trim()), disclosed, max) as never)
  }
  async votePoll(pollId: string, selections: string[]) {
    await this.client!.sendEvent(this.activeRoom!, 'm.poll.response' as never, { 'm.relates_to': { rel_type: 'm.reference', event_id: pollId }, 'm.selections': selections } as never)
  }
  async endPoll(pollId: string) {
    await this.client!.sendEvent(this.activeRoom!, 'm.poll.end' as never, { 'm.relates_to': { rel_type: 'm.reference', event_id: pollId }, 'm.text': [{ mimetype: 'text/plain', body: 'The poll has ended.' }] } as never)
  }
  /** Send where I am, as a standard location message. */
  async sendLocation(lat: number, lon: number, accuracy?: number) {
    const geo = `geo:${lat.toFixed(6)},${lon.toFixed(6)}${accuracy ? `;u=${Math.round(accuracy)}` : ''}`
    await this.client!.sendMessage(this.activeRoom!, { msgtype: 'm.location', body: `Location ${lat.toFixed(5)}, ${lon.toFixed(5)}`, geo_uri: geo } as never)
  }

  /** Put text shared from another app into a room's message box, then open the room. */
  async shareTo(roomId: string, text: string, files = false) {
    const encrypted = this.rooms.find((r) => r.id === roomId)?.encrypted
    if (text) { setDraft(roomId, text, !encrypted); ui.draftRev++ }
    try { sessionStorage.removeItem(SHARE_KEY); sessionStorage.removeItem('tessera.share.files') } catch { /* nothing to clear */ }
    if (files) ui.incomingFiles = await takeShared()
    await this.openRoom(roomId)
  }

  async leaveRoom(id: string) {
    await this.client!.leave(id)
    if (this.activeRoom === id) this.closeRoom()
    this.refreshRooms()
  }

  async invite(userId: string) {
    if (this.activeRoom) await this.client!.invite(this.activeRoom, userId)
  }

  /** /invite: work out who is meant (a full id, or a name found in the user directory), check, invite, and say who. */
  async invitePerson(arg: string): Promise<string> {
    const room = this.activeRoom ? this.client?.getRoom(this.activeRoom) : null
    if (!room) throw new Error(t('Open a room first'))
    const target = inviteTarget(arg)
    if (!target) throw new Error(t('Say who to invite: /invite @person'))
    let who: { id: string; name: string }
    if ('id' in target) who = { id: target.id, name: this.nameOf(target.id) ?? target.id }
    else {
      const found = await this.searchUsers(target.search)
      const lower = target.search.toLowerCase()
      const exact = found.filter((u) => u.name.toLowerCase() === lower || u.id.toLowerCase().startsWith(`@${lower}:`))
      const pool = exact.length ? exact : found
      if (!pool.length) throw new Error(t('No one found for “{name}”. Try their full Matrix id, like @name:server.', { name: target.search }))
      if (pool.length > 1) throw new Error(t('More than one person matches “{name}”: {list}. Use the full Matrix id.', { name: target.search, list: pool.slice(0, 4).map((u) => `${u.name} (${u.id})`).join(', ') }))
      who = pool[0]
    }
    const state = room.getMember(who.id)?.membership
    if (state === 'join') throw new Error(`${who.name} is already in this room`)
    if (state === 'invite') throw new Error(`${who.name} has already been invited`)
    await this.client!.invite(room.roomId, who.id)
    return who.name
  }

  async acceptInvite(id: string) {
    await this.client!.joinRoom(id)
    this.openRoom(id)
  }

  async declineInvite(id: string) {
    await this.client!.leave(id)
  }

  /** Search the homeserver's public room directory (or another server's, with "term @ server"). */
  async searchDirectory(input: string): Promise<PublicRoom[]> {
    const { term, server } = splitServer(input)
    const r = await this.client!.publicRooms({ limit: 40, server, filter: term ? { generic_search_term: term } : undefined })
    return rank(r.chunk.map((x) => toPublicRoom(x as never)), new Set(this.rooms.map((x) => x.id)))
  }

  /** Ask to join a room that is not open to everyone; a moderator has to accept. */
  async knock(roomIdOrAlias: string, reason?: string, viaServers: string[] = []) {
    const opts = { ...(reason?.trim() ? { reason: reason.trim() } : {}), ...(viaServers.length ? { viaServers } : {}) }
    await this.client!.knockRoom(roomIdOrAlias, Object.keys(opts).length ? opts : undefined)
  }

  /** Every room below a space, joined or not, as the server's hierarchy describes it (a few pages at most). */
  async spaceTree(spaceId: string): Promise<{ rows: TreeRow[]; more: boolean }> {
    const c = this.client!
    const rooms: unknown[] = []
    let from: string | undefined
    for (let page = 0; page < 5; page++) {
      const r = await c.getRoomHierarchy(spaceId, 100, MAX_DEPTH + 1, false, from)
      rooms.push(...(r.rooms ?? []))
      from = r.next_batch
      if (!from) break
    }
    const rows = buildTree(rooms, spaceId, new Set(this.rooms.filter((x) => !x.invited).map((x) => x.id)))
    return { rows, more: !!from || rows.length >= MAX_ROWS } // the list was cut short
  }
  /** Join a room (or subspace) listed in a space, through the servers its link names; a room that wants approval is asked instead. */
  async joinListed(row: TreeRow): Promise<'joined' | 'asked'> {
    if (row.join === 'knock') { await this.knock(row.id, undefined, row.via); return 'asked' }
    await this.client!.joinRoom(row.id, { viaServers: row.via })
    return 'joined'
  }

  async createSpace(name: string) {
    const r = await this.client!.createRoom({ name, preset: sdk.Preset.PrivateChat, creation_content: { type: 'm.space' }, power_level_content_override: { events_default: 100, invite: 50 } })
    this.activeSpace = r.room_id
  }

  /** Spaces where I may add or remove rooms, and whether the active room is in each. */
  spacesFor(roomId: string): { id: string; name: string; has: boolean; can: boolean }[] {
    const c = this.client
    if (!c) return []
    return this.spaces.map((sp) => {
      const sr = c.getRoom(sp.id)
      return { id: sp.id, name: sp.name, has: this.rooms.find((r) => r.id === roomId)?.parents.includes(sp.id) ?? false, can: !!sr?.currentState.maySendStateEvent('m.space.child', this.userId) }
    })
  }
  async setInSpace(spaceId: string, roomId: string, on: boolean) {
    const c = this.client!
    const via = [this.userId.split(':').slice(1).join(':')]
    await c.sendStateEvent(spaceId, 'm.space.child' as never, (on ? { via } : {}) as never, roomId)
  }

  async joinRoom(alias: string, via: string[] = []) {
    const r = await this.client!.joinRoom(alias, via.length ? { viaServers: via } : undefined)
    await this.openRoom(r.roomId)
  }
}

export const chat = new Chat()
