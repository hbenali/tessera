/** Small shared UI helpers and state. */
/** Deterministic flat colour (0-5) per name: rooms and senders keep one tile colour. */
export const tone = (s: string) => {
  let h = 7
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 997
  return h % 6
}
export const initials = (n: string) => n.replace(/^[#@!]/, '').trim().slice(0, 2).toUpperCase()
export const dayLabel = (ts: number) => {
  const d = new Date(ts)
  const today = new Date()
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}
export const shortTime = (ts: number) => {
  const d = new Date(ts)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
export const tileBg = (n: string) => `background:var(--t${tone(n)})`

/** The browser or status bar colour for a theme ("System" follows the device). */
export const themeColor = (id: string, prefersDark: boolean): string => (id === 'auto' ? (prefersDark ? '#0d0f14' : '#f1f2f5') : (THEMES.find((t) => t.id === id)?.bg ?? '#0d0f14'))

export const THEMES = [
  { id: 'auto', label: 'System', bg: '#0d0f14', fg: '#f3f4f8', ac: '#ffd23f' },
  { id: 'dark', label: 'Dark', bg: '#0d0f14', fg: '#f3f4f8', ac: '#ffd23f' },
  { id: 'light', label: 'Light', bg: '#f1f2f5', fg: '#10131a', ac: '#ffd23f' },
  { id: 'midnight', label: 'Midnight', bg: '#000000', fg: '#f5f5f5', ac: '#ffd23f' },
  { id: 'sand', label: 'Sand', bg: '#ece4d3', fg: '#2b2417', ac: '#2b2417' },
  { id: 'forest', label: 'Forest', bg: '#0b130f', fg: '#e8f1ea', ac: '#9be564' },
  { id: 'ocean', label: 'Ocean', bg: '#070f1c', fg: '#e6f0ff', ac: '#4fd1ff' },
  { id: 'contrast', label: 'High contrast', bg: '#000000', fg: '#ffffff', ac: '#ffeb00' },
] as const
export type ThemeId = (typeof THEMES)[number]['id']

function readTheme(): ThemeId {
  try {
    const t = localStorage.getItem('tessera.theme')
    return THEMES.some((x) => x.id === t) ? (t as ThemeId) : 'auto'
  } catch {
    return 'auto'
  }
}

export const TICKS = ['all', 'latest', 'none'] as const
export type Ticks = (typeof TICKS)[number]
export type Density = 'comfortable' | 'compact'
export type TextSize = 'small' | 'normal' | 'large'
const read = <T extends string>(key: string, ok: readonly T[], dflt: T): T => {
  try { const v = localStorage.getItem(key); return ok.includes(v as T) ? (v as T) : dflt } catch { return dflt }
}

import { isLayout, type Layout } from './layout'
import { DEFAULTS, parseListPrefs, readListPrefs, writeListPrefs, type ListPrefs } from './listprefs'

class Ui {
  /** The layout of every room that has not picked its own. Per browser. */
  layout = $state<Layout>(((): Layout => { try { const v = localStorage.getItem('tessera.layout'); return isLayout(v) ? v : 'classic' } catch { return 'classic' } })())
  setLayout(l: Layout) {
    this.layout = l
    try { localStorage.setItem('tessera.layout', l) } catch { /* private mode */ }
  }
  /** The sent / seen ticks beside my messages: on every one, only on my latest, or none. Sending and Not sent always show. Per browser. */
  ticks = $state<Ticks>(read('tessera.ticks', TICKS, 'all'))
  setTicks(v: Ticks) {
    this.ticks = v
    try { localStorage.setItem('tessera.ticks', v) } catch { /* private mode */ }
  }
  /** Text shared into Tessera from another app, waiting for a room to be picked. */
  shared = $state<string | null>(null)
  /** How many shared files wait for a room, and the files once a room has been chosen. */
  sharedFiles = $state(0)
  /** Bumped when a draft is written for the room that is already open (a share into it), so its message box shows it. */
  draftRev = $state(0)
  incomingFiles = $state.raw<File[]>([])
  /** How tightly messages are packed, and how big their text is. Per browser. */
  density = $state<Density>(read('tessera.density', ['comfortable', 'compact'], 'comfortable'))
  textSize = $state<TextSize>(read('tessera.textsize', ['small', 'normal', 'large'], 'normal'))
  setLook(patch: { density?: Density; textSize?: TextSize }) {
    if (patch.density) this.density = patch.density
    if (patch.textSize) this.textSize = patch.textSize
    try { localStorage.setItem('tessera.density', this.density); localStorage.setItem('tessera.textsize', this.textSize) } catch { /* private mode */ }
    this.applyLook()
  }
  applyLook() {
    if (typeof document === 'undefined') return
    document.documentElement.dataset.density = this.density
    document.documentElement.dataset.textsize = this.textSize
  }
  /** Show joins, leaves and name or avatar changes in the timeline. Off by default. Per browser. */
  showMembership = $state(((): boolean => { try { return localStorage.getItem('tessera.showMembership') === '1' } catch { return false } })())
  setShowMembership(on: boolean) {
    this.showMembership = on
    try { localStorage.setItem('tessera.showMembership', on ? '1' : '0') } catch { /* private mode */ }
  }
  /** My own picture among the readers, at the message I have read up to (on this or another device). On by default. Per browser. */
  showMySeen = $state(((): boolean => { try { return localStorage.getItem('tessera.showMySeen') !== '0' } catch { return true } })())
  setShowMySeen(on: boolean) {
    this.showMySeen = on
    try { localStorage.setItem('tessera.showMySeen', on ? '1' : '0') } catch { /* private mode */ }
  }
  modal = $state<null | 'settings' | 'new' | 'saved'>(null)
  newTab = $state<'room' | 'dm' | 'join' | 'explore' | 'space'>('room')
  open(tab: 'room' | 'dm' | 'join' | 'explore' | 'space') {
    this.newTab = tab
    this.modal = 'new'
  }
  details = $state(false)
  /** How the room list looks: width, rows, previews, sections, badges, icons, icon-only strip. Per browser. */
  list = $state<ListPrefs>(readListPrefs())
  setList(patch: Partial<ListPrefs>) {
    this.list = parseListPrefs({ ...this.list, ...patch })
    writeListPrefs(this.list)
  }
  resetList() {
    this.list = { ...DEFAULTS }
    writeListPrefs(this.list)
  }
  /** The room list on the left is hidden while a room is open (wide windows only), to give the chat the whole width. Per browser. */
  listHidden = $state(((): boolean => { try { return localStorage.getItem('tessera.listHidden') === '1' } catch { return false } })())
  setListHidden(on: boolean) {
    this.listHidden = on
    try { localStorage.setItem('tessera.listHidden', on ? '1' : '0') } catch { /* private mode */ }
  }
  /** The message box is expanded into a tall editor: Enter writes a new line and Ctrl+Enter sends. Not kept across reloads. */
  composerExpanded = $state(false)
  /** The shared media panel (photos, files and links of the open room); it takes the side panel's place too. */
  media = $state(false)
  /** The in-room search panel; it takes the side panel's place, like details and threads. */
  roomSearch = $state(false)
  /** The last room search, kept so reopening the panel (it closes after a pick on a phone) shows it again. */
  lastSearch = $state<{ room: string; term: string }>({ room: '', term: '' })
  /** The image viewer: the id of the message whose image is shown. */
  viewer = $state<{ id: string; opener: HTMLElement | null } | null>(null)
  /** A person's card, opened from a mention or a sender's name. */
  userCard = $state<{ id: string; x: number; y: number; opener: HTMLElement | null } | null>(null)
  openUserCard(id: string, x: number, y: number, opener: HTMLElement | null) {
    this.userCard = { id, x, y, opener }
  }
  /** A person to mention in the composer, requested from their card. */
  mentionRequest = $state<string | null>(null)
  /** The room menu (right-click or the more button), anchored where it was opened. */
  roomMenu = $state<{ id: string; x: number; y: number; opener: HTMLElement | null } | null>(null)
  openRoomMenu(id: string, x: number, y: number, opener: HTMLElement | null) {
    this.roomMenu = { id, x, y, opener }
  }
  /** The "export as image" dialog: the first and last message chosen so far (null = start or end of the room). */
  exportImage = $state<{ from: string | null; to: string | null } | null>(null)
  /** The export dialog is open (the chosen range stays in exportImage while it is closed, so the second end can be picked). */
  exportDialog = $state(false)
  /** A short confirmation shown over the room ("Message copied"); the timeline draws it. */
  toast = $state('')
  say(text: string) { this.toast = text; setTimeout(() => { if (this.toast === text) this.toast = '' }, 3200) }
  theme = $state<ThemeId>(readTheme())
  setTheme(t: ThemeId) {
    this.theme = t
    try {
      localStorage.setItem('tessera.theme', t)
    } catch {
      /* private mode or blocked storage: the theme just will not persist */
    }
    if (typeof document === 'undefined') return
    if (t === 'auto') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.dataset.theme = t
    this.paintBar()
  }
  /** Keep the browser's address and status bar the colour of the page. */
  paintBar() {
    if (typeof document === 'undefined') return
    const dark = typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor(this.theme, dark))
  }
  /** A shortcut or link that asked for a screen, waiting for the app to be ready to show it. */
  pending = $state<{ action?: import('./shortcuts').Action; view?: import('./shortcuts').ListView; matrix?: string; account?: string } | null>(null)
  /** A link that several saved accounts could open: which one should (see AccountPick). `joined` are those already in the room. */
  linkChoice = $state<{ uri: string; label: string; joined: string[] } | null>(null)
  /** A person (from a matrix:u/ link) to fill into the direct message box, for you to confirm. */
  newPrefill = $state<string | null>(null)
}
export const ui = new Ui()
ui.setTheme(ui.theme)
if (typeof matchMedia !== 'undefined') matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => ui.paintBar())
ui.applyLook()
