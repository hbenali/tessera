<script lang="ts">
  import AiAssist from './AiAssist.svelte'
  import { aiPrefs } from './ai.svelte'
  import { chat } from './matrix.svelte'
  import type { Msg } from './matrix.svelte'
  import Icon from './Icon.svelte'
  import { ui } from './ui.svelte'
  import { t } from './i18n.svelte'
  import Modal from './Modal.svelte'
  import Avatar from './Avatar.svelte'
  import { sanitizeHtml } from './html'
  import { foreignHtml, render } from './markdown'
  import { plainMentions } from './mentions'
  import { reminderChoices, type ChoiceKey } from './reminders'

  let { m }: { m: Msg } = $props()
  let open = $state(false)
  let up = $state(false)
  let btn: HTMLButtonElement | undefined
  let dialog = $state<null | 'share' | 'source' | 'report' | 'remove' | 'remind' | 'translate'>(null)
  let term = $state('')
  let reason = $state('')
  let err = $state('')
  let done = $state('')
  let source = $state('')
  // Share: the 5 most recent conversations (rooms and people), or every one that matches the search.
  let chosen = $state('')
  let comment = $state('')
  const joined = $derived(chat.rooms.filter((r) => !r.isSpace && !r.invited).sort((a, b) => b.lastTs - a.lastTs))
  const targets = $derived(term.trim() ? joined.filter((r) => r.name.toLowerCase().includes(term.trim().toLowerCase())) : joined.slice(0, 5))
  const say = (s: string) => ui.say(s)
  async function share() {
    const to = joined.find((r) => r.id === chosen)
    if (!to) return
    err = ''
    try { await chat.shareMessage(m.id, to.id, comment); dialog = null; say(t('Message shared in {name}', { name: to.name })) } catch (e) { err = e instanceof Error ? e.message : t('That did not work') }
  }
  const others = $derived(!m.mine && chat.mayRemoveOthers())

  // Open upward when there is no room below (e.g. the latest message, next to the composer)
  function toggle() {
    if (!open && btn) {
      const r = btn.getBoundingClientRect()
      const floor = btn.closest('.scroll')?.getBoundingClientRect().bottom ?? innerHeight
      up = floor - r.bottom < 280 && r.top > 280
    }
    open = !open
  }
  function show(d: NonNullable<typeof dialog>) {
    open = false; err = ''; done = ''; reason = ''; term = ''; chosen = ''; comment = ''
    if (d === 'source') source = chat.sourceOf(m.id)
    dialog = d
  }
  async function run(f: () => Promise<unknown>, ok: string) {
    err = ''
    try { await f(); done = ok } catch (e) { err = e instanceof Error ? e.message : t('That did not work') }
  }
  let copied = $state(false)
  /** Copy with the formatting: a pasted chat message, post or note keeps its quotes, code, lists and tables; a plain field gets the text. */
  async function copyText() {
    const plain = plainMentions(m.body, chat.nameOf)
    const html = (m.html ? sanitizeHtml(m.html, false) : sanitizeHtml(render(plain), false)).replace(/\n/g, '<br>')
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write && /<(ul|ol|table|blockquote|pre|strong|em|del|code|a )/.test(html)) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([plain], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })])
      } else await navigator.clipboard.writeText(plain)
      copied = true
    } catch { return }
    say(t('Message copied'))
    setTimeout(() => { copied = false; open = false }, 800)
  }
  async function toggleSaved() {
    open = false
    const on = !chat.isSaved(m.id)
    try { await chat.setSaved(m.id, on); say(on ? t('Saved. Find it in Saved messages, on all your devices.') : t('Removed from saved messages')) } catch { say(t('That did not work')) }
  }
  // Reminders: the quick choices, or a time picked by hand (a local date and time, as the browser's picker gives it).
  let choices = $state<{ key: ChoiceKey; due: number }[]>([])
  let custom = $state('')
  const CHOICE: Record<ChoiceKey, string> = { hour: 'In 1 hour', evening: 'This evening', tomorrow: 'Tomorrow morning', week: 'Next week' }
  const at = (ms: number) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  function remindDialog() {
    choices = reminderChoices(new Date())
    custom = local(new Date(Date.now() + 2 * 3600_000))
    show('remind')
  }
  async function remind(due: number) {
    err = ''
    try { await chat.setReminder(m.id, due); dialog = null; say(t('I will remind you {when}, on whichever device is open', { when: at(due) })) } catch (e) { err = e instanceof Error ? e.message : t('That did not work') }
  }
  async function cancelRemind() {
    open = false
    try { await chat.setReminder(m.id, null); say(t('Reminder cancelled')) } catch { say(t('That did not work')) }
  }
  const copySource = () => navigator.clipboard.writeText(source).then(() => (done = t('Copied')), () => (err = t('Could not copy')))
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === 'Escape') { open = false; e.stopPropagation() } }} />

<span class="mw">
  <button class="icon-btn" bind:this={btn} onclick={toggle} aria-label={t('More actions')} aria-haspopup="menu" aria-expanded={open}><Icon name="more" size={16} /></button>
  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="away" onclick={() => (open = false)}></div>
    <div class="menu" class:up role="menu" aria-label={t('More actions for this message')}>
      {#if m.body && !m.imageMxc && !m.attachment && !m.audio}<button role="menuitem" onclick={copyText}><Icon name={copied ? 'checks' : 'copy'} size={14} />{copied ? t('Message copied') : t('Copy text')}</button>{/if}
      {#if m.id.startsWith('$')}<button role="menuitem" onclick={toggleSaved}><Icon name="bookmark" size={14} />{chat.isSaved(m.id) ? t('Remove from saved messages') : t('Save message')}</button>
        {#if chat.reminderFor(m.id)}<button role="menuitem" onclick={cancelRemind}><Icon name="bellOff" size={14} />{t('Cancel reminder')}</button>{:else}<button role="menuitem" onclick={remindDialog}><Icon name="clock" size={14} />{t('Remind me…')}</button>{/if}{/if}
      {#if aiPrefs.ready && m.body && !m.imageMxc && !m.attachment && !m.audio}<button role="menuitem" onclick={() => show('translate')}><Icon name="star" size={14} />{t('Translate')}</button>{/if}
      <button role="menuitem" onclick={() => show('share')}><Icon name="send" size={14} />{t('Share')}</button>
      <button role="menuitem" onclick={() => { open = false; ui.exportImage = { from: m.id, to: ui.exportImage?.to ?? null }; ui.exportDialog = false }}><Icon name="download" size={14} />{t('Export from here')}</button>
      <button role="menuitem" onclick={() => { open = false; ui.exportImage = { from: ui.exportImage?.from ?? null, to: m.id }; ui.exportDialog = false }}><Icon name="download" size={14} />{t('Export up to here')}</button>
      <button role="menuitem" onclick={() => show('source')}><Icon name="info" size={14} />{t('View source')}</button>
      {#if !m.mine}<button role="menuitem" onclick={() => show('report')}><Icon name="alert" size={14} />{t('Report')}</button>{/if}
      {#if others}<button role="menuitem" onclick={() => show('remove')}><Icon name="trash" size={14} />{t('Remove for everyone')}</button>{/if}
    </div>
  {/if}
</span>

{#if dialog === 'translate'}<AiAssist kind="translate" text={plainMentions(m.body, chat.nameOf)} onclose={() => (dialog = null)} />{/if}

{#if dialog === 'share'}
  <Modal title={t('Share to a conversation')} onclose={() => (dialog = null)}>
    <p class="quote"><b>{m.senderName}</b><br />{plainMentions(m.body, chat.nameOf).slice(0, 160) || t('Attachment')}</p>
    <input class="field" type="search" placeholder={t('Search conversations')} aria-label={t('Search conversations')} bind:value={term} />
    <div role="radiogroup" aria-label={t('Conversations')}><ul class="pick">
      {#each targets as r (r.id)}
        <li><label><Avatar name={r.name} size={26} round={r.isDM} src={r.avatar} /><span class="n">{r.name}<small>{r.isDM ? t('Private') : t('Group')}</small></span>
          <input type="radio" name="share-to" value={r.id} bind:group={chosen} /></label></li>
      {:else}<li class="empty">{t('No conversation matches')}</li>{/each}
    </ul></div>
    <label class="lbl">{t('Add a comment (optional)')}<textarea bind:value={comment} rows="3" maxlength="2000"></textarea></label>
    {#if err}<p class="err" role="alert">{err}</p>{/if}
    <div class="row"><button class="btn ghost" onclick={() => (dialog = null)}>{t('Cancel')}</button><button class="btn" disabled={!chosen} onclick={share}>{t('Share')}</button></div>
  </Modal>
{:else if dialog === 'remind'}
  <Modal title={t('Remind me about this message')} onclose={() => (dialog = null)}>
    <p class="quote"><b>{m.senderName}</b><br />{plainMentions(m.body, chat.nameOf).slice(0, 160) || t('Attachment')}</p>
    <div class="when">
      {#each choices as c (c.key)}<button class="btn ghost" onclick={() => remind(c.due)}>{t(CHOICE[c.key])}<small>{at(c.due)}</small></button>{/each}
    </div>
    <form class="row" onsubmit={(e) => { e.preventDefault(); remind(new Date(custom).getTime()) }}>
      <label class="lbl grow">{t('At a time')}<input class="field" type="datetime-local" bind:value={custom} min={local(new Date())} required /></label>
      <button class="btn" type="submit">{t('Set reminder')}</button>
    </form>
    <p class="hint">{t('It shows on whichever of your devices has Tessera open at that time, or when you next open it.')}</p>
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </Modal>
{:else if dialog === 'source'}
  <Modal title={t('Message source')} onclose={() => (dialog = null)}>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre class="src mono" tabindex="0" aria-label={t('Event JSON')}>{source}</pre>
    <div class="row"><button class="btn" onclick={copySource}>{t('Copy')}</button></div>
    {#if err}<p class="err" role="alert">{err}</p>{:else if done}<p class="ok" role="status">{done}</p>{/if}
  </Modal>
{:else if dialog === 'report' || dialog === 'remove'}
  <Modal title={dialog === 'report' ? t('Report message') : t('Remove message')} onclose={() => (dialog = null)}>
    <p class="quote">{m.senderName}: {m.body.slice(0, 160) || t('Attachment')}</p>
    <p class="hint">{dialog === 'report' ? t('This goes to your homeserver administrators, not to the room. They cannot read it if the room is encrypted unless you tell them why.') : t('It disappears for everyone in the room.')}</p>
    <label class="lbl">{dialog === 'report' ? t('What is wrong with it?') : t('Reason (optional)')}<textarea bind:value={reason} rows="3" maxlength="500"></textarea></label>
    {#if err}<p class="err" role="alert">{err}</p>{:else if done}<p class="ok" role="status">{done}</p>{/if}
    <div class="row">
      {#if dialog === 'report'}
        <button class="btn danger" disabled={!reason.trim() || !!done} onclick={() => run(() => chat.reportEvent(m.id, reason), t('Reported'))}>{t('Send report')}</button>
      {:else}
        <button class="btn danger" disabled={!!done} onclick={() => run(() => chat.removeMessage(m.id, reason), t('Removed'))}>{t('Remove')}</button>
      {/if}
      <button class="btn ghost" onclick={() => (dialog = null)}>{done ? t('Close') : t('Cancel')}</button>
    </div>
  </Modal>
{/if}

<style>
  .mw { position: relative; display: inline-flex; }
  .away { position: fixed; inset: 0; z-index: 14; }
  .menu { position: absolute; z-index: 15; right: 0; top: calc(100% + 4px); min-width: 190px; padding: 6px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); }
  .menu.up { top: auto; bottom: calc(100% + 4px); }
  .menu button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 8px; border-radius: 6px; text-align: left; white-space: nowrap; } .menu button:hover { background: var(--tile); }
  @media (pointer: coarse) { .menu button { min-height: 44px; font-size: 15px; } .menu { max-width: calc(100vw - 24px); } }
  .pick label { display: flex; align-items: center; gap: 10px; width: 100%; cursor: pointer; } .pick small { display: block; color: var(--muted); font-size: 11px; }
  .quote { margin: 0 0 10px; padding: 8px 10px; border-left: 3px solid var(--line); background: var(--tile); border-radius: 6px; color: var(--muted); overflow-wrap: anywhere; }
  .field, .lbl textarea { width: 100%; box-sizing: border-box; font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
  .pick { list-style: none; margin: 8px 0 0; padding: 0; max-height: 280px; overflow: auto; } .pick li { display: flex; align-items: center; gap: 10px; padding: 5px 0; } .n { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .empty { color: var(--muted); }
  .src { max-height: 50vh; overflow: auto; margin: 0 0 12px; padding: 10px; background: var(--tile); border-radius: 8px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .lbl { display: grid; gap: 4px; font-size: 12px; color: var(--muted); } .hint { margin: 0 0 8px; font-size: 13px; color: var(--muted); }
  .row { display: flex; gap: 8px; margin-top: 12px; }
  .when { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 6px; }
  .when .btn { display: grid; gap: 2px; justify-items: start; text-align: left; } .when small { color: var(--muted); font-size: 11px; font-weight: 400; }
  form.row { align-items: end; } .grow { flex: 1; }
  .ok { color: var(--ok); font-size: 13px; margin: 8px 0 0; } .err { color: var(--danger); font-size: 13px; margin: 8px 0 0; } .btn.danger { background: var(--danger); color: var(--bg); }
</style>
