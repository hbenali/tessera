<script lang="ts">
  import { t } from './i18n.svelte'
  import { chat } from './matrix.svelte'
  import { ui } from './ui.svelte'
  import Avatar from './Avatar.svelte'
  import Icon from './Icon.svelte'
  import type { Bridge } from './bridge'
  import LayoutPicker from './LayoutPicker.svelte'
  import { ACCENTS } from './layout'
  import { HISTORY, JOIN_RULES, roleLabel } from './moderation'
  const r = $derived(chat.active)
  let confirm = $state(false)
  let editing = $state(false)
  let name = $state('')
  let topic = $state('')
  let err = $state('')
  const canEdit = $derived(r ? chat.canEditRoom(r.id) : false)
  function startEdit() { if (!r) return; name = r.name; topic = r.topic ?? ''; err = ''; editing = true }
  let photo: HTMLInputElement | undefined = $state()
  async function pickPhoto() {
    const f = photo?.files?.[0]
    if (!f || !r) return
    if (!f.type.startsWith('image/')) { err = t('Choose an image file'); return }
    try { await chat.setRoomAvatar(r.id, f) } catch (x) { err = x instanceof Error ? x.message : t('Could not upload') }
  }
  async function save(e: Event) {
    e.preventDefault()
    if (!r) return
    try {
      if (name.trim() && name.trim() !== r.name) await chat.setRoomName(r.id, name)
      if (topic.trim() !== (r.topic ?? '')) await chat.setRoomTopic(r.id, topic)
      editing = false
    } catch (x) { err = x instanceof Error ? x.message : t('Could not save') }
  }
  let encConfirm = $state(false)
  let reporting = $state(false)
  let reason = $state('')
  let note = $state('')
  const run = async (f: () => Promise<unknown>, ok = '') => { err = ''; note = ''; try { await f(); note = ok } catch (x) { err = x instanceof Error ? x.message : t('That did not work') } }
  const roleText = (l: number) => { const s = roleLabel(l); return s.startsWith('Custom (') ? t('Custom ({n})', { n: l }) : t(s) }
  const bridgeText = (b: Bridge) => (b.channel ? t('Bridged to {network} · {channel}', { network: b.network, channel: b.channel }) : t('Bridged to {network}', { network: b.network }))
  let level = $state<'all' | 'mentions' | 'mute'>('all')
  $effect(() => { if (r) level = chat.roomNotifs(r.id) })
  async function pick(l: typeof level) { if (!r) return; level = l; await chat.setRoomNotifs(r.id, l) }
</script>

{#if r}
  <aside aria-label={t('Room details')}>
    <header><h2>{t('Details')}</h2><button class="icon-btn" onclick={() => (ui.details = false)} aria-label={t('Close details')}><Icon name="x" /></button></header>
    <div class="hero"><Avatar name={r.name} size={64} round={r.isDM} src={r.avatar} /><h3>{r.name}</h3>{#if r.topic}<p>{r.topic}</p>{/if}
      {#if canEdit && !r.isDM && !editing}<button class="btn ghost" onclick={startEdit}><Icon name="edit" size={14} /> {t('Edit room')}</button>{/if}
    </div>
    {#if editing}
      <form class="edit" onsubmit={save}>
        <input type="file" accept="image/*" hidden bind:this={photo} onchange={pickPhoto} />
        <button type="button" class="btn ghost" onclick={() => photo?.click()}>{t('Change photo')}</button>
        <label>{t('Name')}<input bind:value={name} maxlength="100" required /></label>
        <label>{t('Topic')}<textarea bind:value={topic} rows="3" maxlength="500"></textarea></label>
        {#if err}<p class="err" role="alert">{err}</p>{/if}
        <div class="row"><button class="btn" type="submit">{t('Save')}</button><button class="btn ghost" type="button" onclick={() => (editing = false)}>{t('Cancel')}</button></div>
      </form>
    {/if}
    {#if r.bridge}<div class="enc"><Icon name="link" size={16} />{bridgeText(r.bridge)}</div>{/if}
    <div class="enc" class:on={r.encrypted}><Icon name={r.encrypted ? 'shield' : 'info'} size={16} />{r.encrypted ? t('End-to-end encrypted') : t('Not encrypted')}</div>
    <button class="btn ghost fav" aria-pressed={r.favourite} onclick={() => chat.setFavourite(r.id, !r.favourite)}><Icon name="star" size={15} /> {r.favourite ? t('Remove from favourites') : t('Add to favourites')}</button>
    <label class="quiet"><input type="checkbox" checked={chat.isQuiet(r.id)} onchange={(e) => chat.setQuiet(r.id, e.currentTarget.checked)} /> <span><b>{t('Read quietly')}</b><small>{t('Open this room and read everything without showing people that you have. Your unread count still clears.')}</small></span></label>
    {#if chat.settings && !r.isDM}
      {@const st = chat.settings}
      <h4 class="label">{t('Room settings')}</h4>
      <label class="set">{t('Who can join')}
        <select disabled={!st.can.joinRules} value={st.joinRule} onchange={(e) => run(() => chat.setJoinRule(e.currentTarget.value as never))}>
          {#each JOIN_RULES as [v, lbl, d] (v)}<option value={v} title={t(d)}>{t(lbl)}</option>{/each}
        </select>
      </label>
      <label class="set">{t('Who can read the history')}
        <select disabled={!st.can.history} value={st.history} onchange={(e) => run(() => chat.setHistory(e.currentTarget.value as never))}>
          {#each HISTORY as [v, lbl, d] (v)}<option value={v} title={t(d)}>{t(lbl)}</option>{/each}
        </select>
      </label>
      {#if !r.encrypted && st.can.encrypt}
        {#if encConfirm}
          <p class="warn">{t('Encryption cannot be turned off afterwards, and bridges and bots may stop working. Turn it on?')}</p>
          <div class="row"><button class="btn" onclick={() => run(async () => { await chat.enableEncryption(); encConfirm = false }, t('Encryption is on'))}>{t('Turn on encryption')}</button><button class="btn ghost" onclick={() => (encConfirm = false)}>{t('Cancel')}</button></div>
        {:else}
          <button class="btn ghost" onclick={() => (encConfirm = true)}><Icon name="shield" size={15} /> {t('Turn on encryption…')}</button>
        {/if}
      {/if}
      {#if err}<p class="err" role="alert">{err}</p>{:else if note}<p class="ok" role="status">{note}</p>{/if}
    {/if}
    {#if chat.spaces.length && !r.isDM}
      {@const sp = chat.spacesFor(r.id)}
      <h4 class="label">{t('Spaces')}</h4>
      <ul>
        {#each sp as s (s.id)}
          <li><label class="mrow"><input type="checkbox" checked={s.has} disabled={!s.can} onchange={(e) => run(() => chat.setInSpace(s.id, r.id, e.currentTarget.checked))} /><span class="n">{s.name}</span>{#if !s.can}<small>{t('no permission')}</small>{/if}</label></li>
        {/each}
      </ul>
    {/if}
    {#if true}
      <h4 class="label">{t('Room theme')}</h4>
      <LayoutPicker value={r.theme.layout ?? ui.layout} onpick={(l) => run(() => chat.setRoomTheme(r.id, { layout: l }))} label={t('Layout of this room')} />
      <div class="acc" role="radiogroup" aria-label={t('Accent of this room')}>
        {#each ACCENTS as a (a.id)}
          <button type="button" role="radio" aria-checked={r.theme.accent === a.id} class="sw" class:on={r.theme.accent === a.id} style="--c:{a.color}" title={t(a.label)} aria-label={t(a.label)} onclick={() => run(() => chat.setRoomTheme(r.id, { accent: r.theme.accent === a.id ? null : a.id }))}></button>
        {/each}
      </div>
      {#if r.theme.layout || r.theme.accent}<button class="btn ghost sm" onclick={() => run(() => chat.setRoomTheme(r.id, { layout: null, accent: null }))}>{t('Use my default look')}</button>{/if}
    {/if}
    <h4 class="label">{t('Notifications')}</h4>
    <div class="seg" role="radiogroup" aria-label={t('Notifications for this room')}>
      {#each [['all', 'All'], ['mentions', 'Mentions'], ['mute', 'Mute']] as [v, lbl] (v)}
        <button role="radio" aria-checked={level === v} class:on={level === v} onclick={() => pick(v as typeof level)}>{t(lbl)}</button>
      {/each}
    </div>
    <h4 class="label">{chat.members.length === 1 ? t('{n} member', { n: 1 }) : t('{n} members', { n: chat.members.length })}</h4>
    <ul>
      {#each chat.members as m (m.id)}
        <li><button class="mrow" onclick={(e) => { const b = e.currentTarget.getBoundingClientRect(); ui.openUserCard(m.id, b.left, b.bottom + 4, e.currentTarget) }}><Avatar name={m.name} size={28} round src={m.avatar} presence={m.id === chat.userId ? chat.myStatus : chat.presenceOf(m.id)} /><span class="n">{m.name}</span>{#if m.level >= 50}<span class="role">{roleText(m.level)}</span>{/if}{#if m.id === chat.userId}<span class="mono you">{t('you')}</span>{/if}</button></li>
      {/each}
    </ul>
    {#if chat.settings?.banned.length}
      <h4 class="label">{t('Banned ({n})', { n: chat.settings.banned.length })}</h4>
      <ul>
        {#each chat.settings.banned as b (b.id)}
          <li><span class="n" title={b.reason ?? ''}>{b.name}{#if b.reason}<small> · {b.reason}</small>{/if}</span>{#if chat.mayBan(b.id) || chat.settings.can.powerLevels}<button class="btn ghost sm" onclick={() => run(() => chat.unban(b.id))}>{t('Unban')}</button>{/if}</li>
        {/each}
      </ul>
    {/if}
    <div class="actions">
      {#if confirm}
        <p>{t('Leave {name}?', { name: r.name })}</p>
        <button class="btn danger" onclick={() => chat.leaveRoom(r.id)}>{t('Leave room')}</button>
        <button class="btn ghost" onclick={() => (confirm = false)}>{t('Cancel')}</button>
      {:else}
        <button class="btn ghost" onclick={() => (confirm = true)}><Icon name="logout" size={15} /> {t('Leave room')}</button>
      {/if}
      {#if reporting}
        <label class="set">{t('Why are you reporting this room?')}<textarea bind:value={reason} rows="2" maxlength="500"></textarea></label>
        <button class="btn danger" disabled={!reason.trim()} onclick={() => run(async () => { await chat.reportRoom(reason); reporting = false; reason = '' }, t('Reported to your server administrators'))}>{t('Send report')}</button>
        <button class="btn ghost" onclick={() => (reporting = false)}>{t('Cancel')}</button>
      {:else}
        <button class="btn ghost" onclick={() => (reporting = true)}><Icon name="alert" size={15} /> {t('Report room')}</button>
      {/if}
    </div>
  </aside>
{/if}

<style>
  aside { height: 100%; overflow-y: auto; background: var(--panel); border-left: 1px solid var(--line); padding: 0 16px 16px; }
  header { display: flex; justify-content: space-between; align-items: center; height: 56px; } h2 { margin: 0; font-size: 15px; }
  .hero { display: grid; justify-items: center; text-align: center; gap: 6px; padding: 8px 0 14px; } .hero h3 { margin: 6px 0 0; font-size: 18px; letter-spacing: -.01em; } .hero p { margin: 0; color: var(--muted); }
  .enc { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 8px; background: var(--tile); color: var(--muted); } .enc.on { color: var(--ok); }
  h4 { margin: 18px 0 6px; } ul { list-style: none; margin: 0; padding: 0; } li { display: flex; align-items: center; gap: 10px; padding: 5px 0; } .n { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .you { color: var(--muted); }
  .seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; padding: 2px; border-radius: 8px; background: var(--tile); } .seg button { border: 0; background: none; color: var(--muted); padding: 6px 0; border-radius: 6px; cursor: pointer; font: inherit; } .seg button.on { background: var(--panel); color: var(--text); box-shadow: 0 0 0 1px var(--line); }
  .edit { display: grid; gap: 10px; margin-bottom: 8px; } .edit label { display: grid; gap: 4px; font-size: 12px; color: var(--muted); } .edit input, .edit textarea { font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; resize: vertical; } .edit .row { display: flex; gap: 8px; } .err { color: var(--danger); margin: 0; }
  .quiet { display: flex; gap: 10px; align-items: flex-start; margin: 12px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--tile); cursor: pointer; } .quiet small { display: block; color: var(--muted); margin-top: 2px; } .quiet input { margin-top: 3px; }
  .actions { margin-top: 20px; display: grid; gap: 8px; } .actions p { margin: 0; } .btn { display: inline-flex; gap: 8px; align-items: center; justify-content: center; } .btn.danger { background: var(--danger); color: var(--bg); }
  .mrow { display: flex; align-items: center; gap: 10px; width: 100%; padding: 3px 4px; border-radius: 8px; text-align: left; } .mrow:hover { background: var(--tile); }
  .role { font-size: 11px; padding: 1px 6px; border-radius: 8px; background: var(--bg); color: var(--text); box-shadow: inset 0 0 0 1px var(--line); }
  .set { display: grid; gap: 4px; margin-top: 8px; font-size: 12px; color: var(--muted); } .set select, .set textarea { font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 7px 8px; } .set select:disabled { opacity: .6; }
  .warn { margin: 8px 0; font-size: 13px; color: var(--danger); } .ok { margin: 6px 0 0; font-size: 12px; color: var(--ok); } .err { margin: 6px 0 0; font-size: 12px; color: var(--danger); } .sm { padding: 3px 10px; } small { color: var(--muted); }
  aside > .btn, aside > .enc, aside > .set, aside > .warn, aside > .row, aside > .quiet { margin-top: 8px; } aside > .enc + .enc { margin-top: 8px; } aside > .btn.fav { margin-top: 10px; }
  .acc { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 6px; } .sw { width: 26px; height: 26px; border-radius: 50%; background: var(--c); box-shadow: 0 0 0 1px var(--line); border: 2px solid var(--panel); } .sw.on { box-shadow: 0 0 0 2px var(--text); }
</style>
