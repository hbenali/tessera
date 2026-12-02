<script lang="ts">
  import { t } from './i18n.svelte'
  import { chat } from './matrix.svelte'
  import { startOfDay } from './jump'
  import Icon from './Icon.svelte'
  let open = $state(false)
  let day = $state('')
  let msg = $state('')
  const today = new Date().toISOString().slice(0, 10)
  async function unread() {
    msg = ''
    try { if ((await chat.jumpToFirstUnread()) === 'none') msg = t('You have read everything here'); else open = false } catch (e) { msg = e instanceof Error ? e.message : t('Could not jump') }
  }
  async function date(e: Event) {
    e.preventDefault(); msg = ''
    const ts = startOfDay(day)
    if (ts === undefined) { msg = t('Choose a date'); return }
    try { await chat.jumpToDate(ts); open = false } catch (x) { msg = /M_NOT_FOUND|not found/i.test(String(x)) ? t('No messages on or after that date') : x instanceof Error ? x.message : t('Could not jump') }
  }
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === 'Escape') open = false }} />
<span class="jw">
  <button class="icon-btn" onclick={() => { open = !open; msg = '' }} aria-label={t('Jump to…')} aria-haspopup="dialog" aria-expanded={open} title={t('Jump to the first unread message or a date')}><Icon name="clock" /></button>
  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="away" onclick={() => (open = false)}></div>
    <div class="pop" role="dialog" aria-label={t('Jump to')}>
      <button class="btn ghost" onclick={unread}><Icon name="bell" size={14} /> {t('First unread message')}</button>
      <form onsubmit={date}>
        <label>{t('Jump to a date')}<input type="date" bind:value={day} max={today} /></label>
        <button class="btn" disabled={!day}>{t('Go')}</button>
      </form>
      {#if msg}<p role="status">{msg}</p>{/if}
    </div>
  {/if}
</span>

<style>
  .jw { position: relative; display: inline-flex; } .away { position: fixed; inset: 0; z-index: 14; }
  .pop { position: absolute; z-index: 15; right: 0; top: calc(100% + 6px); width: 260px; display: grid; gap: 10px; padding: 12px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); }
  .pop .btn { display: inline-flex; gap: 8px; align-items: center; justify-content: center; }
  form { display: grid; gap: 6px; } label { display: grid; gap: 4px; font-size: 12px; color: var(--muted); } input { font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; }
  p { margin: 0; font-size: 12px; color: var(--muted); }
  @media (max-width: 640px) { .pop { position: fixed; left: 12px; right: 12px; top: 64px; width: auto; } }
</style>
