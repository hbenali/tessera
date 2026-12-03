<script lang="ts">
  import { chat } from './matrix.svelte'
  import { t } from './i18n.svelte'
  import { format } from './route'
  import Icon from './Icon.svelte'

  // Reminders that came due on this device: a card each until it is opened or dismissed (a notification alone is easy to
  // miss, and there is none without the permission).
  type Row = Awaited<ReturnType<typeof chat.savedDetails>>[number]
  let rows = $state<Row[]>([])
  $effect(() => {
    const items = $state.snapshot(chat.fired).map((r) => ({ room: r.room, event: r.event, at: r.due }))
    let live = true
    if (!items.length) { rows = []; return }
    chat.savedDetails(items).then((r) => { if (live) rows = r }, () => {})
    return () => { live = false }
  })
  const shown = $derived(rows.filter((r) => chat.fired.some((f) => f.event === r.event)))
  const KIND: Record<string, string> = { image: 'Photo', video: 'Video', file: 'File', audio: 'Audio', other: 'Message', missing: 'This message is no longer available', locked: 'Encrypted message this device cannot read' }
  function go(r: Row) {
    chat.dismissFired(r.event)
    location.hash = format({ room: r.room, event: r.event })
  }
</script>

{#if shown.length}
  <section class="due" aria-label={t('Reminders due')}>
    {#each shown.slice(0, 3) as r (r.event)}
      <div class="card" role="alert">
        <p class="h"><Icon name="clock" size={14} /> {t('Reminder')}<span class="where">{r.roomName}</span></p>
        <p class="text"><b>{r.sender}</b>{r.sender ? ': ' : ''}{r.kind === 'text' ? r.text : t(KIND[r.kind])}</p>
        <div class="row">
          <button class="btn" onclick={() => go(r)}>{t('Go to the message')}</button>
          <button class="btn ghost" onclick={() => chat.dismissFired(r.event)}>{t('Dismiss')}</button>
        </div>
      </div>
    {/each}
    {#if shown.length > 3}<p class="more">{t('{n} more', { n: shown.length - 3 })}</p>{/if}
  </section>
{/if}

<style>
  .due { position: fixed; z-index: 40; right: 16px; bottom: 16px; display: grid; gap: 8px; width: min(340px, calc(100vw - 32px)); }
  .card { padding: 12px 14px; background: var(--bg); border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 12px; box-shadow: var(--shadow); }
  .h { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; font-weight: 600; font-size: 13px; }
  .where { margin-left: auto; color: var(--muted); font-weight: 400; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 50%; }
  .text { margin: 0 0 10px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .row { display: flex; gap: 8px; }
  .more { margin: 0; text-align: right; color: var(--muted); font-size: 12px; }
</style>
