<script lang="ts">
  import CameraCapture from './CameraCapture.svelte'
  import { canCapture } from './camera'
  import AiMenu from './AiMenu.svelte'
  import AiAssist from './AiAssist.svelte'
  import { aiPrefs } from './ai.svelte'
  import { runAi, AiError, chatUrl, suggestReplies } from './ai'
  import { tick, untrack } from 'svelte'
  import { chat, friendlyError, type Msg } from './matrix.svelte'
  import { COMMANDS, isKnown, parseCommand, shrug } from './commands'
  import { code as codeFormat, quote as quoteLines, wrap, type Edit } from './format'
  import { hasStructure, htmlToMarkdown } from './html'
  import { emojiCode, findEmoji } from './emojiNames'
  import { canRecord, type Recorded } from './recorder'
  import VoiceRecorder from './VoiceRecorder.svelte'
  import Skeleton from './Skeleton.svelte'
  import AudioPlayer from './AudioPlayer.svelte'
  import FileCard from './FileCard.svelte'
  import LinkPreview from './LinkPreview.svelte'
  import JumpMenu from './JumpMenu.svelte'
  import { accentColor, effectiveLayout } from './layout'
  import { t } from './i18n.svelte'
  import { ESTIMATE, THRESHOLD, computeWindow, gaps, totalHeight, type Win } from './virtual'
  import { calls } from './calls.svelte'
  import PollCard from './PollCard.svelte'
  import ComposerMore from './ComposerMore.svelte'
  import { mapLink } from './location'
  import { render } from './markdown'
  import { dayLabel, ui } from './ui.svelte'
  import Avatar from './Avatar.svelte'
  import Photo from './Photo.svelte'
  import VideoPlayer from './VideoPlayer.svelte'
  import { highlight } from './highlight'
  import { fromComposer, mentionRanges, plainMentions, toComposer, type Picked } from './mentions'
  import { getDraft, setDraft } from './drafts'
  import MessageMore from './MessageMore.svelte'
  import ScheduleSend from './ScheduleSend.svelte'
  import StickerPicker from './StickerPicker.svelte'
  import ScheduledList from './ScheduledList.svelte'
  import Icon from './Icon.svelte'
  import { seenLine } from './seenline'
  import EmojiPicker from './EmojiPicker.svelte'
  import { spoilers } from './spoiler'
  import { codeblocks } from './codeblocks'
  // A small pop-in for a delivery tick or a reader's avatar as it appears. It is a one-shot intro, not a CSS animation:
  // a CSS animation is replayed whenever the row's style is recomputed, and hovering a row does that (its
  // content-visibility changes), so the newest message's tick and seen-by avatars popped again on every hover.
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const pop = (_node: Element, { from = 0.5, duration = 180 }: { from?: number; duration?: number } = {}) => ({
    duration: reduced ? 0 : duration,
    css: (k: number) => `transform: scale(${from + (1 - from) * k}); opacity: ${k}`,
  })

  let text = $state('')
  let replyTo = $state<Msg | null>(null)
  let editing = $state<Msg | null>(null)
  let notice = $state('')
  let picker = $state<string | null>(null) // message id, or 'composer'
  // AI prompt mode: what is typed is an instruction ("tell them I am late, politely"), not the message. Enter writes the
  // message into the box for review; nothing is sent to the room until the person sends it as usual.
  let aiMode = $state(false)
  let aiBusy = $state(false)
  let assist = $state<null | 'translate' | 'rewrite'>(null)
  let camera = $state(false)
  // Reply suggestions (off unless switched on in Settings): for the newest message, when it is someone else's and recent.
  let replyIdeas = $state<{ id: string; items: string[] } | null>(null)
  const ideaCache = new Map<string, string[]>()
  // Turning suggestions (or the encrypted-rooms switch) off also drops what was kept in memory for them.
  $effect(() => { if (!aiPrefs.suggest.on || !aiPrefs.suggest.enc) ideaCache.clear() })
  const askable = (x: Msg) => x.id.startsWith('$') && !!x.body && !x.imageMxc && !x.attachment && !x.audio && !x.decrypting && !x.undecryptable && !x.poll && !x.location && !x.sticker
  // Keyed on the id and the text: a message that finishes decrypting, or is edited, is a new question. (The 15 minutes are
  // checked when the key changes; chips already shown do not expire.)
  const ideaKey = $derived.by(() => {
    if (!aiPrefs.ready || !aiPrefs.suggest.on || !chat.active || !chat.activeRoom) return null
    if (!aiPrefs.suggest.enc && (chat.active.encrypted || chat.roomEncrypted(chat.activeRoom))) return null
    const m = chat.messages.at(-1)
    if (!m || m.mine || !askable(m) || Date.now() - m.ts > 15 * 60_000) return null
    return `${m.id}\u0000${m.body}`
  })
  $effect(() => {
    const key = ideaKey
    void chat.activeRoom
    replyIdeas = null
    if (!key) return
    const hit = ideaCache.get(key)
    if (hit) { replyIdeas = { id: key, items: hit }; return }
    const ctl = new AbortController()
    const timer = setTimeout(async () => {
      const turns = untrack(() => chat.messages.filter(askable).map((x) => ({ who: x.senderName, text: plainMentions(x.body, chat.nameOf), me: x.mine })))
      try {
        const items = await suggestReplies(aiPrefs.cfg, turns, ctl.signal)
        if (ctl.signal.aborted) return
        if (ideaCache.size >= 50) ideaCache.delete(ideaCache.keys().next().value!)
        ideaCache.set(key, items)
        replyIdeas = { id: key, items }
      } catch { /* suggestions are a convenience: a failure is silent */ }
    }, 800) // not for a message that is already followed by another
    return () => { clearTimeout(timer); ctl.abort() }
  })
  // The pencil puts a suggestion in the box to edit. Clicking the reply itself sends it as it is: straight to the room, never
  // through the command parser, so a suggestion that starts with a slash is only ever text.
  const takeIdea = (s: string) => { setComposer(s); replyIdeas = null; area?.focus() }
  function sendIdea(s: string) {
    const to = replyTo?.id
    replyIdeas = null; replyTo = null
    void chat.send(s, to).catch(() => {}) // a failure stays in the list as "Not sent", with Retry
    chat.setTyping(false)
  }
  $effect(() => { void chat.activeRoom; camera = false })
  let aiCtl: AbortController | undefined
  // Leaving the mode, changing room or starting an edit drops a request in flight: its result must not land elsewhere.
  function aiOff() { aiCtl?.abort(); aiCtl = undefined; aiBusy = false; aiMode = false }
  $effect(() => { chat.activeRoom; aiOff(); assist = null })
  $effect(() => { if (editing) aiOff() })
  $effect(() => () => aiCtl?.abort())
  const aiHost = $derived((() => { try { return new URL(chatUrl(aiPrefs.cfg.url) ?? '').host } catch { return '' } })())
  async function runPrompt() {
    const ask = text.trim()
    if (!ask || aiBusy || !aiMode) return
    const ctl = (aiCtl = new AbortController())
    aiBusy = true; notice = ''
    try {
      const out = await runAi(aiPrefs.cfg, { kind: 'compose' }, ask, ctl.signal)
      if (ctl.signal.aborted) return
      if (text.trim() === ask) { setComposer(out); aiMode = false; area?.focus() } else notice = t('You changed the text while it was writing: the result was dropped')
    } catch (e) { if (!ctl.signal.aborted) notice = e instanceof AiError ? t(e.message) : t('Could not reach the assistant') }
    if (aiCtl === ctl) { aiBusy = false; aiCtl = undefined }
  }
  // On a touch screen there is no hover, and in a narrow window the bar would move the chat when it appears under the pointer, so a plain
  // tap must not open it (it came up on every tap). It opens on purpose: a long press on a touch screen, a right click with a mouse.
  // A tap on the open message closes it again.
  let tapped = $state<string | null>(null)
  $effect(() => { chat.activeRoom; tapped = null })
  const SKIP = 'a, button, input, textarea, .tools, .mention, [role=button], [role=group]'
  const narrowTouch = () => matchMedia('(hover: none), (max-width: 720px)').matches
  let press: { x: number; y: number; t: ReturnType<typeof setTimeout> } | undefined
  let justOpened = false // the long press opened it: the click that may follow must not close it
  function cancelPress() { if (press) clearTimeout(press.t); press = undefined }
  function pressStart(e: PointerEvent, id: string) {
    justOpened = false
    cancelPress()
    if (e.pointerType === 'mouse' || !narrowTouch() || (e.target as Element).closest(SKIP)) return
    press = { x: e.clientX, y: e.clientY, t: setTimeout(() => { press = undefined; tapped = id; justOpened = true; navigator.vibrate?.(8) }, 450) }
  }
  function pressMove(e: PointerEvent) { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress() } // a scroll or a drag
  function menuKey(e: MouseEvent, id: string) { // right click, or the long press of browsers that send it
    if (!narrowTouch() || (e.target as Element).closest(SKIP)) return
    e.preventDefault(); cancelPress(); tapped = id; justOpened = true
  }
  function tapMessage(e: MouseEvent, id: string) {
    if (justOpened) { justOpened = false; return }
    if (tapped === id && !(e.target as Element).closest(SKIP)) tapped = null
  }
  // A tap outside the message, or Escape, closes the bar too.
  $effect(() => {
    if (!tapped) return
    const away = (e: Event) => { if (!(e.target as Element).closest?.('article.active, [role=menu], [role=dialog]')) tapped = null }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') tapped = null }
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc)
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc) }
  })
  let seenFor = $state<string | null>(null) // message whose list of readers is open
  let seenUp = $state(false) // open the list upward when there is no room below
  let seenStart = $state(false) // open it to the right when there is no room to the left (a narrow window, a bubble on the left)
  // The readers list closes on Escape, on a click anywhere else, and when the room changes.
  $effect(() => {
    if (!seenFor) return
    const away = (e: Event) => { if (!(e.target as HTMLElement).closest?.('.seen')) seenFor = null }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') seenFor = null }
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc)
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc) }
  })
  $effect(() => { chat.activeRoom; seenFor = null })
  let scroller: HTMLElement | undefined = $state()
  let rowsEl: HTMLElement | undefined = $state()
  let fileInput: HTMLInputElement | undefined = $state()
  let stick = true
  let pins = $state(false) // pinned list open
  let away = $state(false) // scrolled up from the newest message
  let typingTimer: ReturnType<typeof setTimeout> | undefined

  const jump = $derived(t('Choose a room on the left, or press {key} to jump.', { key: '\u0001' }).split('\u0001'))
  const QUICK = ['👍', '❤️', '😂', '🎉']
  const fmt = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  /** A reminder's time on its message: the time alone today, else the day too. */
  const remindLabel = (due: number) => new Date(due).toDateString() === new Date().toDateString() ? fmt(due) : new Date(due).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const status = $derived(seenLine(chat.messages, !!chat.active?.isDM, fmt))
  const lastMineId = $derived(chat.messages.findLast((m) => m.mine && !m.pending)?.id)
  const byId = (id?: string) => chat.messages.find((m) => m.id === id)

  // Consecutive messages from one sender within 5 minutes share a header; a new day gets a divider.
  // With "show joins, leaves and name changes" on, those lines are merged in by time; they never join a sender's run.
  const items = $derived(
    chat.notices.length
      ? [...chat.messages, ...chat.notices.map((n) => ({ id: n.id, ts: n.ts, notice: n.text, sender: '' }) as unknown as Msg)].sort((a, b) => a.ts - b.ts)
      : chat.messages,
  )
  const rows = $derived(
    items.map((m, i) => {
      const p = items[i - 1]
      const newDay = !p || new Date(p.ts).toDateString() !== new Date(m.ts).toDateString()
      return { m, newDay, cont: !newDay && !m.notice && !p.notice && p.sender === m.sender && m.ts - p.ts < 300_000 && !m.replyTo }
    }),
  )

  const newestId = $derived(rows.at(-1)?.m.id)
  // ---- Keeping the reader's place ----
  // Rows come and go above the view all the time: a page of history arrives, a window of drawn rows moves, a picture or
  // a reaction changes a row's height. The browser's own scroll anchoring is off (`overflow-anchor: none`): it does not
  // exist in Safari, and here it added its correction on top of ours, so a page of history threw the view past where
  // the reader was. Instead the row at the top of the view is remembered with its offset, and put back after any change.
  // A few rows are kept, not one: the first may be deleted, hidden or replaced (a sent message's local copy) meanwhile.
  type Anchor = { rows: { id: string; off: number }[]; st: number }
  let anchor: Anchor | null = null
  /** The first rows on screen, where each sits in the view, and the scroll position they were read at. */
  function readAnchor(): Anchor | null {
    if (!scroller || !rowsEl) return null
    const box = scroller.getBoundingClientRect()
    const out: Anchor['rows'] = []
    let clipped: Anchor['rows'][number] | null = null
    for (const el of rowsEl.querySelectorAll<HTMLElement>(':scope > [data-id]')) {
      const r = el.getBoundingClientRect()
      if (r.bottom <= box.top + 1) continue
      if (r.top >= box.bottom || out.length === 3) break
      // A row cut by the top edge comes last: when it grows (a reaction, a preview), the rows being read below it move
      // with it. Holding the first whole row keeps those still instead.
      if (r.top < box.top && !clipped) clipped = { id: el.dataset.id!, off: r.top - box.top }
      else out.push({ id: el.dataset.id!, off: r.top - box.top })
    }
    if (clipped) out.push(clipped)
    return out.length ? { rows: out, st: scroller.scrollTop } : null
  }
  /** Where a remembered row should be now: where it was, less what the reader has scrolled since (a change can land in between). */
  const wantedOff = (a: Anchor, off: number) => off - ((scroller?.scrollTop ?? a.st) - a.st)
  // While the list is moving (a finger on it, a fling, a wheel), writing the scroll position stops it dead (iOS ends a
  // fling, browsers cut a smooth wheel scroll short). Then the rows themselves are moved, by a margin, and the scroll
  // position takes the difference back once the list is still.
  let touching = false
  let glideUntil = 0 // "Jump to latest" is gliding down until then (see toLatest)
  let leftAt = -Infinity // when the reader last started to move up (see leave); not 0: the clock starts at page load
  let glideTimer: ReturnType<typeof setTimeout> | undefined
  let selfTop = -1 // the scroll position restore() last set: its own scroll event is not the reader moving
  let lastScroll = -Infinity
  let shift = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  const moving = () => touching || performance.now() - lastScroll < 150
  function setShift(v: number) {
    shift = v
    if (rowsEl) rowsEl.style.marginTop = v ? `${v}px` : ''
  }
  function settleSoon() {
    clearTimeout(settleTimer)
    settleTimer = setTimeout(() => {
      if (!shift) return
      if (moving()) return settleSoon()
      setShift(0)
      restore()
    }, 160)
  }
  /** At the bottom: stay there. Elsewhere: move by whatever shifted the remembered rows, so they stay exactly in place. */
  function restore() {
    if (!scroller) return
    if (stick) {
      if (shift) setShift(0)
      // A glide to the newest message is on its way there: a jump now would cut it short.
      if (performance.now() >= glideUntil && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 1) scroller.scrollTop = scroller.scrollHeight
      return
    }
    if (!anchor || !rowsEl) return
    let el: HTMLElement | null = null
    let off = 0
    for (const r of anchor.rows) {
      el = rowsEl.querySelector<HTMLElement>(`:scope > [data-id="${CSS.escape(r.id)}"]`)
      if (el) { off = r.off; break }
    }
    if (!el) return
    const d = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - wantedOff(anchor, off)
    if (Math.abs(d) >= 1) {
      // The margin is for small corrections far from either end (a known limit: a page of history landing above in the
      // middle of an iOS fling still writes the position, which ends the fling there): it may only take up as much as there is above and below
      // the view, or the rows it hides above could be scrolled to (or the browser would pull the view up itself).
      const s = Math.abs(shift - d)
      if (moving() && scroller.scrollTop > s + scroller.clientHeight && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > s + 50) { setShift(shift - d); settleSoon() }
      else { scroller.scrollTop += d; selfTop = scroller.scrollTop }
    }
    anchor = readAnchor() ?? anchor
  }

  // ---- Long rooms: draw only the rows near the viewport, with spacers for the rest (see virtual.ts) ----
  const heights = new Map<string, number>()
  let pinIndex: number | undefined
  let pos = $state(0) // bumped when the window should be worked out again (a scroll, a new measurement, a jump)
  // The room's look: its own choice, else my default. Lines needs width, so a phone gets Classic.
  let vw = $state(1280)
  const layout = $derived.by(() => { const l = chat.active?.theme.layout ?? ui.layout; return l === 'lines' && vw <= 720 ? 'classic' : l })
  const roomAccent = $derived(accentColor(chat.active?.theme.accent))
  const virt = $derived(rows.length > THRESHOLD)
  // Worked out in step with the rows themselves, never a frame later: a window left over from before a page of history
  // was added (or from before the room grew long enough to need one) drew nothing, and the view fell to the top.
  let lastWin: Win = { start: 0, end: 0, top: 0, bottom: 0 }
  const win = $derived.by<Win>(() => {
    pos
    const ids = rows.map((r) => r.m.id)
    if (!virt) return (lastWin = { start: 0, end: ids.length, top: 0, bottom: 0 })
    return untrack(() => {
      const h = (id: string) => heights.get(id)
      const view = scroller?.clientHeight || 800
      const lead = rowsEl?.offsetTop ?? 0 // the room's start, or the loader, above the rows
      // Where the view is, in the rows' own measure: at the bottom; or around the remembered row, wherever the rows
      // above it went; or, when no row was on screen (the scrollbar dragged a long way), the scroll position itself.
      let top: number
      let at = -1
      let off = 0
      for (const r of anchor?.rows ?? []) { at = ids.indexOf(r.id); if (at >= 0) { off = r.off; break } }
      if (stick) top = Math.max(0, totalHeight(ids, h) - view)
      else if (anchor && at >= 0) { top = 0; for (let i = 0; i < at; i++) top += h(ids[i]) ?? ESTIMATE; top -= wantedOff(anchor, off) }
      else top = (scroller?.scrollTop ?? 0) - lead // offsetTop already counts the margin
      const w = computeWindow(ids, h, Math.max(0, top), view, pinIndex)
      const same = w.start === lastWin.start && w.end === lastWin.end && Math.abs(w.top - lastWin.top) <= 1 && Math.abs(w.bottom - lastWin.bottom) <= 1
      return same ? lastWin : (lastWin = w)
    })
  })
  const shown = $derived(virt ? rows.slice(win.start, win.end) : rows)
  let framed = 0
  /** Work the window out again on the next frame (scroll events come faster than that). */
  function recompute() {
    cancelAnimationFrame(framed)
    framed = requestAnimationFrame(() => { if (virt) pos++ })
  }
  /** Remember how tall the drawn rows really are, so the spacers (and so the scrollbar) stop guessing. */
  function measure() {
    if (!rowsEl || !virt) return
    const els = [...rowsEl.querySelectorAll<HTMLElement>(':scope > [data-id]')]
    if (!els.length) return
    // A row starts at the day line or the "new" line drawn above it, if any: they belong to it, and come and go with it.
    const start = (a: HTMLElement) => {
      let s: Element = a
      while (s.previousElementSibling?.matches('.day, .newline')) s = s.previousElementSibling
      return s.getBoundingClientRect().top
    }
    const last = els[els.length - 1]
    const g = gaps(els.map((a) => ({ id: a.dataset.id!, top: start(a) })), { id: last.dataset.id!, height: last.getBoundingClientRect().bottom - start(last) + parseFloat(getComputedStyle(last).marginTop || '0') })
    let changed = false
    for (const [id, h] of g) if (Math.abs((heights.get(id) ?? 0) - h) > 1) { heights.set(id, h); changed = true }
    if (changed) recompute()
  }
  // Before the new room's rows are drawn (a plain effect runs after, when the window was already worked out from the
  // previous room's place): a room opens at its newest message.
  $effect.pre(() => {
    chat.activeRoom
    untrack(() => {
      heights.clear()
      pinIndex = undefined
      anchor = null
      stick = true
      glideUntil = 0
      leftAt = -Infinity
      clearTimeout(settleTimer); clearTimeout(glideTimer)
      setShift(0)
      lastWin = { start: 0, end: 0, top: 0, bottom: 0 }
    })
  })
  // After every change to the drawn rows (new messages, a page of history, the window moving): put the view back, then
  // measure what was drawn.
  $effect(() => {
    shown
    restore()
    measure()
  })
  // Jump to a message chosen from search, and flash it so the eye can find it.
  let focusRun = 0
  $effect(() => {
    const id = chat.focusEvent
    chat.messages.length
    if (!id || !scroller) return
    // In a long room the message may not be drawn: draw around it first.
    const idx = rows.findIndex((r) => r.m.id === id)
    // Leave the bottom first: held there, the view would sit on the empty spacer below the target until it is shown.
    if (virt && idx >= 0 && untrack(() => idx < win.start || idx >= win.end)) { stick = false; anchor = null; glideUntil = 0; pinIndex = idx; untrack(() => pos++) }
    const run = ++focusRun
    tick().then(() => new Promise((r) => requestAnimationFrame(r))).then(() => {
      const el = scroller?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
      if (!el || run !== focusRun) return
      pinIndex = undefined
      stick = false
      glideUntil = 0
      if (shift) setShift(0)
      el.scrollIntoView({ block: 'center' })
      el.classList.remove('flash')
      void el.offsetWidth // restart the animation when the same message is jumped to twice
      anchor = readAnchor()
      pos++
      el.classList.add('flash')
      setTimeout(() => el.classList.remove('flash'), 1800)
      chat.focusEvent = null
    })
  })
  // The box shows people as "@Name" (drawn as pills behind the text); the sent message carries their Matrix id.
  let picked = $state<Picked>({})
  function setComposer(wire: string) {
    const c = toComposer(wire, chat.nameOf)
    text = c.text
    picked = c.picked
  }
  const pieces = $derived.by(() => {
    const out: { t: string; pill: boolean }[] = []
    let at = 0
    for (const [a, b] of mentionRanges(text, picked)) {
      if (a > at) out.push({ t: text.slice(at, a), pill: false })
      out.push({ t: text.slice(a, b), pill: true })
      at = b
    }
    out.push({ t: text.slice(at) + '\u200b', pill: false }) // the zero-width space keeps a trailing newline's height
    return out
  })
  let mirror: HTMLElement | undefined = $state()
  const syncScroll = () => { if (mirror && area) mirror.scrollTop = area.scrollTop }
  // A share into the room that is already open writes its draft after the box was filled: show it.
  $effect(() => { if (ui.draftRev && chat.activeRoom) setComposer(getDraft(chat.activeRoom)) })
  let textRoom: string | null = null // the room `text` belongs to
  $effect(() => {
    const id = chat.activeRoom
    // Only a room change runs this: read untracked, the draft's mention names made it depend on the member list, which is
    // rebuilt on every refresh, so a new message dropped a reply or an edit and pulled a reader back to the bottom.
    untrack(() => {
      stick = true
      replyTo = editing = null
      picker = null
      notice = ''
      textRoom = id
      if (id) setComposer(getDraft(id))
      else { text = ''; picked = {} }
    })
  })
  $effect(() => {
    const t = text
    if (textRoom && textRoom === chat.activeRoom && !editing && !aiMode) setDraft(textRoom, fromComposer(t, picked), !chat.active?.encrypted)
  })

  // Many of a room's newest events are not shown (reactions, joins, edits), so the first window can hold too few
  // messages to fill the screen. Then there is nothing to scroll and nothing would ever trigger loading, so
  // keep paging back until the list can scroll or the start of the room is reached.
  let filling = false
  async function fill() {
    if (filling) return
    filling = true
    try {
      for (let i = 0; i < 12; i++) {
        await tick()
        if (!scroller || scroller.scrollHeight > scroller.clientHeight + 40 || !chat.hasOlder()) return
        if (!(await chat.loadOlder())) return
        await new Promise((r) => setTimeout(r, 200)) // let the new events reach the list
      }
    } finally {
      filling = false
    }
  }
  $effect(() => {
    chat.activeRoom
    chat.messages.length
    fill()
  })
  // Load when the top of the list comes near the viewport. A scroll event is not enough: at scrollTop 0
  // scrolling up changes nothing, so no event fires, but an observer still reports the top as visible.
  let topEl: HTMLElement | undefined = $state()
  // While reading upward, the page is asked for well before the top is reached, so the reader does not stop at a wall;
  // where it lands is kept by restore(). A room only opened (at the bottom) does not fetch history it may never need.
  const AHEAD = () => Math.max(1200, (scroller?.clientHeight ?? 800) * 2)
  function loadEarlier() {
    if (!scroller || chat.loadingOlder || chat.olderError || !chat.hasOlder()) return
    void chat.loadOlder()
  }
  $effect(() => {
    if (!topEl || !scroller) return
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && loadEarlier(), { root: scroller, rootMargin: '300px 0px 0px 0px' })
    io.observe(topEl)
    return () => io.disconnect()
  })
  // The reader starting to move up (a wheel, a finger, a key) lets go of the bottom at once. Waiting for the scroll
  // events was too late: the first ones of a smooth wheel scroll are still near the bottom, and any update then pulled
  // the view back down, which also cut the scroll short. A glide to the newest message ends too. A little later the
  // bottom is held again if the reader is still (nearly) there.
  // A finger on the list keeps it let go until it lifts: holding the bottom under a finger would drag the list away.
  let left = false // let go of the bottom by leave(), not yet looked at again by holdAgain()
  let leaveTimer: ReturnType<typeof setTimeout> | undefined
  function leave() {
    glideUntil = 0
    leftAt = performance.now()
    if (stick && scroller) { stick = false; anchor = readAnchor(); left = true }
    clearTimeout(leaveTimer)
    leaveTimer = setTimeout(holdAgain, 320)
  }
  /** Hold the bottom again when the reader is, after all, still at it (a nudge, or a list that could not move). Distance
   *  from the bottom is the measure: a page of history landing above meanwhile changes every scroll position. */
  function holdAgain() {
    if (!scroller || stick || touching || !left || performance.now() - leftAt < 300) return
    left = false
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80) { stick = true; anchor = null; restore() }
  }
  // Scrolling up while already at the top fires no scroll event; the wheel and touch-drag still do.
  $effect(() => {
    const el = scroller
    if (!el) return
    const wheel = (e: WheelEvent) => { if (e.deltaY < 0) leave(); if (e.deltaY < 0 && el.scrollTop < 40) loadEarlier() }
    // A tap (a toolbar, a reaction, a link) lets go of nothing; a finger dragging the list down, toward older messages, does.
    let fingerY = 0
    const down = (e: TouchEvent) => { touching = true; fingerY = e.touches[0]?.clientY ?? 0 }
    const touch = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? fingerY
      if (y > fingerY + 4) leave()
      fingerY = y
      if (el.scrollTop < 40) loadEarlier()
    }
    const up = () => { touching = false; lastScroll = performance.now(); settleSoon(); if (left) { clearTimeout(leaveTimer); leaveTimer = setTimeout(holdAgain, 320) } }
    // Keys scroll the list from anywhere but a field or a widget of its own (a menu, the emoji grid, a list of names).
    const key = (e: KeyboardEvent) => {
      if (!['ArrowUp', 'PageUp', 'Home'].includes(e.key) || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role=menu], [role=grid], [role=listbox], [role=dialog], [role=combobox]')) return
      leave()
    }
    el.addEventListener('wheel', wheel, { passive: true })
    el.addEventListener('touchmove', touch, { passive: true })
    el.addEventListener('touchstart', down, { passive: true })
    el.addEventListener('touchend', up, { passive: true })
    el.addEventListener('touchcancel', up, { passive: true })
    addEventListener('keydown', key)
    return () => {
      el.removeEventListener('wheel', wheel); el.removeEventListener('touchmove', touch); el.removeEventListener('touchstart', down)
      el.removeEventListener('touchend', up); el.removeEventListener('touchcancel', up); removeEventListener('keydown', key)
      clearTimeout(leaveTimer); clearTimeout(settleTimer); clearTimeout(glideTimer)
    }
  })

  // Anything that changes the height of the message list (an image or font finishing, a reaction row, an edit, the loader
  // above it) keeps the view where it was: at the bottom, or on the row being read. It runs before the frame is drawn.
  let topArea: HTMLElement | undefined = $state()
  $effect(() => {
    const el = rowsEl
    if (!el || !scroller) return
    const ro = new ResizeObserver(() => { restore(); measure() })
    ro.observe(el)
    if (topArea) ro.observe(topArea)
    return () => ro.disconnect()
  })

  // The list itself getting shorter (a phone keyboard opening, the message box growing, the window being resized) moves
  // nothing, so the newest messages end up below the edge. While you are at the bottom, stay at the bottom.
  $effect(() => {
    const el = scroller
    if (!el) return
    const bottom = () => { if (stick) el.scrollTo({ top: el.scrollHeight }) }
    const ro = new ResizeObserver(bottom)
    ro.observe(el)
    // On iOS the keyboard shrinks the visual viewport, not the page, so the list's own size does not change.
    window.visualViewport?.addEventListener('resize', bottom)
    return () => { ro.disconnect(); window.visualViewport?.removeEventListener('resize', bottom) }
  })

  // "New messages": the line before the first unread message, and a bar to jump up to it while it is out of sight above.
  const fresh = $derived(chat.newSince?.room === chat.activeRoom ? chat.newSince : null)
  let freshAbove = $state(false)
  let freshGone = $state(false)
  $effect(() => { chat.activeRoom; freshGone = false })
  function checkFresh() {
    if (!fresh || !scroller) { freshAbove = false; return }
    const el = scroller.querySelector('.newline')
    freshAbove = !el || el.getBoundingClientRect().bottom < scroller.getBoundingClientRect().top + 4
  }
  $effect(() => { fresh; chat.messages.length; tick().then(() => requestAnimationFrame(checkFresh)) })
  function toFresh() {
    const el = scroller?.querySelector<HTMLElement>('.newline')
    // At once, not smoothly: a smooth scroll still starts at the bottom, where any refresh would pull it back down.
    if (el) { stick = false; el.scrollIntoView({ block: 'start' }); anchor = readAnchor() }
    else if (fresh) void chat.jumpToEvent(fresh.first)
    freshGone = true
  }
  const freshLabel = $derived.by(() => {
    if (!fresh) return ''
    const n = fresh.count === 1 && !fresh.more ? t('1 new message') : t('{n} new messages', { n: fresh.more ? `${fresh.count}+` : String(fresh.count) })
    if (!fresh.since) return n
    const d = new Date(fresh.since)
    const when = d.toDateString() === new Date().toDateString() ? fmt(fresh.since) : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    return t('{what} since {when}', { what: n, when })
  })

  // "Jump to latest" glides down; the scroll events on the way must not count as the reader leaving the bottom.
  function toLatest() {
    if (!scroller) return
    stick = true
    anchor = null
    const far = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > scroller.clientHeight * 4
    // From far up, gliding would draw every row on the way: go most of the way at once, then glide the last screen.
    if (far) scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight * 2
    if (shift) setShift(0)
    glideUntil = performance.now() + 900
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduced ? 'auto' : 'smooth' })
    // Messages that came in meanwhile make the end further than where the glide was aimed: finish there.
    clearTimeout(glideTimer)
    glideTimer = setTimeout(() => { if (stick) restore() }, 950)
  }
  function onscroll() {
    checkFresh()
    if (!scroller) return
    if (Math.abs(scroller.scrollTop - selfTop) >= 1) lastScroll = performance.now()
    selfTop = -1
    // Nearing what the margin hides (or the gap it opens) above: settle now, though the list is moving.
    if (shift && scroller.scrollTop < Math.abs(shift) + scroller.clientHeight) { setShift(0); restore() }
    else if (shift) settleSoon()
    const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    stick = (gap < 80 && !touching && performance.now() - leftAt >= 300) || performance.now() < glideUntil
    away = gap > 400
    anchor = stick ? null : readAnchor()
    if (virt) recompute()
    if (scroller.scrollTop < (stick ? 40 : AHEAD())) loadEarlier()
  }

  /** A Matrix event is at most 64 KiB; leave room for the rest of it. */
  const MAX_BODY = 60_000
  async function submit() {
    if (aiMode) return // the box holds an instruction for the assistant, not a message
    const original = text
    const originalPicked = { ...picked }
    const body = fromComposer(text, picked)
    if (!body.trim() && !tray.length) return
    if (uploading) return
    notice = ''
    // Files go first, in order; if one fails, nothing else is sent and the text stays in the box.
    if (tray.some((p) => !p.after) && !(await sendTray(tray.filter((p) => !p.after)))) { notice = t('A file could not be sent. Retry, or remove it from the tray.'); return }
    if (!body.trim()) { if (tray.length && !(await sendTray())) notice = t('A file could not be sent. Retry, or remove it from the tray.'); chat.setTyping(false); return }
    if (new TextEncoder().encode(body).length > MAX_BODY) { notice = t('This message is too long to send. Shorten it or split it in two; your text is still in the box.'); return }
    // "/word" is a command and never goes to the room by accident; a doubled slash sends a literal one.
    const parsed = editing ? null : parseCommand(body)
    // When a command cannot run, the text goes back in the box so it can be corrected instead of being lost.
    const putBack = (why: string) => { text = original; picked = originalPicked; notice = why }
    text = ''
    picked = {}
    if (parsed && 'command' in parsed) {
      const { name, arg } = parsed.command
      try {
        if (name === 'invite') {
          say(t('Invited {name}', { name: await chat.invitePerson(arg) }))
        } else if (name === 'me') {
          if (!arg) return putBack(t('Say what you are doing: /me waves'))
          await chat.send(arg, replyTo?.id, 'm.emote').catch(() => {})
          replyTo = null
        } else if (name === 'spoiler') {
          if (!arg) return putBack(t('Write the hidden text after it: /spoiler the butler did it'))
          await chat.sendSpoiler(arg, replyTo?.id).catch(() => {})
          replyTo = null
        } else if (name === 'shrug') {
          await chat.send(shrug(arg), replyTo?.id).catch(() => {})
          replyTo = null
        } else if (!isKnown(name)) {
          return putBack(t('Unknown command /{name}. Commands: {commands}. To send a message that starts with a slash, double it: //{name}', { name, commands: COMMANDS.map((c) => c.usage).join(', ') }))
        }
      } catch (e) {
        return putBack(friendlyError(e))
      }
    } else if (editing) {
      await chat.edit(editing.id, body, editing.spoiler !== undefined)
      editing = null
    } else {
      // A failed send stays in the list as "Not sent" with Retry and Delete, so the error itself needs no handling here.
      await chat.send(parsed && 'send' in parsed ? parsed.send : body, replyTo?.id).catch(() => {})
      replyTo = null
    }
    // Pictures that came with pasted text follow it, in order.
    if (tray.length && !(await sendTray())) notice = t('A picture could not be sent. Retry, or remove it from the tray.')
    chat.setTyping(false)
  }
  // Send later: the homeserver holds the text and sends it at the time chosen.
  let scheduling = $state<string | null>(null) // the room it was opened for
  let scheduledList = $state(false)
  $effect(() => { if (scheduling && scheduling !== chat.activeRoom) scheduling = null }) // the room changed: the dialog is for another one
  const waiting = $derived(chat.scheduled.filter((s) => s.room === chat.activeRoom).length)
  async function scheduleAt(at: number) {
    if (aiMode) throw new Error(t('Write the message first'))
    const body = fromComposer(text, picked)
    if (!body.trim()) throw new Error(t('Write the message first'))
    if (new TextEncoder().encode(body).length > MAX_BODY) throw new Error(t('This message is too long to send. Shorten it or split it in two; your text is still in the box.'))
    const parsed = parseCommand(body)
    if (parsed && 'command' in parsed) throw new Error(t('Commands cannot be scheduled'))
    if (!scheduling) return
    await chat.scheduleSend(scheduling, parsed && 'send' in parsed ? parsed.send : body, replyTo?.id, at)
    text = ''; picked = {}; replyTo = null; scheduling = null
    say(t('Scheduled for {when}', { when: new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }))
  }
  // @-mention autocomplete: the word being typed, if it starts with @ at a word boundary.
  let area: HTMLTextAreaElement | undefined = $state()
  let caret = $state(0)
  let sel = $state(0)
  const query = $derived.by(() => {
    const m = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))
    return m ? m[1].toLowerCase() : null
  })
  // After "/invite" the people to suggest are not in the room yet, so they come from the server's user directory.
  // A colon means a full id has been typed or picked, so there is nothing left to suggest.
  const inviteQuery = $derived(/^\/invite\s+@?([^\s@:]*)$/i.exec(text.slice(0, caret))?.[1] ?? null)
  let inviteFound = $state<{ id: string; name: string; avatar?: string }[]>([])
  $effect(() => {
    const q = inviteQuery
    if (q === null || q.length < 2) { inviteFound = []; return }
    const t = setTimeout(async () => {
      try {
        const here = new Set(chat.members.map((m) => m.id))
        const r = await chat.searchUsers(q)
        if (inviteQuery === q) inviteFound = r.filter((u) => !here.has(u.id)).slice(0, 6)
      } catch {
        inviteFound = []
      }
    }, 250)
    return () => clearTimeout(t)
  })
  // ":smi" suggests emoji.
  const emojiQuery = $derived(/(?:^|\s):([a-z0-9_+\-]{2,})$/i.exec(text.slice(0, caret))?.[1] ?? null)
  const suggestions = $derived<{ id: string; name: string; avatar?: string; emoji?: string }[]>(
    emojiQuery !== null && inviteQuery === null
      ? findEmoji(emojiQuery).map(([n, e]) => ({ id: n, name: n, emoji: e }))
      : inviteQuery !== null
      ? inviteFound
      : query === null
        ? []
        : chat.members.filter((u) => u.id !== chat.userId && (u.name.toLowerCase().includes(query) || u.id.toLowerCase().includes(query))).slice(0, 6),
  )
  $effect(() => { suggestions; sel = 0 })
  function complete(u: { id: string; name: string; emoji?: string }) {
    if (u.emoji) {
      const before = text.slice(0, caret).replace(/:[a-z0-9_+\-]{2,}$/i, `${u.emoji} `)
      text = before + text.slice(caret)
      caret = before.length
      tick().then(() => { area?.focus(); area?.setSelectionRange(caret, caret) })
      return
    }
    if (inviteQuery !== null) {
      // An invitation takes the plain id.
      const before = text.slice(0, caret).replace(/^(\/invite\s+)@?[^\s@]*$/i, `$1${u.id}`)
      text = before + text.slice(caret)
      caret = before.length
      tick().then(() => { area?.focus(); area?.setSelectionRange(caret, caret) })
      return
    }
    // The name is shown when it is unambiguous; two people with one name fall back to the plain id.
    const shown = picked[u.name] && picked[u.name] !== u.id ? u.id : `@${u.name}`
    if (shown !== u.id) picked[u.name] = u.id
    const before = text.slice(0, caret).replace(/@[^\s@]*$/, `${shown} `)
    text = before + text.slice(caret)
    caret = before.length
    tick().then(() => { area?.focus(); area?.setSelectionRange(caret, caret) })
  }
  function keydown(e: KeyboardEvent) {
    if (suggestions.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
      e.preventDefault()
      if (e.key === 'ArrowDown') sel = (sel + 1) % suggestions.length
      else if (e.key === 'ArrowUp') sel = (sel + suggestions.length - 1) % suggestions.length
      else if (e.key === 'Escape') caret = 0
      else complete(suggestions[sel])
      return
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && ['b', 'i', 'e'].includes(e.key.toLowerCase())) {
      e.preventDefault()
      mark({ b: '**', i: '*', e: '`' }[e.key.toLowerCase() as 'b' | 'i' | 'e'])
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'x') { e.preventDefault(); mark('~~') }
    else if (e.key === 'Enter' && (ui.composerExpanded ? e.ctrlKey || e.metaKey : !e.shiftKey)) { e.preventDefault(); if (aiMode) void runPrompt(); else submit() }
    else if (e.key === 'Escape') { if (aiMode) aiOff(); else replyTo = editing = null }
    else if (e.key === 'ArrowUp' && !text) {
      const mine = [...chat.messages].reverse().find((m) => m.mine && !m.pending)
      if (mine && editable(mine)) { editing = mine; setComposer(editText(mine)) }
    } else {
      chat.setTyping(true)
      clearTimeout(typingTimer)
      typingTimer = setTimeout(() => chat.setTyping(false), 4000)
    }
  }
  // A mention pill (or a name) opens that person's card. Delegated from the message text so pills made by {@html} work.
  // A spoiler's text is not in its plain body (only "[Spoiler]" is): a message that is one whole spoiler is edited from its
  // spoiler text, and one with a spoiler inside other text (sent by another app) cannot be edited without losing it.
  const editable = (m: Msg) => m.mine && !m.undecryptable && (m.spoiler !== undefined || !m.html?.includes('class="spoiler"'))
  const editText = (m: Msg) => m.spoiler ?? m.body
  function pills(node: HTMLElement) {
    const open = (el: HTMLElement) => {
      const id = el.dataset.user
      if (!id) return
      const r = el.getBoundingClientRect()
      ui.openUserCard(id, r.left, r.bottom + 6, el)
    }
    const click = (e: Event) => { const el = (e.target as HTMLElement).closest<HTMLElement>('.mention[data-user]'); if (el) open(el) }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const el = (e.target as HTMLElement).closest<HTMLElement>('.mention[data-user]')
      if (el) { e.preventDefault(); open(el) }
    }
    node.addEventListener('click', click)
    node.addEventListener('keydown', key)
    return { destroy() { node.removeEventListener('click', click); node.removeEventListener('keydown', key) } }
  }
  const card = (id: string, e: MouseEvent & { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect()
    ui.openUserCard(id, r.left, r.bottom + 6, e.currentTarget)
  }
  // "Mention" on a person's card puts them in the composer.
  $effect(() => {
    const id = ui.mentionRequest
    if (!id) return
    ui.mentionRequest = null
    text = text && !/\s$/.test(text) ? `${text} ${id} ` : `${text}${id} `
    tick().then(() => { area?.focus(); area?.setSelectionRange(text.length, text.length) })
  })
  let toast = $state('')
  const say = (t: string) => { toast = t; setTimeout(() => (toast = ''), 3200) }
  // Deleting is permanent: the first press arms the button, the second one deletes.
  let delArm = $state<string | null>(null)
  function armDelete(id: string) {
    if (delArm !== id) { delArm = id; say(t('Press the bin again to delete this message')); setTimeout(() => { if (delArm === id) delArm = null }, 4000); return }
    delArm = null
    chat.deleteMessage(id).catch(() => say(t('Could not delete the message')))
  }
  async function copyLink(m: Msg) {
    try {
      await navigator.clipboard.writeText(chat.permalink(chat.activeRoom!, m.id))
      toast = t('Link copied')
    } catch {
      toast = t('Could not copy the link')
    }
    setTimeout(() => (toast = ''), 1800)
  }
  // ---- Attachments: they wait in a tray (with a preview and progress) until you send ----
  interface Pending { id: number; file: File; preview?: string; progress: number; error?: string; /** A picture from pasted text: sent right after the message. */ after?: boolean }
  let tray = $state<Pending[]>([])
  let nextId = 0
  let uploading = $state(false)
  let maxUpload = 0 // the server's limit in bytes, 0 until known
  // Files shared into Tessera from another app, once a room was chosen for them: they wait in the tray like any attachment.
  $effect(() => {
    if (ui.incomingFiles.length && chat.activeRoom) { const f = ui.incomingFiles; ui.incomingFiles = []; void addFiles(f) }
  })
  async function addFiles(files: Iterable<File>, after = false) {
    if (!maxUpload) maxUpload = await chat.maxUploadSize()
    for (const file of files) {
      if (maxUpload && file.size > maxUpload) { notice = t('{file} is {size}, and this server accepts files up to {max}.', { file: file.name, size: mb(file.size), max: mb(maxUpload) }); continue }
      tray.push({ id: nextId++, file, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined, progress: 0, after })
    }
    tick().then(() => area?.focus())
  }
  const mb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`)
  function removePending(id: number) {
    const p = tray.find((t) => t.id === id)
    if (p?.preview) URL.revokeObjectURL(p.preview)
    tray = tray.filter((t) => t.id !== id)
  }
  /** Send the tray's files one after another. A failure stops there and leaves it, marked, to retry or remove. */
  async function sendTray(list: Pending[] = tray): Promise<boolean> {
    uploading = true
    try {
      for (const p of [...list]) {
        p.error = undefined
        try {
          await chat.upload(p.file, (l, t) => (p.progress = t ? l / t : 0))
        } catch (e) {
          p.error = friendlyError(e)
          return false
        }
        removePending(p.id)
      }
      return true
    } finally {
      uploading = false
    }
  }
  /** Insert text at the caret (or over the selection) and keep the caret after it. */
  function insertText(s: string) {
    const a = area?.selectionStart ?? text.length
    const b = area?.selectionEnd ?? text.length
    const lead = a > 0 && !text.slice(0, a).endsWith('\n') && /^(\||[-+•]|\d+[.)]|```|>)/.test(s) ? '\n' : ''
    text = text.slice(0, a) + lead + s + text.slice(b)
    const at = a + lead.length + s.length
    tick().then(() => { area?.focus(); area?.setSelectionRange(at, at); caret = at })
  }
  /** Fetch a picture that was pasted as an address or inline data. */
  async function fetchImage(src: string, n: number): Promise<File | null> {
    try {
      const r = await fetch(src, { credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (!r.ok) return null
      const blob = await r.blob()
      if (!blob.type.startsWith('image/')) return null
      return new File([blob], `image-${n}.${blob.type.split('/')[1]?.split('+')[0] || 'png'}`, { type: blob.type })
    } catch {
      return null
    }
  }
  async function paste(e: ClipboardEvent) {
    const cd = e.clipboardData
    const files = [...(cd?.files ?? [])].filter((f) => f.type.startsWith('image/'))
    const html = cd?.getData('text/html') ?? ''
    // Formatted text keeps its layout: lists, tables, bold, links, quotes. Text from a code editor or a terminal stays as it is.
    if (html && !(files.length && !/<(img|table|ul|ol|p)\b/i.test(html)) && hasStructure(html)) {
      const { md, images } = htmlToMarkdown(html)
      if (md || images.length) {
        e.preventDefault()
        if (md) insertText(md)
        if (images.length) {
          const got: File[] = []
          let missed = 0
          for (const [i, src] of images.entries()) {
            const f = await fetchImage(src, i + 1)
            if (f) got.push(f); else missed++
          }
          await addFiles(got, true)
          // addFiles skips (and tells about) a picture over the server's limit; any other miss is told here.
          if (missed) notice = t('An image could not be retrieved and was not attached')
          else if (got.length && tray.filter((p) => p.after).length < got.length) notice = t('An image could not be retrieved and was not attached')
        }
        return
      }
    }
    if (!files.length) return
    e.preventDefault()
    addFiles(files)
  }
  function pick(e: Event) {
    const input = e.target as HTMLInputElement
    if (input.files?.length) addFiles([...input.files])
    input.value = ''
  }
  // A drag over the room shows where it will land.
  let dragDepth = $state(0)
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')
  function drop(e: DragEvent) {
    e.preventDefault()
    dragDepth = 0
    if (e.dataTransfer?.files.length) addFiles([...e.dataTransfer.files])
  }

  // ---- Voice messages ----
  const micOk = canRecord()
  let recording = $state(false)
  let voiceProgress = $state<number | null>(null) // while a recording is being sent
  async function sendRecorded(r: Recorded) {
    recording = false
    voiceProgress = 0
    try {
      await chat.sendVoice(r, (l, t) => (voiceProgress = t ? l / t : 0))
    } catch (e) {
      notice = t('The voice message was not sent: {why}', { why: friendlyError(e) })
    } finally {
      voiceProgress = null
    }
  }

  // ---- Formatting: Markdown markers around the selection ----
  function applyEdit(r: Edit) {
    text = r.text
    tick().then(() => { area?.focus(); area?.setSelectionRange(r.start, r.end); caret = r.end })
  }
  const mark = (m: string) => area && applyEdit(wrap(text, area.selectionStart, area.selectionEnd, m))
  const fmtCode = () => area && applyEdit(codeFormat(text, area.selectionStart, area.selectionEnd))
  const fmtQuote = () => area && applyEdit(quoteLines(text, area.selectionStart, area.selectionEnd))
</script>

{#snippet delivery(m: Msg)}
  {#if m.state === 'failed'}
    <span class="tick st-failed" role="group" aria-label={t("This message was not sent")}>
      <Icon name="alert" size={14} /><span class="note">{t("Not sent")}</span>
      <button onclick={() => chat.retrySend(m.id)}>{t('Retry')}</button><button onclick={() => chat.discardUnsent(m.id)}>{t('Delete')}</button>
    </span>
  {:else if m.state && (m.state === 'sending' || ui.ticks === 'all' || (ui.ticks === 'latest' && m.id === lastMineId))}
    {@const word = ({ sending: t('Sending'), sent: t('Sent'), seen: t('Seen') })[m.state]}
    <!-- keyed so each change of state plays its small pop-in, once -->
    {#key m.state}
      <span class="tick st-{m.state}" in:pop={{ from: 0.6, duration: m.state === 'sending' ? 0 : 220 }} title={m.state === 'sending' ? t('Sending…') : m.state === 'sent' ? t('Sent {time}', { time: fmt(m.ts) }) : t('Seen {time}', { time: fmt(m.ts) })}>
        {#if m.state === 'sending'}<span class="spin" aria-hidden="true"></span>{:else}<Icon name={m.state === 'seen' ? 'checks' : 'check'} size={15} />{/if}
        <span class="sr">{word}</span>
      </span>
    {/key}
  {/if}
{/snippet}

<svelte:window bind:innerWidth={vw} />
<main class="main" style:--accent={roomAccent} style:--accent-ink={roomAccent ? '#ffffff' : undefined} style:--accent-text={roomAccent ? `color-mix(in srgb, ${roomAccent} 55%, var(--text))` : undefined} ondragover={(e) => e.preventDefault()} ondragenter={(e) => hasFiles(e) && dragDepth++} ondragleave={() => (dragDepth = Math.max(0, dragDepth - 1))} ondrop={drop}>
  {#if dragDepth > 0 && chat.active}<div class="dropzone" aria-hidden="true"><span><Icon name="clip" size={22} /> {t('Drop to attach')}</span></div>{/if}
  {#if !chat.active && chat.routeMissing}
    <div class="empty"><Icon name="lock" size={40} /><h1>{t('You are not in this room')}</h1><p class="mono">{chat.routeHint?.room === chat.routeMissing ? chat.routeHint.label : chat.routeMissing}</p>
      <button class="btn" onclick={() => { notice = ''; chat.joinRoute().catch((e) => (notice = String(e.message ?? e))) }}>{t('Join room')}</button>
      {#if notice}<p class="err" role="alert">{notice}</p>{/if}
    </div>
  {:else if !chat.active}
    <div class="empty"><Icon name="hash" size={40} /><h1>{t('Select a conversation')}</h1><p>{jump[0]}<kbd class="mono">Ctrl K</kbd>{jump[1]}</p></div>
  {:else}
    <header>
      <button class="icon-btn back" onclick={() => chat.closeRoom()} aria-label={t("Back to rooms")}><Icon name="back" /></button>
      <button class="icon-btn listbtn" class:on={ui.listHidden} onclick={() => ui.setListHidden(!ui.listHidden)} aria-label={ui.listHidden ? t('Show the room list') : t('Hide the room list')} aria-pressed={ui.listHidden} title="{ui.listHidden ? t('Show the room list') : t('Hide the room list')} (Ctrl+\)"><Icon name="sidebar" /></button>
      <span class="hdav"><Avatar name={chat.active.name} size={32} round={chat.active.isDM} src={chat.active.avatar} presence={chat.active.dmUser ? (chat.presenceOf(chat.active.dmUser) ?? 'offline') : undefined} /></span>
      <div class="title"><h1>{chat.active.name}{#if chat.active.favourite}<span class="muted favmark" title={t("Favourite")}><Icon name="star" size={14} /><span class="sr">{t("Favourite")}</span></span>{/if}{#if chat.isQuiet(chat.active.id)}<span class="muted" title={t("Quiet reading: people are not shown that you read this room")}><Icon name="eyeOff" size={14} /><span class="sr">{t("Quiet reading")}</span></span>{/if}{#if chat.active.notifs === 'mute'}<span class="muted" title={t("Notifications are muted")}><Icon name="bellOff" size={14} /><span class="sr">{t("Muted")}</span></span>{/if}</h1>{#if chat.active.dmUser}<span class="topic">{({ online: t('Online'), unavailable: t('Away'), offline: t('Offline') })[chat.presenceOf(chat.active.dmUser) ?? 'offline']}</span>{:else if chat.active.topic}<span class="topic">{chat.active.topic}</span>{:else}<span class="topic">{chat.active.memberCount === 1 ? t('{n} member', { n: chat.active.memberCount }) : t('{n} members', { n: chat.active.memberCount })}</span>{/if}</div>
      {#if chat.active.encrypted}<span class="enc" title={t("End-to-end encrypted")}><Icon name="lock" size={13} /> {t("Encrypted")}</span>{/if}
{#if chat.active.isDM && calls.supported && !calls.active}<button class="icon-btn callbtn" onclick={() => calls.place(chat.active!.id, false).catch(() => {})} aria-label={t("Voice call")} title={t("Voice call")}><Icon name="phone" /></button><button class="icon-btn callbtn" onclick={() => calls.place(chat.active!.id, true).catch(() => {})} aria-label={t("Video call")} title={t("Video call")}><Icon name="video" /></button>{/if}
<JumpMenu />
 <button class="icon-btn" class:on={ui.roomSearch} onclick={() => { ui.roomSearch = !ui.roomSearch; if (ui.roomSearch) { chat.closeThread(); ui.media = false } }} aria-label={t("Search in this room")} aria-pressed={ui.roomSearch} title={t("Search in this room (Ctrl+Shift+F)")}><Icon name="search" /></button>
      <button class="icon-btn" class:on={ui.media} onclick={() => { ui.media = !ui.media; if (ui.media) { chat.closeThread(); ui.roomSearch = false } }} aria-label={t('Shared media')} aria-pressed={ui.media} title={t('Shared media')}><Icon name="image" /></button>
      <button class="icon-btn" aria-label={t("Room menu")} aria-haspopup="menu" onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); ui.openRoomMenu(chat.active!.id, b.right - 220, b.bottom + 4, e.currentTarget) }}><Icon name="more" /></button>
      <button class="icon-btn" class:on={ui.details} onclick={() => { ui.details = !ui.details; if (ui.details) ui.media = false }} aria-label={t("Room details")} aria-pressed={ui.details}><Icon name="info" /></button>
    </header>

    {#if chat.pinned.length}
      <div class="pinbar">
        <button class="pin-main" onclick={() => { const p = chat.pinned.at(-1)!; chat.focusEvent = p.id }} title={t("Jump to pinned message")}>
          <Icon name="pin" size={14} /><b>{chat.pinned.at(-1)!.sender}</b><span>{chat.pinned.at(-1)!.body}</span>
        </button>
        {#if chat.pinned.length > 1}<button class="pin-count" aria-expanded={pins} onclick={() => (pins = !pins)}>{t('{n} pinned', { n: chat.pinned.length })}</button>{/if}
        {#if pins}
          <ul class="pinlist" aria-label={t("Pinned messages")}>
            {#each [...chat.pinned].reverse() as p (p.id)}
              <li><button onclick={() => { chat.focusEvent = p.id; pins = false }}><b>{p.sender}</b><span>{p.body}</span></button>{#if chat.canPin}<button class="icon-btn" onclick={() => chat.togglePin(p.id)} aria-label={t("Unpin message from {name}", { name: p.sender })}><Icon name="x" size={14} /></button>{/if}</li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
    {#if away}<button class="latest" onclick={toLatest}><Icon name="chevron" size={14} /> {t("Jump to latest")}</button>{/if}
    <div class="scroll" data-layout={layout} bind:this={scroller} {onscroll} onloadcapture={restore}>
      <!-- Sticky and of no height, so the bar showing or going never moves the messages. -->
      <div class="freshwrap">{#if fresh && freshAbove && !freshGone}<div class="freshbar" role="status"><button class="go" onclick={toFresh}><Icon name="chevron" size={14} /> {freshLabel}<span class="jump">{t('Jump to first')}</span></button><button class="icon-btn" onclick={() => (freshGone = true)} aria-label={t('Dismiss')}><Icon name="x" size={14} /></button></div>{/if}</div>
      <!-- What sits above the rows. The loader keeps one fixed height, so it showing or going never moves the messages. -->
      <div class="top" bind:this={topArea}>
      {#if !chat.messages.length && !chat.ready}<Skeleton variant="timeline" />{/if}
      {#if chat.olderError && !chat.loadingOlder}
        <div class="note" role="alert">{t("Could not load earlier messages.")} <button class="retry" onclick={() => chat.loadOlder()}>{t("Try again")}</button></div>
      {/if}
      {#if chat.olderAvailable && !chat.olderError}
        <div class="sentinel" bind:this={topEl} role="status">{#if chat.loadingOlder}<span class="spin" aria-hidden="true"></span> {t('Loading earlier messages…')}{/if}</div>
      {:else if rows.length}
        <p class="start">{t("This is the beginning of the conversation.")}</p>
      {/if}
      </div>
      <div class="rows" class:virt bind:this={rowsEl}>
      {#if virt}<div class="vpad" style:height="{win.top}px" aria-hidden="true"></div>{/if}
      {#each shown as { m, newDay, cont } (m.id)}
        {#if newDay}<div class="day" role="separator"><span>{dayLabel(m.ts)}</span></div>{/if}
        {#if fresh && m.id === fresh.first}<div class="newline" role="separator" aria-label={t('New messages')}><span>{t('New')}</span></div>{/if}
        {#if m.notice}<div class="sys" data-id={m.id}>{m.notice} <time>{fmt(m.ts)}</time></div>{:else}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <article onclick={(e) => tapMessage(e, m.id)} oncontextmenu={(e) => menuKey(e, m.id)} onpointerdown={(e) => pressStart(e, m.id)} onpointermove={pressMove} onpointerup={cancelPress} onpointercancel={cancelPress} class:mine={m.mine} class:cont class:pending={m.pending} class:active={picker === m.id || picker === m.id + ':row' || seenFor === m.id || tapped === m.id} class:mention={m.mentionsMe} data-id={m.id}>
          <div class="gutter">
            {#if !cont}<!-- a mouse shortcut: the sender's name beside it is the accessible way to open the same card --><button class="avbtn" onclick={(e) => card(m.sender, e)} tabindex="-1" aria-hidden="true"><Avatar name={m.senderName} size={36} round src={m.senderAvatar} presence={m.mine ? undefined : chat.presenceOf(m.sender)} /></button>{:else}<time>{fmt(m.ts)}</time>{/if}
          </div>
          <div class="body">
            {#if !cont || layout === 'lines'}<div class="head"><button class="who" onclick={(e) => card(m.sender, e)} aria-haspopup="dialog"><b>{m.senderName}</b></button><time>{fmt(m.ts)}</time>{#if m.pinned}<span class="pinned" title={t("Pinned")}><Icon name="pin" size={12} /> {t("Pinned")}</span>{/if}{#if chat.isSaved(m.id)}<span class="pinned saved" title={t("Saved")}><Icon name="bookmark" size={12} /> {t("Saved")}</span>{/if}{#if chat.reminderFor(m.id)}{@const due = chat.reminderFor(m.id)!.due}<span class="pinned remind" title={t("Reminder {when}", { when: new Date(due).toLocaleString() })}><Icon name="clock" size={12} /> {remindLabel(due)}</span>{/if}</div>{:else if m.pinned || chat.isSaved(m.id) || chat.reminderFor(m.id)}<div class="marks">{#if m.pinned}<span class="pinned" title={t("Pinned")}><Icon name="pin" size={12} /> {t("Pinned")}</span>{/if}{#if chat.isSaved(m.id)}<span class="pinned saved" title={t("Saved")}><Icon name="bookmark" size={12} /> {t("Saved")}</span>{/if}{#if chat.reminderFor(m.id)}{@const due = chat.reminderFor(m.id)!.due}<span class="pinned remind" title={t("Reminder {when}", { when: new Date(due).toLocaleString() })}><Icon name="clock" size={12} /> {remindLabel(due)}</span>{/if}</div>{/if}
            {#if m.replyTo}<button type="button" class="quote" onclick={() => chat.jumpToEvent(m.replyTo!)} title={t("Go to the replied message")}><Icon name="reply" size={12} /> <b>{byId(m.replyTo)?.senderName ?? ''}</b> {plainMentions(byId(m.replyTo)?.body ?? t('earlier message'), chat.nameOf)}</button>{/if}
            {#if m.video}<VideoPlayer v={m.video} name={m.attachment?.name ?? m.body} sender={m.senderName} ts={m.ts} blurhash={m.blurhash} />{#if m.attachment?.caption}<div class="text caption">{@html render(m.attachment.caption, { name: chat.nameOf, me: chat.userId })}</div>{/if}{:else if m.attachment}<FileCard {...m.attachment} sender={m.senderName} ts={m.ts} />{#if m.attachment.caption}<div class="text caption">{@html render(m.attachment.caption, { name: chat.nameOf, me: chat.userId })}</div>{/if}{:else if m.audio}<AudioPlayer mxc={m.audio.mxc} file={m.audio.file} duration={m.audio.duration} waveform={m.audio.waveform} voice={m.audio.voice} name={m.audio.name} />{:else if m.poll}<PollCard {m} />{:else if m.location}<a class="loc" href={mapLink(m.location.lat, m.location.lon)} target="_blank" rel="noopener noreferrer"><Icon name="pin" size={16} /><span><b>{m.location.label}</b><small>{t("Open in a map")}</small></span></a>{:else if m.imageMxc}<Photo mxc={m.imageMxc} file={m.imageFile} w={m.imageW} h={m.imageH} blurhash={m.blurhash} alt={m.body} onopen={(opener) => (ui.viewer = { id: m.id, opener })} />{:else}<div class="line"><div class="text" class:utd={m.undecryptable} class:emote={m.emote} class:rich={!!m.html} use:pills use:spoilers={m.id} use:codeblocks>{#if m.emote}<span class="who-emote">* {m.senderName}</span>{" "}{/if}{#if m.html}{@html m.html}{:else}{@html render(m.body, { name: chat.nameOf, me: chat.userId, pills: m.pills })}{/if}{#if m.edited}<span class="edited"> {t("(edited)")}</span>{/if}</div>{#if m.mine}{@render delivery(m)}{/if}</div>{/if}
            {#if m.body && !m.attachment && !m.imageMxc && !m.audio && !m.poll && !m.location && !m.undecryptable}<LinkPreview body={m.body} encrypted={!!chat.active?.encrypted} />{/if}
            {#if m.threadReplies}<button class="thread-link" onclick={() => chat.openThread(m.id)}><Icon name="thread" size={13} /> {m.threadReplies === 1 ? t('{n} reply', { n: m.threadReplies }) : t('{n} replies', { n: m.threadReplies })}</button>{/if}
            {#if m.seenBy?.length}
              {@const who = m.seenBy}
              {@const others = who.filter((s) => !s.me)}
              {@const self = who.find((s) => s.me)}
              {@const priv = !chat.privacy.receipts || (!!chat.activeRoom && chat.isQuiet(chat.activeRoom))}
              {@const names = others.map((s) => s.name).join(', ')}
              {@const label = others.length ? (self ? t(priv ? "Seen by {names}. Read up to here by you ({name}), only you can see this" : "Seen by {names}. Read up to here by you ({name})", { names, name: self.name }) : t("Seen by {names}", { names })) : t(priv ? "Read up to here by you ({name}), only you can see this" : "Read up to here by you ({name})", { name: self?.name ?? '' })}
              {@const dm = !!chat.active?.isDM}
              {@const room = self ? 3 : 4}
              <div class="seen" title={label}>
                <button class="seen-btn" aria-expanded={seenFor === m.id} aria-label={t("{what}. Show who and when", { what: label })} onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); const s = scroller?.getBoundingClientRect(); seenUp = !!s && b.bottom + 260 > s.bottom; seenStart = !!s && b.right - 248 < s.left; seenFor = seenFor === m.id ? null : m.id }}>
                  <span class="stack">{#each others.slice(0, room) as s (s.id)}<span class="sa" in:pop><Avatar name={s.name} size={16} round src={s.avatar} /></span>{/each}{#if self}<span class="sa me" class:priv in:pop><Avatar name={self.name} size={16} round src={self.avatar} /></span>{/if}</span>
                  {#if dm && others[0]?.ts}<span class="when">{t("Seen {time}", { time: fmt(others[0].ts) })}</span>{:else if others.length > room}<span class="when">+{others.length - room}</span>{:else if dm && others.length}<span class="when">{t("Seen")}</span>{/if}
                </button>
                {#if seenFor === m.id}
                  <ul class="seen-list" class:up={seenUp} class:start={seenStart} aria-label={t("Seen by")}>
                    {#each who as s (s.id)}<li class:me={s.me}><Avatar name={s.name} size={20} round src={s.avatar} /><span class="who">{s.me ? t(priv ? "You (read up to here, private)" : "You (read up to here)") : s.name}</span>{#if s.ts}<time>{fmt(s.ts)}</time>{/if}</li>{/each}
                  </ul>
                {/if}
              </div>
            {:else if m.id === newestId}
              <!-- Room for the readers' line the newest message gets a moment after it arrives (mine, once read): without it the line
                   pushed the whole list up by its height, late, and the messages seemed to jump. -->
              <div class="seen-room" aria-hidden="true"></div>
            {/if}
            {#if Object.keys(m.reactions).length}
              <div class="reacts">{#each Object.entries(m.reactions) as [k, n] (k)}
                {@const who = m.reactors[k] ?? []}
                {@const mine = who.some((u) => u.id === chat.userId)}
                {@const names = who.map((u) => (u.id === chat.userId ? t('You') : u.name)).join(', ')}
                <button class:mine data-who={[emojiCode(k), names].filter(Boolean).join(' · ')} onclick={() => chat.react(m.id, k)} aria-pressed={mine} aria-label={mine ? t('{emoji} {n}: {names}. Remove your reaction', { emoji: k, n, names }) : t('{emoji} {n}: {names}. Add your reaction', { emoji: k, n, names })}><span>{k}</span> {n}</button>
              {/each}
                <span class="pw addr"><button class="icon-btn addreact" onclick={() => (picker = picker === m.id + ':row' ? null : m.id + ':row')} aria-label={t("Add reaction")}><Icon name="smilePlus" size={15} /></button>
                  {#if picker === m.id + ':row'}<EmojiPicker onpick={(e) => chat.react(m.id, e)} onclose={() => (picker = null)} />{/if}</span></div>
            {/if}
          </div>
          <div class="tools">
            {#each QUICK as e (e)}<button class="icon-btn quick" onclick={() => chat.react(m.id, e)} aria-label={t("React {emoji}", { emoji: e })}>{e}</button>{/each}
            <span class="pw"><button class="icon-btn" onclick={() => (picker = picker === m.id ? null : m.id)} aria-label={t("More reactions")}><Icon name="smile" size={16} /></button>
              {#if picker === m.id}<EmojiPicker onpick={(e) => chat.react(m.id, e)} onclose={() => (picker = null)} />{/if}</span>
            <button class="icon-btn" onclick={() => { replyTo = m; editing = null }} aria-label={t("Reply")}><Icon name="reply" size={16} /></button>
            {#if chat.canPin}<button class="icon-btn" onclick={() => chat.togglePin(m.id)} aria-label={m.pinned ? t('Unpin message') : t('Pin message')} aria-pressed={m.pinned}><Icon name="pin" size={16} /></button>{/if}
            <button class="icon-btn" onclick={() => copyLink(m)} aria-label={t("Copy link to message")}><Icon name="link" size={16} /></button>
            <button class="icon-btn" onclick={() => chat.openThread(m.id)} aria-label={t("Reply in thread")}><Icon name="thread" size={16} /></button>
            {#if editable(m)}<button class="icon-btn" onclick={() => { editing = m; replyTo = null; setComposer(editText(m)) }} aria-label={t("Edit")}><Icon name="edit" size={16} /></button>{/if}
            {#if m.mine}<button class="icon-btn" class:on={delArm === m.id} onclick={() => armDelete(m.id)} onblur={() => { if (delArm === m.id) delArm = null }} aria-label={delArm === m.id ? t('Press again to delete this message') : t('Delete message')} title={delArm === m.id ? t('Press again to delete this message') : t('Delete message')}><Icon name="trash" size={16} /></button>{/if}
            <MessageMore {m} />
          </div>
        </article>
        {/if}
      {/each}
      {#if virt}<div class="vpad" style:height="{win.bottom}px" aria-hidden="true"></div>{/if}
      </div>
    </div>

    {#if camera}<CameraCapture onphoto={(f) => addFiles([f])} onclose={() => (camera = false)} />{/if}
    {#if assist}<AiAssist kind={assist} text={fromComposer(text, picked)} onclose={() => (assist = null)} onuse={(r) => setComposer(r)} />{/if}
    {#if scheduling && scheduling === chat.activeRoom}<ScheduleSend text={fromComposer(text, picked)} submit={scheduleAt} onclose={() => (scheduling = null)} />{/if}
    {#if scheduledList && chat.activeRoom}<ScheduledList room={chat.activeRoom} onclose={() => (scheduledList = false)} />{/if}
    {#if toast || ui.toast}<div class="toast" role="status">{toast || ui.toast}</div>{/if}
    <div class="typing" aria-live="polite">{#if chat.typing.length}<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>{chat.typing.length > 2 ? t('Several people are typing') : chat.typing.length > 1 ? t('{a} and {b} are typing', { a: chat.typing[0], b: chat.typing[1] }) : t('{name} is typing', { name: chat.typing[0] })}{:else if status}<span class="status st-{status.state}"><Icon name={status.state === 'seen' ? 'checks' : 'check'} size={13} />{status.text}</span>{/if}</div>
    <footer>
      {#if notice}<div class="ctx err" role="alert">{notice}</div>{/if}
      {#if waiting}<button class="ctx waiting" onclick={() => (scheduledList = true)} aria-haspopup="dialog"><Icon name="clock" size={14} /> {t('{n} scheduled', { n: waiting })}</button>{/if}
      <div class="composer">
        {#if replyTo}{@const rep = t('Replying to {name}', { name: '\u0001' }).split('\u0001')}<div class="ctx"><Icon name="reply" size={14} /> {rep[0]}<b>{replyTo.senderName}</b>{rep[1]}<span class="clip">{plainMentions(replyTo.body, chat.nameOf)}</span><button class="icon-btn" onclick={() => (replyTo = null)} aria-label={t("Cancel reply")}><Icon name="x" size={14} /></button></div>{/if}
        {#if replyIdeas && replyIdeas.id === ideaKey && !text.trim() && !tray.length && !editing && !aiMode}<div class="ideas" role="group" aria-label={t('Suggested replies')}>{#each replyIdeas.items as s (s)}<span class="idea"><button class="say" onclick={() => sendIdea(s)} title={t('Send this reply')}>{s}</button><button class="icon-btn pen" onclick={() => takeIdea(s)} aria-label={t('Edit before sending')} title={t('Edit before sending')}><Icon name="edit" size={13} /></button></span>{/each}<button class="icon-btn" onclick={() => { replyIdeas = null; area?.focus() }} aria-label={t('Hide suggestions')}><Icon name="x" size={14} /></button></div>{/if}
        {#if aiMode}<div class="ctx ai"><span role="status" style="flex:1"><Icon name="star" size={14} /> {aiBusy ? t('Writing…') : t('AI prompt mode: Enter sends your instruction to {host} and writes the message here for you to review. Nothing is posted yet.', { host: aiHost })}</span><button class="icon-btn" onclick={aiOff} aria-label={t('Leave AI prompt mode')}><Icon name="x" size={14} /></button></div>{/if}
        {#if editing}<div class="ctx"><Icon name="edit" size={14} /> {editing.spoiler !== undefined ? t("Editing spoiler: it stays hidden until pressed") : t("Editing message")}<button class="icon-btn" onclick={() => { editing = null; text = ''; picked = {} }} aria-label={t("Cancel edit")}><Icon name="x" size={14} /></button></div>{/if}
        {#if suggestions.length}
          <ul class="mentions" id="mention-list" role="listbox" aria-label={emojiQuery !== null && inviteQuery === null ? t('Emoji suggestions') : t('Mention suggestions')}>
            {#each suggestions as u, i (u.id)}
              <li role="option" aria-selected={i === sel} class:on={i === sel} onmousedown={(e) => { e.preventDefault(); complete(u) }}>{#if u.emoji}<span class="emo" aria-hidden="true">{u.emoji}</span><span>:{u.name}:</span>{:else}<Avatar name={u.name} size={22} round src={u.avatar} presence={chat.presenceOf(u.id)} /><span>{#each highlight(u.name, query ?? '') as p, i (i)}{#if p.hit}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}</span><small>{u.id}</small>{/if}</li>
            {/each}
          </ul>
        {/if}
        {#if tray.length}
          <ul class="tray" aria-label={t("Files to send")}>
            {#each tray as p (p.id)}
              <li class:bad={!!p.error}>
                {#if p.preview}<img src={p.preview} alt="" />{:else}<span class="ico" aria-hidden="true"><Icon name="clip" size={18} /></span>{/if}
                <span class="meta"><b>{p.file.name}</b><small>{p.error ?? (uploading && p.progress > 0 ? `${Math.round(p.progress * 100)}%` : mb(p.file.size))}</small></span>
                {#if uploading && !p.error}<span class="bar" role="progressbar" aria-label={t("Uploading {name}", { name: p.file.name })} aria-valuenow={Math.round(p.progress * 100)} aria-valuemin="0" aria-valuemax="100"><i style="width:{Math.round(p.progress * 100)}%"></i></span>{/if}
                <button class="icon-btn" onclick={() => removePending(p.id)} aria-label={t("Remove {name}", { name: p.file.name })} disabled={uploading && !p.error}><Icon name="x" size={14} /></button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if !recording && voiceProgress === null}
          <div class="fmt" class:keep={ui.composerExpanded} role="toolbar" aria-label={t("Formatting")}>
            <button class="icon-btn" onmousedown={(e) => e.preventDefault()} onclick={() => mark('**')} aria-label={t("Bold")} title={t("Bold (Ctrl+B)")}><b>B</b></button>
            <button class="icon-btn" onmousedown={(e) => e.preventDefault()} onclick={() => mark('*')} aria-label={t("Italic")} title={t("Italic (Ctrl+I)")}><i>I</i></button>
            <button class="icon-btn" onmousedown={(e) => e.preventDefault()} onclick={() => mark('~~')} aria-label={t("Strikethrough")} title={t("Strikethrough (Ctrl+Shift+X)")}><s>S</s></button>
            <button class="icon-btn mono" onmousedown={(e) => e.preventDefault()} onclick={fmtCode} aria-label={t("Code")} title={t("Code (Ctrl+E for inline)")}>&lt;/&gt;</button>
            <button class="icon-btn" onmousedown={(e) => e.preventDefault()} onclick={fmtQuote} aria-label={t("Quote")} title={t("Quote")}>❝</button>
            <button class="icon-btn expand" onmousedown={(e) => e.preventDefault()} onclick={() => { ui.composerExpanded = !ui.composerExpanded; area?.focus() }} aria-label={ui.composerExpanded ? t('Shrink the message box') : t('Expand the message box')} aria-pressed={ui.composerExpanded} title={ui.composerExpanded ? t('Shrink the message box') : t('Expand the message box')}><Icon name={ui.composerExpanded ? 'collapse' : 'expand'} size={15} /></button>
          </div>
        {/if}
        <div class="input">
          {#if recording}
            <VoiceRecorder onsend={sendRecorded} oncancel={() => (recording = false)} onerror={(why) => { recording = false; notice = why }} />
          {:else if voiceProgress !== null}
            <div class="sendingvoice" role="status"><span class="spin" aria-hidden="true"></span> {t("Sending voice message… {pct}%", { pct: Math.round(voiceProgress * 100) })}</div>
          {:else}
          <ComposerMore onfiles={() => fileInput?.click()} />
          {#if canCapture() && !editing && !aiMode}<button class="icon-btn" onclick={() => (camera = true)} aria-haspopup="dialog" aria-label={t('Take a photo')} title={t('Take a photo')}><Icon name="camera" /></button>{/if}
          {#if aiPrefs.ready && !editing}<AiMenu mode={aiMode} hasText={!!text.trim()} onmode={(on) => (on ? (aiMode = true) : aiOff())} onassist={(k) => (assist = k)} />{/if}
          <input type="file" multiple hidden bind:this={fileInput} onchange={pick} />
          <div class="field"><div class="mirror" aria-hidden="true" bind:this={mirror}>{#each pieces as p, i (i)}{#if p.pill}<span class="pill">{p.t}</span>{:else}{p.t}{/if}{/each}</div>
          <textarea rows="1" class:big={ui.composerExpanded} bind:this={area} bind:value={text} onscroll={syncScroll} onkeydown={keydown} onpaste={paste} oninput={() => (caret = area?.selectionStart ?? 0)} onclick={() => (caret = area?.selectionStart ?? 0)} role="combobox" aria-expanded={suggestions.length > 0} aria-controls="mention-list" aria-autocomplete="list" placeholder={aiMode ? t("Describe the message to write, then press Enter") : t("Message {name}", { name: chat.active.name })} aria-label={t("Message")}></textarea></div>
          <span class="pw"><button class="icon-btn" onclick={() => (picker = picker === 'composer' ? null : 'composer')} aria-label={t("Insert emoji")}><Icon name="smile" /></button>
            {#if picker === 'composer'}<EmojiPicker onpick={(e) => (text += e)} onclose={() => (picker = null)} />{/if}</span>
          {#if !editing && !aiMode}<span class="pw"><button class="icon-btn" onclick={() => (picker = picker === 'stickers' ? null : 'stickers')} aria-label={t('Stickers and GIFs')} aria-haspopup="dialog" title={t('Stickers and GIFs')}><Icon name="sticker" /></button>
            {#if picker === 'stickers'}<StickerPicker onclose={() => (picker = null)} />{/if}</span>{/if}
          {#if !text.trim() && !tray.length && micOk && !editing && !aiMode}
            <button class="send mic" onclick={() => (recording = true)} aria-label={t("Record a voice message")} title={t("Record a voice message")}><Icon name="mic" size={18} /></button>
          {:else}
            {#if chat.scheduleOk && !editing}<button class="icon-btn later" onclick={() => (scheduling = chat.activeRoom)} aria-haspopup="dialog" disabled={aiMode || !text.trim() || tray.length > 0 || uploading} aria-label={t('Send later')} title={tray.length ? t('Send later (not with files)') : t('Send later')}><Icon name="clock" size={17} /></button>{/if}
            <button class="send" onclick={aiMode ? runPrompt : submit} disabled={aiMode ? !text.trim() || aiBusy : (!text.trim() && !tray.length) || uploading} aria-label={aiMode ? t("Write the message") : t("Send message")}><Icon name="send" size={17} /></button>
          {/if}
          {/if}
        </div>
      </div>
      <div class="hint">{ui.composerExpanded ? t("Ctrl+Enter to send · Enter for a new line · Ctrl+B / I for bold and italic · :emoji: · /invite @user") : t("Enter to send · Shift+Enter for a new line · ↑ edits your last message · Ctrl+B / I for bold and italic · :emoji: · /invite @user")}</div>
    </footer>
  {/if}
</main>

<style>
  .loc { display: inline-flex; align-items: center; gap: 10px; margin-top: 4px; padding: 8px 12px; border-radius: 10px; background: var(--tile); border-left: 3px solid var(--accent); color: var(--text); text-decoration: none; } .loc span { display: grid; } .loc small { color: var(--muted); }
  main { position: relative; display: flex; flex-direction: column; min-width: 0; height: 100%; background: var(--bg); }
  .empty { margin: auto; padding: 24px; text-align: center; color: var(--muted); display: grid; justify-items: center; gap: 4px; } .empty h1 { margin: 10px 0 0; font-size: 20px; color: var(--text); } .empty p { margin: 0; }
  header { display: flex; align-items: center; gap: 12px; height: 56px; padding: 0 16px; border-bottom: 1px solid var(--line); flex: none; }
  .back { display: none; } @media (max-width: 720px) { .back { display: grid; } .listbtn { display: none; } }
  /* On a phone the header has no room for call buttons next to the title: they move into the room menu. */
  @media (max-width: 520px) { .callbtn { display: none; } }
  .title h1 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title { flex: 1 1 0; min-width: 0; display: grid; line-height: 1.25; } h1 { margin: 0; font-size: 15px; font-weight: 700; letter-spacing: -.01em; } .topic { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .enc { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--ok); padding: 3px 9px; border-radius: 999px; background: color-mix(in srgb, var(--ok) 14%, transparent); }
  /* The reader's place is kept by restore() in the script, the same way in every browser; the browser's own anchoring would add its correction to it. */
  .scroll { position: relative; flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 8px 0 4px; overflow-anchor: none; overscroll-behavior: contain; }
  .note { text-align: center; color: var(--muted); font-size: 12px; padding: 8px; }
  .sys { text-align: center; color: var(--muted); font-size: 12px; margin: 6px 20px; } .sys time { opacity: .7; margin-left: 4px; }
  .newline { display: flex; align-items: center; gap: 10px; margin: 10px 20px 2px; color: var(--danger); font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; } .newline::before, .newline::after { content: ''; flex: 1; height: 1px; background: var(--danger); opacity: .6; } .newline::after { flex: 0 0 24px; }
  .freshwrap { position: sticky; top: 0; height: 0; z-index: 6; }
  .freshbar { position: absolute; top: 0; width: max-content; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 2px; max-width: calc(100% - 24px); padding: 2px 4px 2px 2px; border-radius: 999px; border: 1px solid var(--line); background: var(--panel); box-shadow: var(--shadow); font-size: 13px; }
  .freshbar .go { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; } .freshbar .go :global(svg) { transform: rotate(180deg); flex: none; } .freshbar .go:hover { background: var(--tile); }
  .freshbar .jump { color: var(--accent-text, var(--accent)); font-weight: 600; margin-left: 4px; } .freshbar .icon-btn { width: 26px; height: 26px; flex: none; }
  .day { display: flex; align-items: center; gap: 12px; margin: 16px 20px 6px; color: var(--muted); font-size: 12px; font-weight: 600; } .day::before, .day::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  /* Off-screen messages skip layout and paint, which keeps long rooms fast. */
.rows.virt article { content-visibility: visible; } .vpad { flex: none; overflow-anchor: none; }
.sentinel { display: flex; align-items: center; justify-content: center; gap: 8px; height: 24px; margin: 4px 0; color: var(--muted); font-size: 12px; } .sentinel .spin { width: 10px; height: 10px; }
  .start { margin: 8px 0 4px; text-align: center; color: var(--muted); font-size: 12px; }
  .latest { position: absolute; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: 5; display: inline-flex; gap: 6px; align-items: center; padding: 7px 14px; border-radius: 999px; border: 1px solid var(--line); background: var(--panel); color: var(--text); font: inherit; font-size: 12px; box-shadow: 0 6px 20px rgb(0 0 0 / .25); cursor: pointer; } .latest :global(svg) { transform: rotate(90deg); }
  article:global(.flash) { animation: flash 1.8s ease-out; }
  @keyframes flash { 0%, 35% { background: color-mix(in srgb, var(--accent) 32%, transparent); box-shadow: inset 3px 0 0 var(--accent); } 100% { background: transparent; box-shadow: inset 3px 0 0 transparent; } }
  @media (prefers-reduced-motion: reduce) { article:global(.flash) { animation-duration: .01s; } }
  article { position: relative; display: flex; gap: 12px; padding: 2px 20px; margin-top: 10px; } article.cont { margin-top: 0; } article.mention { background: color-mix(in srgb, var(--accent) 10%, transparent); box-shadow: inset 3px 0 0 var(--accent); } article.pending { opacity: .55; } article:hover { background: color-mix(in srgb, var(--tile) 55%, transparent); }
  /* The time on a continuation row is positioned out of the flow and only faded in: showing it must never change the row's height, or every message below it jumps. */
  .gutter { position: relative; flex: none; width: 36px; padding-top: 2px; } .gutter time { position: absolute; top: 2px; left: -8px; right: -8px; opacity: 0; pointer-events: none; white-space: nowrap; font-size: 10px; color: var(--muted); text-align: center; line-height: 21px; } article:hover .gutter time, article:focus-within .gutter time { opacity: 1; }
  .body { min-width: 0; flex: 1; }
  .head { display: flex; align-items: baseline; gap: 8px; min-width: 0; } .head b { font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; } .head .who { min-width: 0; max-width: 100%; flex: 0 1 auto; overflow: hidden; } .head time { flex: none; } .head time { color: var(--muted); font-size: 11px; }
  .text.rich { white-space: normal; } .text.rich :global(pre) { white-space: pre; } .text.rich :global(p) { margin: 0 0 6px; } .text.rich :global(p:last-child) { margin-bottom: 0; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 75ch; } .text.utd { color: var(--muted); font-style: italic; } .edited { color: var(--muted); font-size: 11px; }
  .emote { font-style: italic; } .who-emote { font-weight: 600; margin-right: .35em; }
  .who { padding: 0; font: inherit; color: inherit; border-radius: 4px; } .who:hover b { text-decoration: underline; } .avbtn { padding: 0; border-radius: 50%; display: block; }
  /* A spoiler is a solid block until pressed; its reason, if any, is written on it. */
  .text :global(.spoiler) { border-radius: 4px; cursor: pointer; transition: background-color .15s, color .15s; }
  .text :global(.spoiler:not(.shown)) { background: var(--muted); color: transparent; user-select: none; }
  .text :global(.spoiler:not(.shown) *) { visibility: hidden; }
  .text :global(.spoiler:not(.shown)[data-reason])::before { content: attr(data-reason); color: var(--bg); font-size: .85em; padding: 0 4px; }
  .text :global(.spoiler.shown) { background: color-mix(in srgb, var(--muted) 18%, transparent); cursor: auto; }
  .text :global(.spoiler:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px; }
  @media (prefers-reduced-motion: reduce) { .text :global(.spoiler) { transition: none; } }
  .text :global(.mention) { padding: 0 5px; border-radius: 5px; background: color-mix(in srgb, var(--accent) 16%, transparent); color: color-mix(in srgb, var(--accent) 55%, var(--text)); font-weight: 600; white-space: nowrap; }
  .text :global(.mention i) { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: 0; box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--bg) 70%, transparent); }
  .text :global(.mention) { cursor: pointer; display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }
  .text :global(.mention:hover) { background: color-mix(in srgb, var(--accent) 28%, transparent); }
  .text :global(.mention.me) { background: var(--accent); color: var(--accent-ink); } .text :global(.mention.me i) { box-shadow: 0 0 0 1.5px var(--accent-ink); }
  .mentions mark { background: transparent; color: var(--accent-text, var(--accent)); font-weight: 700; }
  .text :global(code) { background: var(--tile); padding: 1px 5px; border-radius: 4px; font-family: var(--mono); font-size: 12.5px; } .text :global(pre) { white-space: pre; overflow-wrap: normal; margin: 6px 0; padding: 10px 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow-x: auto; } .text :global(pre code) { padding: 0; background: none; }
  .text :global(ul), .text :global(ol) { margin: 2px 0; padding-left: 22px; } .text :global(li > ul), .text :global(li > ol) { margin: 0; }
  .text :global(.tablewrap) { max-width: 100%; overflow-x: auto; margin: 6px 0; } .text :global(table) { border-collapse: collapse; font-size: 13px; } .text :global(th), .text :global(td) { border: 1px solid var(--line); padding: 4px 8px; text-align: left; vertical-align: top; } .text :global(th) { background: var(--tile); font-weight: 600; }
  /* Code blocks: colours from syntax.ts and a Copy button over the corner (it never changes the message's height). */
  .text :global(.codewrap) { position: relative; }
  /* Bottom corner: the top one is where the message toolbar appears. */
  .text :global(.copycode) { position: absolute; bottom: 6px; right: 6px; padding: 2px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--bg); color: var(--muted); font: 500 11px/1.4 var(--sans); opacity: 0; transition: opacity .12s; }
  .text :global(.codewrap:hover .copycode), .text :global(.codewrap:focus-within .copycode), .text :global(.copycode:focus-visible) { opacity: 1; } .text :global(.copycode:hover) { color: var(--text); border-color: var(--accent); }
  @media (hover: none) { .text :global(.copycode) { opacity: 1; } }
  .text :global(.tok-kw) { color: color-mix(in srgb, #a052d6 62%, var(--text)); } .text :global(.tok-str) { color: color-mix(in srgb, #2f9a4a 62%, var(--text)); } .text :global(.tok-com) { color: var(--muted); font-style: italic; } .text :global(.tok-num), .text :global(.tok-lit) { color: color-mix(in srgb, #d0741a 62%, var(--text)); }
  .text :global(.tablewrap:focus-visible), .text :global(pre:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px; }
  .text :global(blockquote) { margin: 2px 0; padding-left: 12px; border-left: 3px solid var(--line); color: var(--muted); } .text :global(a) { color: var(--accent-text, var(--accent)); text-underline-offset: 3px; }
  .quote b { flex: 0 1 auto; min-width: 0; max-width: 60%; overflow: hidden; text-overflow: ellipsis; }
  .quote { background: none; border-top: 0; border-right: 0; border-bottom: 0; font: inherit; font-size: 12px; text-align: left; cursor: pointer; width: 100%; display: flex; gap: 6px; align-items: center; color: var(--muted); font-size: 12px; margin: 2px 0 3px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; padding-left: 8px; border-left: 2px solid var(--accent); }
  .thread-link { display: inline-flex; align-items: center; gap: 6px; margin-top: 4px; padding: 2px 8px; border-radius: 6px; color: var(--accent-text, var(--accent)); font-size: 12px; font-weight: 600; } .thread-link:hover { background: var(--tile); }
  .pinbar { position: relative; display: flex; align-items: center; gap: 8px; padding: 6px 16px; border-bottom: 1px solid var(--line); background: var(--panel); font-size: 12px; }
  .pin-main { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; border: 0; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; } .pin-main span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .pin-count { border: 1px solid var(--line); border-radius: 999px; background: none; color: var(--muted); font: inherit; padding: 2px 10px; cursor: pointer; }
  .pinlist { position: absolute; z-index: 6; top: 100%; left: 12px; right: 12px; margin: 4px 0 0; padding: 4px; list-style: none; max-height: 260px; overflow-y: auto; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); } .pinlist li { display: flex; align-items: center; gap: 4px; } .pinlist li > button:first-child { flex: 1; min-width: 0; display: flex; gap: 8px; border: 0; background: none; color: var(--text); font: inherit; text-align: left; padding: 6px 8px; border-radius: 7px; cursor: pointer; } .pinlist li > button:first-child:hover { background: var(--tile); } .pinlist span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .pinned { display: inline-flex; align-items: center; gap: 3px; color: var(--muted); font-size: 11px; }
  /* A message that follows another from the same sender has no name line: its pinned and saved marks get a line of their own. */
  .marks { display: flex; gap: 8px; line-height: 16px; }
  .seen-room { height: 20px; margin-top: 3px; } /* the room .seen takes, kept free (not .seen itself: it is what finds the readers' line) */
  .seen { position: relative; display: flex; justify-content: flex-end; margin-top: 3px; padding-right: 4px; font-size: 11px; color: var(--muted); }
  .seen-btn { display: inline-flex; align-items: center; gap: 6px; padding: 2px 4px; border-radius: 999px; color: inherit; } .seen-btn:hover { background: var(--tile); }
  .stack { display: inline-flex; } .stack .sa { display: inline-flex; margin-left: -5px; } .stack .sa:first-child { margin-left: 0; }
  /* My own read position: set a little apart and dimmed, so it is not read as someone else. */
  .stack .sa.me.priv { opacity: .6; } .stack .sa.me.priv :global(.wrap) { box-shadow: 0 0 0 1.5px var(--bg), 0 0 0 2.5px var(--muted); outline: 1px dashed var(--muted); outline-offset: 2px; } .stack .sa.me { margin-left: 4px; } .stack .sa.me:first-child { margin-left: 0; } .stack .sa.me :global(.wrap) { box-shadow: 0 0 0 1.5px var(--bg), 0 0 0 2.5px var(--muted); } .stack :global(.wrap) { box-shadow: 0 0 0 2px var(--bg); border-radius: 50%; }
  .seen-list { position: absolute; z-index: 9; right: 0; top: calc(100% + 4px); min-width: 200px; max-height: 240px; overflow-y: auto; margin: 0; padding: 6px; list-style: none; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); font-size: 13px; color: var(--text); }
  .seen-list.up { top: auto; bottom: calc(100% + 4px); } .seen-list.start { right: auto; left: 0; }
  .seen-list { max-width: min(320px, calc(100vw - 24px)); box-sizing: border-box; }
  .seen-list li { display: flex; align-items: center; gap: 8px; padding: 4px 6px; } .seen-list .who { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .seen-list time { color: var(--muted); font-size: 11px; }
  .reacts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 5px; } .reacts > button { display: inline-flex; flex: none; gap: 5px; align-items: center; white-space: nowrap; line-height: 20px; min-height: 24px; padding: 1px 9px; font-variant-numeric: tabular-nums; border-radius: 999px; background: var(--tile); border: 1px solid var(--line); font-size: 12px; font-weight: 600; } .reacts > button span { font-size: 14px; line-height: 20px; } .reacts > button:hover { border-color: var(--accent); } .reacts > button { position: relative; } .reacts > button.mine { background: color-mix(in srgb, var(--accent) 18%, var(--tile)); border-color: var(--accent); }
  .muted.favmark { color: var(--fav, #e8a317); } .favmark :global(svg) { fill: currentColor; }
  .reacts > button::after { content: attr(data-who); position: absolute; left: 0; bottom: calc(100% + 6px); max-width: min(240px, 72vw); width: max-content; padding: 5px 9px; border-radius: 7px; background: var(--text); color: var(--bg); font-size: 12px; font-weight: 500; white-space: normal; line-height: 1.35; display: none; pointer-events: none; z-index: 7; } .reacts > button:hover::after, .reacts > button:focus-visible::after { display: block; } @media (prefers-reduced-motion: reduce) { .reacts > button::after { transition: none; } }
  .tools { display: none; position: absolute; top: 2px; right: 20px; z-index: 2; gap: 0; padding: 2px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); }
  /* content-visibility clips overflow; the toolbar and emoji picker hang outside the row, so lift it while the row is in use. */
  /* Hybrid: on a message that already has reactions, the add-reaction smiley sits at the end of the chips, next to the text. It is only faded out (never removed) so the row does not change height. */
  .reacts .addr { display: inline-flex; align-items: center; } .reacts .addr :global(.picker) { right: auto; left: 0; } .reacts .addreact { width: 32px; height: 24px; border: 1px solid var(--line); border-radius: 999px; background: var(--tile); color: var(--muted); opacity: 0; transition: opacity .12s; }
  article:hover .addreact, article:focus-within .addreact, article.active .addreact, .addreact:focus-visible { opacity: 1; } .reacts .addreact:hover, .reacts .addreact:focus-visible { border-color: var(--accent); color: var(--text); } .reacts .addreact::after { display: none; }
  @media (hover: none) { .reacts .addreact { opacity: 1; } }
  article:hover, article:focus-within, article.active { content-visibility: visible; } article.active { z-index: 5; }
  article:hover .tools, article:focus-within .tools, article.active .tools { display: flex; }
  /* Room under the newest message for its toolbar: on a one-line message the toolbar hangs a little below it, and reaching
     past the end of the list made the list taller, so the browser scrolled to follow and the chat jumped on hover. A
     constant space here holds it instead, and the toolbar stays at the top of the row, clear of the seen line. */
  .rows::after { content: ''; display: block; flex: none; height: 14px; }
  /* Each action shows its name under the toolbar on hover or keyboard focus. The text is the button's own accessible name. */
  .tools .icon-btn { position: relative; }
  /* On a phone the toolbar must fit the screen: keep the two commonest quick reactions, the rest is behind the smiley. */
  @media (max-width: 720px) { .tools { right: 8px; max-width: calc(100vw - 16px); } .tools .quick:nth-of-type(n+3) { display: none; } }
  /* A button's label exists only while it shows (merely hidden, it still made the list taller), below the toolbar, and
     above it on the newest message, where below would reach past the end of the list and make the chat jump. */
  .rows > article:last-of-type .tools .icon-btn::after { top: auto; bottom: calc(100% + 8px); }
  .tools .icon-btn::after { content: attr(aria-label); position: absolute; top: calc(100% + 8px); right: 0; width: max-content; max-width: 220px; padding: 4px 9px; border-radius: 7px; background: var(--text); color: var(--bg); font: 500 12px/1.3 var(--sans); white-space: nowrap; pointer-events: none; z-index: 8; display: none; }
  .tools .icon-btn:hover::after, .tools .icon-btn:focus-visible::after { display: block; animation: tip .12s .35s both; }
  @keyframes tip { from { opacity: 0; } to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .tools .icon-btn:hover::after, .tools .icon-btn:focus-visible::after { animation: none; } } .tools .icon-btn { width: 30px; height: 28px; font-size: 15px; } .pw { position: relative; }
  .line { display: flex; align-items: flex-end; gap: 8px; } .line .text { flex: 1; min-width: 0; }
  .muted { display: inline-flex; margin-left: 8px; color: var(--muted); vertical-align: -1px; }
  .tick { display: inline-flex; align-items: center; gap: 6px; flex: none; margin-bottom: 3px; color: var(--muted); }
  .tick.st-seen { color: var(--accent-text, var(--accent)); }
  .spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid currentColor; border-top-color: transparent; animation: spin .8s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; border-top-color: currentColor; opacity: .6; } }
  .tick.st-failed { color: var(--danger); font-size: 12px; } .tick.st-failed .note { font-weight: 600; } .tick.st-failed button { padding: 1px 6px; border-radius: 6px; color: inherit; text-decoration: underline; font-size: 12px; } .tick.st-failed button:hover { background: color-mix(in srgb, var(--danger) 14%, transparent); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .dots { display: inline-flex; gap: 3px; margin-right: 6px; vertical-align: 1px; } .dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); animation: blip 1.2s infinite; } .dots i:nth-child(2) { animation-delay: .2s; } .dots i:nth-child(3) { animation-delay: .4s; } @keyframes blip { 0%, 60%, 100% { opacity: .25; } 30% { opacity: 1; } } @media (prefers-reduced-motion: reduce) { .dots i { animation: none; } }
  .toast { position: absolute; left: 50%; bottom: 96px; transform: translateX(-50%); padding: 8px 14px; border-radius: 8px; background: var(--text); color: var(--bg); font-size: 13px; z-index: 6; box-shadow: var(--shadow); }
  .status { display: inline-flex; align-items: center; gap: 5px; } .status.st-seen { color: var(--accent-text, var(--accent)); } .status.st-failed { color: var(--danger); }
  .typing { height: 22px; padding: 0 20px; font-size: 12px; color: var(--muted); flex: none; }
  footer { padding: 0 16px 10px; flex: none; }
  .composer { background: var(--tile); border: 1px solid var(--line); border-radius: 12px; transition: border-color .15s, box-shadow .15s, background-color .15s; } .composer:focus-within { border-color: var(--accent); background: var(--bg); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent); } @media (prefers-reduced-motion: reduce) { .composer { transition: none; } }
  .ideas { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px; border-bottom: 1px solid var(--line); }
  .idea { display: inline-flex; align-items: stretch; max-width: 100%; border: 1px solid var(--line); border-radius: 999px; background: var(--tile); overflow: hidden; } .idea:hover, .idea:focus-within { border-color: var(--accent); }
  .idea .say { font: inherit; font-size: 13px; padding: 5px 6px 5px 12px; border: 0; background: none; color: var(--text); cursor: pointer; text-align: left; overflow-wrap: anywhere; } .idea .say:hover { color: var(--accent); }
  .idea .pen { width: 28px; height: auto; border-radius: 0; border-left: 1px solid var(--line); color: var(--muted); } .idea .pen:hover { color: var(--accent); }
  .ctx.ai { color: var(--accent); } .ctx { display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 12px; font-size: 12px; color: var(--muted); border-bottom: 1px solid var(--line); } .ctx .clip { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .ctx button { margin-left: auto; } .err { color: var(--danger); border: 0; }
  .input { display: flex; align-items: flex-end; gap: 2px; padding: 6px; }
  .tray { list-style: none; margin: 0; padding: 8px 8px 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .tray li { position: relative; display: flex; align-items: center; gap: 8px; max-width: 240px; padding: 5px 6px 5px 5px; border-radius: 10px; background: var(--tile); border: 1px solid var(--line); overflow: hidden; } .tray li.bad { border-color: var(--danger); }
  .tray img { width: 38px; height: 38px; border-radius: 7px; object-fit: cover; flex: none; } .tray .ico { width: 38px; height: 38px; border-radius: 7px; display: grid; place-items: center; background: var(--line); color: var(--muted); flex: none; }
  .tray .meta { display: grid; min-width: 0; font-size: 12px; } .tray .meta b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; } .tray .meta small { color: var(--muted); } .tray li.bad small { color: var(--danger); }
  .tray .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: var(--line); } .tray .bar i { display: block; height: 100%; background: var(--accent); transition: width .15s; }
  /* The formatting bar is always laid out, dimmed while the box is not in use: taking it out of the layout on blur shrank
     the box, so pressing anything in the chat (a message's toolbar, a picture) slid every message down under the pointer
     and the click landed on something else. Its buttons work either way (they put the focus back in the box). */
  .fmt { display: flex; opacity: .5; transition: opacity .15s; gap: 2px; padding: 4px 8px 0; } .composer:focus-within .fmt, .fmt.keep, .fmt:hover { opacity: 1; } .fmt .expand { margin-left: auto; } .fmt .icon-btn { width: 28px; height: 26px; font-size: 13px; color: var(--muted); border-radius: 6px; } .fmt .icon-btn:hover { background: var(--tile); color: var(--text); }
  .dropzone { position: absolute; inset: 0; z-index: 20; display: grid; place-items: center; background: color-mix(in srgb, var(--bg) 82%, transparent); border: 2px dashed var(--accent); border-radius: 12px; margin: 8px; pointer-events: none; } .dropzone span { display: inline-flex; gap: 10px; align-items: center; font-weight: 650; font-size: 16px; }
  .emo { font-size: 20px; width: 22px; text-align: center; }
  .later { color: var(--muted); } .later:disabled { opacity: .4; }
  .waiting { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; color: var(--accent); } .waiting:hover { text-decoration: underline; }
  .send.mic { background: var(--tile); color: var(--text); } .send.mic:hover { background: var(--accent); color: var(--accent-ink); }
  .sendingvoice { flex: 1; display: flex; align-items: center; gap: 10px; padding: 8px; color: var(--muted); font-size: 13px; }
  .spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-top-color: transparent; animation: spin .8s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } .tray .bar i { transition: none; } }
.mentions { list-style: none; margin: 0 0 6px; padding: 4px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); box-shadow: 0 8px 24px rgb(0 0 0 / .25); } .mentions li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 7px; color: var(--text); cursor: pointer; } .mentions li.on { background: var(--tile); } .mentions small { margin-left: auto; color: var(--muted); font-size: 11px; }
  /* The mirror sits behind the text box with the same text and metrics; only its backgrounds (the pills) show. */
  .field { position: relative; flex: 1; min-width: 0; display: flex; }
  .mirror, textarea { font: inherit; line-height: inherit; letter-spacing: inherit; padding: 7px 6px; white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; box-sizing: border-box; border: 0; }
  .mirror { position: absolute; inset: 0; color: transparent; pointer-events: none; overflow: hidden; }
  .pill { background: color-mix(in srgb, var(--accent) 24%, transparent); border-radius: 5px; box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--accent) 24%, transparent); }
  textarea.big { min-height: clamp(120px, 35dvh, 320px); max-height: 55dvh; }
  textarea { position: relative; flex: 1; min-width: 0; resize: none; max-height: 180px; background: none; field-sizing: content; } textarea:focus { border: 0; } /* The composer around it draws the focus ring; a second one inside (shown on touch screens) only doubles it. */ textarea:focus-visible { outline: none; }
  .send { width: 34px; height: 34px; border-radius: 8px; display: grid; place-items: center; background: var(--accent); color: var(--accent-ink); } .send:disabled { background: transparent; color: var(--muted); opacity: .6; }
  .hint { margin-top: 6px; font-size: 11px; color: var(--muted); text-align: center; } @media (max-width: 720px) { .hint { display: none; } }

  /* ---- Room layouts (data-layout on .scroll). Classic is the base style above. ---- */
  /* Aligned: your messages on the right in a tinted bubble, others on the left */
  /* Small phones: the header keeps room for the name by tightening itself and dropping the room picture. */
  @media (max-width: 420px) { main > header { gap: 4px; padding: 0 8px; } main > header .icon-btn { width: 34px; height: 34px; } }
  @media (max-width: 360px) { .hdav { display: none; } }
  [data-layout='aligned'] article { padding: 2px 16px; }
  [data-layout='aligned'] article.mine { flex-direction: row-reverse; }
  [data-layout='aligned'] article.mine .gutter { display: none; }
  /* My messages sit on the right: their toolbar goes on the empty left side instead of over the bubble, and its labels
     open rightward so they stay on screen. */
  [data-layout='aligned'] article.mine .tools { right: auto; left: 16px; } [data-layout='aligned'] article.mine .tools .icon-btn::after { right: auto; left: 0; }
  /* A narrow window has no room beside the bubble for the whole toolbar: it rises above the message instead. */
  @media (max-width: 720px) { [data-layout='aligned'] article.mine .tools { left: auto; right: 8px; top: auto; bottom: 100%; } [data-layout='aligned'] article.mine .tools .icon-btn::after { left: auto; right: 0; } }
  [data-layout='aligned'] .body { flex: 0 1 auto; max-width: min(82%, 640px); }
  /* Touch screens have no hover, so the toolbar of the tapped message must not float over its neighbours (it hid the line
     above and the message's own text). It takes its own row under the message instead: in the flow, wrapping onto a second line when the
     screen is narrower than the buttons (never scrolling: that would clip the menus that open from it), with finger-sized
     targets and no hover labels. */
  /* Same in a narrow window with a mouse (drawer mode): there the bar opens on click, not on hover, because a row that
     appears under the pointer moves the messages below it. */
  @media (hover: none), (max-width: 720px) {
    article:hover:not(.active):not(:focus-within) .tools { display: none; }
    article { flex-wrap: wrap; }
    article .tools, [data-layout='aligned'] article.mine .tools { position: relative; flex: 0 0 calc(100% - 48px); max-width: none; margin: 4px 0 2px 48px; padding: 0; background: transparent; border: 0; box-shadow: none; border-radius: 0; flex-wrap: wrap; row-gap: 2px; }
    article .tools .quick:nth-of-type(n+3) { display: inline-flex; }
    article .tools .icon-btn { width: 38px; height: 36px; flex: none; font-size: 17px; }
    article .tools .icon-btn::after { display: none !important; }
    /* The "more" menu opens under the whole row, from its left edge: anchored to the button it would run off the screen. */
    article .tools :global(.mw) { position: static; }
    article .tools :global(.menu) { right: auto; left: 0; max-width: calc(100% - 8px); }
    [data-layout='aligned'] article.mine .tools { flex-basis: 100%; margin-left: 0; justify-content: flex-end; }
  }
  [data-layout='aligned'] article.mine .body { margin-left: auto; }
  [data-layout='aligned'] article.mine .head, [data-layout='aligned'] article.mine .reacts, [data-layout='aligned'] article.mine .seen { justify-content: flex-end; }
  [data-layout='aligned'] .text:not(.caption):not(.utd) { display: inline-block; padding: 7px 12px; border-radius: 16px 16px 16px 5px; background: var(--tile); }
  [data-layout='aligned'] article.mine .text:not(.caption):not(.utd) { border-radius: 16px 16px 5px 16px; background: color-mix(in srgb, var(--accent) 20%, var(--bg)); }
  [data-layout='aligned'] article.cont .text:not(.caption):not(.utd) { border-radius: 16px; }
  [data-layout='aligned'] .line { align-items: flex-end; }
  [data-layout='aligned'] article.mine .line { flex-direction: row-reverse; }
  /* Cards: each message in its own card */
  [data-layout='cards'] .rows { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 8px 12px; }
  [data-layout='cards'] article { margin-top: 0; padding: 10px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); }
  [data-layout='cards'] article.mine { border-color: color-mix(in srgb, var(--accent) 40%, var(--line)); background: color-mix(in srgb, var(--accent) 6%, var(--panel)); }
  [data-layout='cards'] article.cont .gutter { visibility: hidden; }
  [data-layout='cards'] .day { margin: 6px 0; }
  /* Lines: one tight line per message, like IRC */
  [data-layout='lines'] article { padding: 0 16px; margin-top: 0; gap: 8px; }
  [data-layout='lines'] .gutter { display: none; }
  [data-layout='lines'] .body { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; }
  [data-layout='lines'] .head { flex: 0 1 auto; min-width: 0; max-width: 100%; flex-direction: row-reverse; gap: 8px; }
  [data-layout='lines'] .head time { font-family: var(--mono); font-size: 11px; }
  [data-layout='lines'] .line { flex: 1 1 18ch; min-width: 0; }
  [data-layout='lines'] .text { max-width: none; }
  [data-layout='lines'] .quote, [data-layout='lines'] .reacts, [data-layout='lines'] .seen, [data-layout='lines'] .thread-link { flex-basis: 100%; }
  [data-layout='lines'] :global(.poll), [data-layout='lines'] :global(.filecard) { flex-basis: 100%; }
.retry { color: var(--accent-text, var(--accent)); text-decoration: underline; font-size: inherit; }
</style>
