<script lang="ts">
  // A link several saved accounts could open (none of them is in the room yet, or more than one is): ask which one.
  import { chat } from './matrix.svelte'
  import { ui } from './ui.svelte'
  import { t } from './i18n.svelte'
  import { accountLabel } from './accounts'
  import Modal from './Modal.svelte'
  import Avatar from './Avatar.svelte'

  const choice = $derived(ui.linkChoice!)
  const close = () => (ui.linkChoice = null)
  function pick(userId: string) {
    const { uri } = choice
    close()
    void chat.openMatrixLink(uri, userId)
  }
</script>

<Modal title={t('Open with which account?')} onclose={close}>
  <p class="what mono">{choice.label}</p>
  <ul>
    {#each chat.accounts as a (a.userId)}
      <li>
        <button onclick={() => pick(a.userId)}>
          <Avatar name={a.name || a.userId} size={32} round />
          <span class="who"><b>{accountLabel(a, chat.accounts)}</b><small>{a.userId}</small></span>
          {#if a.userId === chat.userId}<span class="tag">{t('Open now')}</span>{/if}
          {#if choice.joined.includes(a.userId)}<span class="tag in">{t('In this room')}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
</Modal>

<style>
  .what { margin: 0 0 12px; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  button { width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 10px; text-align: start; }
  button:hover, button:focus-visible { background: var(--tile); }
  .who { display: grid; min-width: 0; flex: 1; } .who b, .who small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .who small { color: var(--muted); font-size: 12px; }
  .tag { font-size: 11px; padding: 2px 7px; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); white-space: nowrap; }
  .tag.in { color: var(--text); border-color: var(--accent); }
</style>
