<script lang="ts">
  import Modal from './Modal.svelte'
  import { t } from './i18n.svelte'
  import { plainMentions } from './mentions'
  import { chat } from './matrix.svelte'
  import { reminderChoices, type ChoiceKey } from './reminders'
  // Pick when the homeserver should send the message in the box. The server keeps it, so it goes out even if every Tessera is closed.
  let { text, submit, onclose }: { text: string; submit: (at: number) => Promise<void>; onclose: () => void } = $props()
  const CHOICE: Record<ChoiceKey, string> = { hour: 'In 1 hour', evening: 'This evening', tomorrow: 'Tomorrow morning', week: 'Next week' }
  const at = (ms: number) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  const choices = reminderChoices(new Date())
  let custom = $state(local(new Date(Date.now() + 2 * 3600_000)))
  let err = $state('')
  let busy = $state(false)
  async function go(when: number) {
    err = ''; busy = true
    try { await submit(when) } catch (e) { err = e instanceof Error ? e.message : t('That did not work'); busy = false }
  }
</script>

<Modal title={t('Send later')} {onclose}>
  <p class="quote">{plainMentions(text, chat.nameOf).slice(0, 200)}</p>
  <div class="when">
    {#each choices as c (c.key)}<button class="btn ghost" disabled={busy} onclick={() => go(c.due)}>{t(CHOICE[c.key])}<small>{at(c.due)}</small></button>{/each}
  </div>
  <form class="row" onsubmit={(e) => { e.preventDefault(); void go(new Date(custom).getTime()) }}>
    <label class="lbl grow">{t('At a time')}<input class="field" type="datetime-local" bind:value={custom} min={local(new Date())} required /></label>
    <button class="btn" type="submit" disabled={busy}>{t('Schedule')}</button>
  </form>
  <p class="hint">{t('Your homeserver keeps the message and sends it at that time, even if Tessera is closed. Files are not included. You can cancel it until then.')}</p>
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</Modal>

<style>
  .quote { margin: 0 0 10px; padding: 8px 10px; border-left: 3px solid var(--line); background: var(--tile); border-radius: 6px; color: var(--muted); overflow-wrap: anywhere; white-space: pre-wrap; max-height: 120px; overflow: auto; }
  .field { width: 100%; box-sizing: border-box; font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
  .lbl { display: grid; gap: 4px; font-size: 12px; color: var(--muted); } .hint { margin: 10px 0 0; font-size: 13px; color: var(--muted); }
  .row { display: flex; gap: 8px; margin-top: 12px; align-items: end; } .grow { flex: 1; }
  .when { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 6px; }
  .when .btn { display: grid; gap: 2px; justify-items: start; text-align: left; } .when small { color: var(--muted); font-size: 11px; font-weight: 400; }
  .err { color: var(--danger); font-size: 13px; margin: 8px 0 0; }
</style>
