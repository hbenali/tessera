<script lang="ts">
  import Modal from './Modal.svelte'
  import Avatar from './Avatar.svelte'
  import { t } from './i18n.svelte'
  import { chat } from './matrix.svelte'
  import type { TreeRow } from './spacetree'
  // Every room of a space, the ones I am not in too, with a way in: open, join, or ask.
  let { space, name, onclose }: { space: string; name: string; onclose: () => void } = $props()
  let rows = $state<TreeRow[]>([])
  let loading = $state(true)
  let err = $state('')
  let busy = $state<string[]>([])
  let more = $state(false)
  let note = $state<Record<string, string>>({})
  let seq = 0
  async function load() {
    const mine = ++seq
    loading = true; err = ''; rows = []; note = {}; more = false
    try {
      const r = await chat.spaceTree(space)
      if (mine === seq) { rows = r.rows; more = r.more }
    } catch { if (mine === seq) err = t('The list of rooms could not be loaded.') }
    if (mine === seq) loading = false
  }
  $effect(() => { void space; void load() })
  async function join(r: TreeRow) {
    busy = [...busy, r.id]; err = ''
    try {
      const how = await chat.joinListed(r)
      if (how === 'asked') note[r.id] = t('Asked to join')
      else { rows = rows.map((x) => (x.id === r.id ? { ...x, mine: true } : x)); note[r.id] = t('Joined') }
    } catch { err = t('{name} did not let you in. It may need an invitation, or membership of another room.', { name: r.name }) }
    busy = busy.filter((x) => x !== r.id)
  }
  const open = (r: TreeRow) => { void chat.openRoom(r.id); onclose() }
  const mark = (r: TreeRow) => (r.isSpace ? t('Space') : '')
</script>

<Modal title={t('Rooms in {name}', { name })} {onclose}>
  {#if loading}<p class="hint" role="status">{t('Loading…')}</p>
  {:else if !rows.length && !err}<p class="hint">{t('Nothing here yet.')}</p>{/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
  {#if more}<p class="hint">{t('Only the first rooms are shown.')}</p>{/if}
  <span class="sr" role="status">{Object.values(note).at(-1) ?? ''}</span>
  <ul>
    {#each rows as r (r.id)}
      <li style:padding-left="{r.depth * 18}px" aria-level={r.depth + 1}>
        <Avatar name={r.name} size={28} src={r.avatar} />
        <span class="txt">
          <b>{r.name}</b>{#if mark(r)}<em class="tag">{mark(r)}</em>{/if}{#if r.suggested}<em class="tag sug">{t('Suggested')}</em>{/if}
          <small>{t('{n} members', { n: r.members })}{#if r.topic} · {r.topic}{/if}</small>
        </span>
        {#if note[r.id]}<span class="state">{note[r.id]}</span>
        {:else if r.mine}{#if r.isSpace}<span class="state">{t('Joined')}</span>{:else}<button class="btn ghost sm" aria-label={`${t('Open')} ${r.name}`} onclick={() => open(r)}>{t('Open')}</button>{/if}
        {:else if r.join === 'invite'}<span class="state">{t('Invite only')}</span>
        {:else}<button class="btn sm" disabled={busy.includes(r.id)} aria-label={`${r.join === 'knock' ? t('Ask to join') : t('Join')} ${r.name}`} onclick={() => join(r)}>{r.join === 'knock' ? t('Ask to join') : t('Join')}</button>{/if}
      </li>
    {/each}
  </ul>
</Modal>

<style>
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; max-height: 60vh; overflow: auto; }
  li { display: flex; align-items: center; gap: 10px; padding: 6px 4px; border-radius: 8px; }
  li:hover { background: var(--tile); }
  .txt { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .txt b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .txt small { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag { font-style: normal; font-size: 11px; margin-left: 6px; padding: 1px 6px; border-radius: 999px; background: var(--tile); color: var(--muted); }
  .tag.sug { background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--text); }
  .state { color: var(--muted); font-size: 12px; white-space: nowrap; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .hint { color: var(--muted); font-size: 13px; margin: 0 0 8px; }
  .err { color: var(--danger); font-size: 13px; margin: 0 0 8px; }
</style>
