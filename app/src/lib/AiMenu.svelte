<script lang="ts">
  import { t } from './i18n.svelte'
  import Icon from './Icon.svelte'
  let { mode, hasText, onmode, onassist }: { mode: boolean; hasText: boolean; onmode: (on: boolean) => void; onassist: (k: 'translate' | 'rewrite') => void } = $props()
  let open = $state(false)
  const pick = (f: () => void) => { open = false; f() }
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === 'Escape') { open = false; e.stopPropagation() } }} />
<span class="aw">
  <button class="icon-btn" class:on={mode} title={t('Writing assistant')} aria-label={t('Writing assistant')} aria-haspopup="menu" aria-expanded={open} onclick={() => (open = !open)}><Icon name="star" /></button>
  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="away" onclick={() => (open = false)}></div>
    <div class="menu" role="menu" aria-label={t('Writing assistant')}>
      <button role="menuitemcheckbox" aria-checked={mode} onclick={() => pick(() => onmode(!mode))}><Icon name={mode ? 'check' : 'star'} size={14} />{mode ? t('Leave AI prompt mode') : t('AI prompt mode: describe the message')}</button>
      <button role="menuitem" disabled={!hasText || mode} onclick={() => pick(() => onassist('translate'))}><Icon name="star" size={14} />{t('Translate my draft')}</button>
      <button role="menuitem" disabled={!hasText || mode} onclick={() => pick(() => onassist('rewrite'))}><Icon name="edit" size={14} />{t('Reformulate my draft')}</button>
    </div>
  {/if}
</span>

<style>
  .aw { position: relative; display: inline-flex; } .away { position: fixed; inset: 0; z-index: 20; }
  .menu { position: absolute; bottom: calc(100% + 6px); left: 0; z-index: 21; display: grid; min-width: 250px; padding: 4px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); }
  .menu button { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 0; background: none; color: var(--text); font: inherit; font-size: 14px; text-align: left; border-radius: 7px; cursor: pointer; } .menu button:hover:not(:disabled) { background: var(--tile); } .menu button:disabled { opacity: .45; cursor: default; }
  .on { color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); }
</style>
