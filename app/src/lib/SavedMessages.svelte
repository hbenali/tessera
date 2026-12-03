<script lang="ts">
  import { chat } from './matrix.svelte'
  import { ui } from './ui.svelte'
  import { t } from './i18n.svelte'
  import { format } from './route'
  import Modal from './Modal.svelte'
  import Icon from './Icon.svelte'

  // Saved messages from every room, newest saved first. The list holds ids only; what each message says is read on this
  // device when the list opens.
  type Row = Awaited<ReturnType<typeof chat.savedDetails>>[number]
  let rows = $state<Row[] | null>(null)
  let failed = $state(false)
  let term = $state('')
  $effect(() => {
    // Read again once the rooms are known (just after signing in, the list can open before the first sync is done).
    void chat.ready
    void chat.rooms.length
    const items = $state.snapshot(chat.saved)
    let live = true
    chat.savedDetails(items).then((r) => { if (live) { rows = r; failed = false } }, () => { if (live) failed = true })
    return () => { live = false }
  })
  const shown = $derived.by(() => {
    const q = term.trim().toLowerCase()
    const all = (rows ?? []).filter((r) => chat.saved.some((s) => s.event === r.event))
    return q ? all.filter((r) => `${r.text} ${r.sender} ${r.roomName}`.toLowerCase().includes(q)) : all
  })
  // Reminders waiting to fire, soonest first, read the same way.
  let due = $state<Row[] | null>(null)
  $effect(() => {
    void chat.ready
    void chat.rooms.length
    const items = $state.snapshot(chat.reminders).map((r) => ({ room: r.room, event: r.event, at: r.due }))
    let live = true
    chat.savedDetails(items).then((r) => { if (live) due = r }, () => { if (live) due = [] })
    return () => { live = false }
  })
  const upcoming = $derived((due ?? []).filter((r) => chat.reminders.some((x) => x.event === r.event)))
  async function cancel(r: Row) {
    try { await chat.cancelReminder(r.event); ui.say(t('Reminder cancelled')) } catch { ui.say(t('That did not work')) }
  }
  const KIND: Record<string, string> = { image: 'Photo', video: 'Video', file: 'File', audio: 'Audio', other: 'Message', missing: 'This message is no longer available', locked: 'Encrypted message this device cannot read' }
  const when = (ts: number) => (ts ? new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')
  const close = () => (ui.modal = null)
  function open(r: Row) {
    close()
    location.hash = format({ room: r.room, event: r.event })
  }
  async function remove(r: Row) {
    try { await chat.unsave(r.event); ui.say(t('Removed from saved messages')) } catch { ui.say(t('That did not work')) }
  }
</script>

<Modal title={t('Saved messages')} onclose={close}>
  {#if upcoming.length}
    <h3>{t('Reminders')}</h3>
    <ul class="list" aria-label={t('Reminders')}>
      {#each upcoming as r (r.event)}
        <li>
          <button class="open" onclick={() => open(r)} aria-label={t('Go to the message from {name} in {room}', { name: r.sender || t('someone'), room: r.roomName })}>
            <span class="top"><b>{r.sender || '…'}</b><span class="where">{r.roomName}</span></span>
            <span class="text" class:muted={r.kind !== 'text'}>{r.kind === 'text' ? r.text : t(KIND[r.kind])}</span>
            <small class="due"><Icon name="clock" size={11} /> {when(r.at)}</small>
          </button>
          <button class="icon-btn rm" onclick={() => cancel(r)} aria-label={t('Cancel reminder')} title={t('Cancel reminder')}><Icon name="x" size={14} /></button>
        </li>
      {/each}
    </ul>
    {#if chat.saved.length}<h3>{t('Saved')}</h3>{/if}
  {/if}
  {#if chat.saved.length > 5}<input class="field" type="search" placeholder={t('Search saved messages')} aria-label={t('Search saved messages')} bind:value={term} />{/if}
  {#if !chat.saved.length && upcoming.length}
    <!-- only reminders -->
  {:else if !chat.saved.length}
    <p class="empty"><Icon name="bookmark" size={22} /><span>{t('Nothing saved yet. Save a message from its ⋯ menu to find it here, on all your devices.')}</span></p>
  {:else if failed}
    <p class="empty" role="alert">{t('The saved messages could not be loaded.')}</p>
  {:else if !rows}
    <p class="empty" role="status">{t('Loading…')}</p>
  {:else}
    <ul class="list" aria-label={t('Saved messages')}>
      {#each shown as r (r.event)}
        <li>
          <button class="open" onclick={() => open(r)} aria-label={t('Go to the message from {name} in {room}', { name: r.sender || t('someone'), room: r.roomName })}>
            <span class="top"><b>{r.sender || '…'}</b><span class="where">{r.roomName}</span></span>
            <span class="text" class:muted={r.kind !== 'text'}>{r.kind === 'text' ? r.text : t(KIND[r.kind])}</span>
            <small>{when(r.ts)}</small>
          </button>
          <button class="icon-btn rm" onclick={() => remove(r)} aria-label={t('Remove from saved messages')} title={t('Remove from saved messages')}><Icon name="x" size={14} /></button>
        </li>
      {:else}<li class="empty">{t('No saved message matches')}</li>{/each}
    </ul>
  {/if}
</Modal>

<style>
  .field { width: 100%; box-sizing: border-box; margin-bottom: 10px; font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
  .empty { display: flex; gap: 10px; align-items: center; color: var(--muted); margin: 6px 0; }
  .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .list li { display: flex; align-items: flex-start; gap: 4px; }
  .open { flex: 1; min-width: 0; display: grid; gap: 2px; text-align: left; padding: 8px 10px; border-radius: 10px; background: var(--tile); border: 1px solid transparent; } .open:hover, .open:focus-visible { border-color: var(--accent); }
  .top { display: flex; gap: 8px; align-items: baseline; min-width: 0; } .top b { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .where { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .text { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow-wrap: anywhere; } .text.muted { color: var(--muted); font-style: italic; }
  small { color: var(--muted); font-size: 11px; }
  .rm { flex: none; margin-top: 6px; }
  h3 { margin: 4px 0 8px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); } h3 + .list, .list + h3 { margin-top: 0; } .list + h3 { margin-top: 14px; }
  .due { display: inline-flex; gap: 4px; align-items: center; color: var(--accent); }
</style>
