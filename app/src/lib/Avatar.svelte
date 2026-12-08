<script lang="ts">
  import { t } from './i18n.svelte'
  import { initials, tone } from './ui.svelte'
  import { thumb, thumbNow } from './media'
  let { name, size = 36, round = false, src, presence }: { name: string; size?: number; round?: boolean; src?: string; presence?: 'online' | 'unavailable' | 'offline' } = $props()
  let url = $state<string>()
  // Redone only when the picture itself changes. The effect also runs whenever the message list is rebuilt (the prop is read
  // through reactive objects), and starting over each time took the image out for a frame: the avatars blinked and the
  // rows around them moved by a pixel or two. A picture already fetched is drawn at once.
  let wanted = ''
  $effect(() => {
    const mxc = src
    const key = `${mxc ?? ''}|${size}`
    if (key === wanted) return
    wanted = key
    const now = mxc ? thumbNow(mxc, size) : undefined
    url = now
    if (!mxc || now) return
    thumb(mxc, size).then((u) => { if (wanted === key) url = u }, () => {})
  })
  const label = $derived(presence === 'online' ? t('Online') : presence === 'unavailable' ? t('Away') : presence === 'offline' ? t('Offline') : '')
</script>

<span class="wrap" style="--s:{size}px">
  <!-- The initials are drawn by CSS, not written in the page: they are decoration (the name is always said next to it), and
       as text they became part of the visible label of every button holding an avatar, which then did not match its name. -->
  <span class="av" class:round style="background:var(--t{tone(name)})" data-initials={url ? undefined : initials(name)} aria-hidden="true">{#if url}<img src={url} alt="" />{/if}</span>
  {#if presence}<span class="dot {presence}" title={label}></span><span class="sr">{label}</span>{/if}
</span>

<style>
  .wrap { position: relative; flex: none; display: inline-block; width: var(--s); height: var(--s); }
  .av { width: 100%; height: 100%; border-radius: calc(var(--s) * .3); display: grid; place-items: center; overflow: hidden; color: var(--ink); font: 700 calc(var(--s) * .38)/1 var(--sans); letter-spacing: -.02em; user-select: none; }
  .av.round { border-radius: 50%; } .av[data-initials]::before { content: attr(data-initials); }
  img { width: 100%; height: 100%; object-fit: cover; }
  .dot { position: absolute; right: -2px; bottom: -2px; width: max(9px, calc(var(--s) * .3)); height: max(9px, calc(var(--s) * .3)); border-radius: 50%; border: 2px solid var(--panel); box-sizing: border-box; background: var(--muted); }
  .dot.online { background: var(--ok); } .dot.unavailable { background: #e0a100; } .dot.offline { background: var(--panel); border-color: var(--muted); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
