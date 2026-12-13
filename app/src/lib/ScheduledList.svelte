<script lang="ts">
  import Modal from './Modal.svelte'
  import Icon from './Icon.svelte'
  import { t } from './i18n.svelte'
  import { plainMentions } from './mentions'
  import { chat } from './matrix.svelte'
  // The messages waiting to be sent in this room: send one now, or cancel it.
  let { room, onclose }: { room: string; onclose: () => void } = $props()
  const list = $derived(chat.scheduled.filter((s) => s.room === room))
  let err = $state('')
  const at = (ms: number) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  async function act(run: () => Promise<void>) {
    err = ''
    try { await run() } catch (e) { err = e instanceof Error ? e.message : t('That did not work') }
  }
</script>

<Modal title={t('Scheduled messages')} {onclose}>
  {#if list.length}
    <ul>
      {#each list as s (s.id)}
        <li>
          <div class="what"><b>{at(s.at)}</b><span>{s.preview ? plainMentions(s.preview, chat.nameOf).slice(0, 200) : t('A message you scheduled')}</span></div>
          <button class="btn ghost sm" onclick={() => act(() => chat.sendScheduledNow(s.id))}>{t('Send now')}</button>
          <button class="icon-btn" onclick={() => act(() => chat.cancelScheduled(s.id))} aria-label={t('Cancel scheduled message')} title={t('Cancel scheduled message')}><Icon name="x" size={15} /></button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="empty">{t('Nothing is scheduled in this room.')}</p>
  {/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</Modal>

<style>
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  li { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; background: var(--tile); }
  .what { flex: 1; min-width: 0; display: grid; gap: 2px; } .what span { color: var(--muted); font-size: 13px; overflow-wrap: anywhere; white-space: pre-wrap; max-height: 80px; overflow: hidden; }
  .sm { padding: 3px 10px; } .empty { color: var(--muted); } .err { color: var(--danger); font-size: 13px; }
</style>
