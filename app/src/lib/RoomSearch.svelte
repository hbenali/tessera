<script lang="ts">
  import { t } from './i18n.svelte'
  import { chat, type MessageHit } from './matrix.svelte'
  import { highlight } from './highlight'
  import { plainMentions } from './mentions'
  import { ui } from './ui.svelte'
  import Avatar from './Avatar.svelte'
  import Icon from './Icon.svelte'

  const room = $derived(chat.active)
  let q = $state(ui.lastSearch.room === chat.activeRoom ? ui.lastSearch.term : '')
  let remote = $state<MessageHit[]>([])
  let next = $state<string | undefined>()
  let searching = $state(false)
  let more = $state(false)
  let failed = $state(false)
  // An encrypted room cannot be searched by the server, so its history is read here: page back, a little at a time,
  // while the term stays the same, and stop at the start of the room, after enough hits, or if the server refuses.
  let scanning = $state(false)
  let scanned = $state(0) // pages read for this term
  let scanToken = 0
  const PAGE_BUDGET = 8
  let token = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  // Simple by default: just the box. Advanced adds filters, and is remembered on this device.
  let adv = $state(read('tessera.searchAdvanced') === '1')
  let from = $state('') // a sender's Matrix id, or any
  let after = $state('') // YYYY-MM-DD
  let before = $state('')
  let has = $state<'any' | 'link' | 'image' | 'file'>('any')
  let mine = $state(false) // only messages that mention me
  function read(k: string) { try { return localStorage.getItem(k) } catch { return null } }
  function toggleAdv() {
    adv = !adv
    try { localStorage.setItem('tessera.searchAdvanced', adv ? '1' : '0') } catch { /* not remembered */ }
  }
  const active = $derived(adv && (!!from || !!after || !!before || has !== 'any' || mine))
  function reset() { from = after = before = ''; has = 'any'; mine = false }

  const term = $derived(q.trim())
  const day = 86_400_000
  const keep = (h: MessageHit) => {
    if (!adv) return true
    if (from && h.senderId !== from) return false
    if (after && h.ts < new Date(`${after}T00:00:00`).getTime()) return false
    if (before && h.ts >= new Date(`${before}T00:00:00`).getTime() + day) return false
    if (has === 'link' && !h.link) return false
    if ((has === 'image' || has === 'file') && h.kind !== has) return false
    if (mine && !h.mentionsMe) return false
    return true
  }
  // Messages already on this device (the only ones for an encrypted room), then older ones from the server.
  const hits = $derived.by(() => {
    if (!room || term.length < 2) return []
    const local = chat.searchMessages(term, 200, room.id)
    const seen = new Set(local.map((h) => h.eventId))
    return [...local, ...remote.filter((h) => !seen.has(h.eventId))].filter(keep).sort((a, b) => b.ts - a.ts)
  })
  // What the server can narrow itself: a sender, and media. The rest is filtered here.
  const serverOpts = $derived(adv ? { sender: from || undefined, media: has === 'image' || has === 'file' } : {})

  // A new term or room starts over; the server is asked a beat after typing stops.
  $effect(() => {
    const id = room?.id
    const q2 = term
    const opts = serverOpts
    clearTimeout(timer)
    remote = []
    next = undefined
    failed = false
    if (!id || q2.length < 2 || room?.encrypted) { searching = false; return }
    searching = true
    const ticket = ++token
    timer = setTimeout(async () => {
      try {
        const r = await chat.searchRoom(id, q2, undefined, opts)
        if (ticket === token) { remote = r.hits; next = r.next }
      } catch {
        if (ticket === token) failed = true
      } finally {
        if (ticket === token) searching = false
      }
    }, 300)
    return () => clearTimeout(timer)
  })
  async function scan(pages: number) {
    const id = room?.id
    if (!id || !room?.encrypted || scanning) return
    const ticket = ++scanToken
    scanning = true
    try {
      for (let i = 0; i < pages && ticket === scanToken && chat.activeRoom === id && chat.hasOlder() && !chat.olderError; i++) {
        if (hits.length >= 50) break
        if (!(await chat.loadOlder())) break
        scanned++
      }
    } finally {
      if (ticket === scanToken) scanning = false
    }
  }
  $effect(() => {
    const id = room?.id
    const q2 = term
    scanToken++ // a new term or room cancels the walk in progress
    scanned = 0
    scanning = false
    if (!id || q2.length < 2 || !room?.encrypted) return
    const w = setTimeout(() => scan(PAGE_BUDGET), 400)
    return () => clearTimeout(w)
  })
  // Another room starts with a clean box, but reopening this room's panel restores what was searched.
  let seenRoom: string | undefined
  let first = true
  $effect(() => {
    const id = room?.id
    if (first) { first = false; seenRoom = id; return } // the first run keeps what was restored
    if (id !== seenRoom) { seenRoom = id; q = ''; reset() }
  })
  $effect(() => { if (room) ui.lastSearch = { room: room.id, term: q } })

  async function loadMore() {
    if (!room || !next || more) return
    more = true
    const ticket = token
    try {
      const r = await chat.searchRoom(room.id, term, next, serverOpts)
      if (ticket === token) { remote = [...remote, ...r.hits]; next = r.next }
    } catch {
      failed = true
    } finally {
      more = false
    }
  }

  const when = (ts: number) => {
    const d = new Date(ts)
    return d.toDateString() === new Date().toDateString()
      ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
  }
  // On a phone the panel covers the room, so picking a result closes it to show the message; on a wide screen it stays
  // open beside the room so you can step through the results.
  function pick(h: MessageHit) {
    chat.openMessage(h)
    if (matchMedia('(max-width: 720px)').matches) ui.roomSearch = false
  }
  const focus = (n: HTMLElement) => n.focus()
</script>

{#if room}
  <aside aria-label={t('Search in {name}', { name: room.name })}>
    <header>
      <h2>{t('Search')}</h2>
      <button class="icon-btn" onclick={() => (ui.roomSearch = false)} aria-label={t('Close search')}><Icon name="x" /></button>
    </header>
    <div class="field">
      <Icon name="search" size={15} />
      <input use:focus bind:value={q} onkeydown={(e) => e.key === 'Escape' && (ui.roomSearch = false)} placeholder={t('Search in {name}', { name: room.name })} aria-label={t('Search messages in {name}', { name: room.name })} />
      {#if q}<button class="icon-btn" onclick={() => (q = '')} aria-label={t('Clear search')}><Icon name="x" size={14} /></button>{/if}
    </div>

    <button class="advtoggle" aria-expanded={adv} onclick={toggleAdv}>{adv ? t('Simple search') : t('Advanced')}{#if active} <span class="dot" title={t('Filters are on')}></span><span class="sr">{t('Filters are on')}</span>{/if}</button>
    {#if adv}
      <div class="filters">
        <label>{t('From')}
          <select bind:value={from}>
            <option value="">{t('Anyone')}</option>
            {#each chat.members as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
          </select>
        </label>
        <label>{t('Has')}
          <select bind:value={has}>
            <option value="any">{t('Anything')}</option>
            <option value="link">{t('A link')}</option>
            <option value="image">{t('An image')}</option>
            <option value="file">{t('A file')}</option>
          </select>
        </label>
        <label>{t('After')}<input type="date" bind:value={after} max={before || undefined} /></label>
        <label>{t('Before')}<input type="date" bind:value={before} min={after || undefined} /></label>
        <label class="chk"><input type="checkbox" bind:checked={mine} /> {t('Mentions me')}</label>
        {#if active}<button class="reset" onclick={reset}>{t('Clear filters')}</button>{/if}
      </div>
    {/if}

    <div class="results" role="list" aria-label={t('Results')}>
      {#each hits as h (h.eventId)}
        <div role="listitem">
          <button class="hit" onclick={() => pick(h)}>
            <Avatar name={h.sender} size={26} round />
            <span class="body">
              <span class="top"><b>{h.sender}</b><time>{when(h.ts)}</time></span>
              <span class="snip">{#each highlight(plainMentions(h.snippet, chat.nameOf), term) as p, i (i)}{#if p.hit}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}</span>
            </span>
          </button>
        </div>
      {/each}
      {#if next && hits.length}
        <button class="more" onclick={loadMore} disabled={more}>{more ? t('Loading…') : t('Load more')}</button>
      {/if}
    </div>

    <p class="status" role="status">
      {#if term.length < 2}{t('Type at least two letters.')}
      {:else if searching || scanning}{room.encrypted ? t('Searching earlier history…') : t('Searching…')}
      {:else if !hits.length}{active ? t('Nothing matches these filters.') : t('Nothing found in this room.')}
      {:else}{hits.length === 1 ? (next ? t('{n} message so far.', { n: 1 }) : t('{n} message.', { n: 1 })) : next ? t('{n} messages so far.', { n: hits.length }) : t('{n} messages.', { n: hits.length })}{/if}
      {#if failed} {t('The server search failed; showing what this device has.')}{/if}
    </p>
    {#if room.encrypted}
      <p class="fine">{chat.olderAvailable ? t('This room is encrypted, so the server cannot search it. Tessera reads its history on this device instead, going back a little at a time.') : t('This room is encrypted, so the server cannot search it. Tessera reads its history on this device instead (the whole history is loaded).')}</p>
      {#if chat.olderError}<p class="fine" role="alert">{t('Earlier messages could not be loaded.')} <button class="more inline" onclick={() => scan(PAGE_BUDGET)}>{t('Try again')}</button></p>
      {:else if chat.olderAvailable && !scanning && term.length >= 2}<button class="more" onclick={() => scan(PAGE_BUDGET)}>{t('Search further back')}</button>{/if}
    {/if}
  </aside>
{/if}

<style>
  aside { height: 100%; display: flex; flex-direction: column; overflow: hidden; min-height: 0; background: var(--panel); border-left: 1px solid var(--line); padding: 0 12px 12px; }
  header { display: flex; justify-content: space-between; align-items: center; height: 56px; flex: none; } h2 { margin: 0; font-size: 15px; }
  .field { display: flex; align-items: center; gap: 8px; flex: none; padding: 0 10px; border-radius: 8px; background: var(--tile); color: var(--muted); }
  .field input { flex: 1; min-width: 0; border: 0; background: none; padding: 10px 0; color: var(--text); font-size: 14px; } .field input:focus { border: 0; }
  .results { flex: 1; min-height: 0; overflow-y: auto; margin-top: 8px; }
  .advtoggle { align-self: flex-start; margin: 8px 0 0; padding: 2px 4px; font-size: 12px; color: var(--accent); text-decoration: underline; display: inline-flex; align-items: center; gap: 6px; } .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .filters { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; margin: 8px 0 2px; padding: 10px; border-radius: 8px; background: var(--tile); flex: none; }
  .filters label { display: grid; gap: 3px; font-size: 11px; color: var(--muted); min-width: 0; } .filters .chk { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text); }
  .filters select, .filters input[type=date] { font: inherit; font-size: 13px; color: var(--text); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 5px 6px; min-width: 0; width: 100%; }
  .reset { grid-column: 1 / -1; justify-self: start; font-size: 12px; color: var(--accent); text-decoration: underline; }
  .hit { display: flex; gap: 10px; width: 100%; padding: 8px 6px; border-radius: 8px; text-align: left; align-items: flex-start; } .hit:hover, .hit:focus-visible { background: var(--tile); }
  .body { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .top { display: flex; gap: 8px; align-items: baseline; } .top b { font-weight: 650; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .top time { margin-left: auto; color: var(--muted); font-size: 11px; flex: none; }
  .snip { font-size: 13px; color: var(--text); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  mark { background: color-mix(in srgb, var(--accent) 35%, transparent); color: inherit; border-radius: 3px; padding: 0 1px; }
  .more.inline { display: inline; margin: 0 0 0 4px; padding: 2px 8px; }
  .more { display: block; margin: 8px auto; padding: 6px 14px; border-radius: 8px; background: var(--tile); font-size: 13px; }
  .status { flex: none; margin: 8px 2px 0; color: var(--muted); font-size: 12px; } .fine { flex: none; margin: 4px 2px 0; color: var(--muted); font-size: 12px; }
</style>
