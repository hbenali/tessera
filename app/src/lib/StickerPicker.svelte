<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from './i18n.svelte'
  import Icon from './Icon.svelte'
  import Thumb from './Thumb.svelte'
  import { chat } from './matrix.svelte'
  import { ui } from './ui.svelte'
  import { parseGifs, searchUrl, type Gif } from './gif'
  import { searchStickers } from './stickers'
  // Stickers from my packs and the room's, and GIFs (only once switched on in Settings, Privacy).
  let { onclose }: { onclose: () => void } = $props()
  let tab = $state<'stickers' | 'gifs'>('stickers')
  let q = $state('')
  let err = $state('')
  let busy = $state(false)
  let gifs = $state<Gif[]>([])
  const room = chat.activeRoom ?? '' // the room it was opened in
  let fileInput: HTMLInputElement | undefined = $state()
  let down = $state(false)
  const place = (el: HTMLElement) => { down = (el.parentElement?.getBoundingClientRect().top ?? 999) < 420 }
  onMount(() => chat.loadStickers())
  const packs = $derived(searchStickers(chat.stickerPacks, tab === 'stickers' ? q : ''))

  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  // The search words go to Giphy: only after a pause in typing, only with the switch on, and never the key in the page.
  function findGifs() {
    clearTimeout(timer)
    if (tab !== 'gifs' || !chat.gifPrefs.on) return
    const mine = ++seq
    timer = setTimeout(async () => {
      busy = true; err = ''
      try {
        const res = await fetch(searchUrl(chat.gifPrefs.key, q), { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10_000) })
        if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? t('Giphy did not accept the key in Settings') : t('GIF search is not available now'))
        const list = parseGifs(await res.json())
        if (mine === seq) gifs = list
      } catch (e) { if (mine === seq) err = e instanceof Error ? e.message : t('GIF search is not available now') }
      if (mine === seq) busy = false
    }, q.trim() ? 450 : 0)
  }
  $effect(() => { void tab; void q; findGifs(); return () => clearTimeout(timer) })

  async function sticker(s: (typeof packs)[number]['stickers'][number]) {
    try { await chat.sendSticker(room, s); onclose() } catch { err = t('That did not work') }
  }
  async function gif(g: Gif) {
    busy = true; err = ''
    try { await chat.sendGif(room, g.url, g.title); onclose() } catch (e) { err = e instanceof Error ? e.message : t('That did not work'); busy = false }
  }
  async function drop(code: string) {
    err = ''
    try { await chat.removeSticker(code) } catch { err = t('That did not work') }
  }
  async function add(e: Event) {
    const files = [...((e.currentTarget as HTMLInputElement).files ?? [])]
    ;(e.currentTarget as HTMLInputElement).value = ''
    err = ''
    for (const f of files.slice(0, 10)) { try { await chat.addSticker(f) } catch (x) { err = x instanceof Error ? x.message : t('That did not work') } }
  }
  const settings = () => { onclose(); ui.modal = 'settings' }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}></div>
<div class="picker" class:down use:place role="dialog" aria-label={t('Stickers and GIFs')}>
  <div class="tabs" role="tablist">
    <button role="tab" aria-selected={tab === 'stickers'} class:on={tab === 'stickers'} onclick={() => (tab = 'stickers')}>{t('Stickers')}</button>
    <button role="tab" aria-selected={tab === 'gifs'} class:on={tab === 'gifs'} onclick={() => (tab = 'gifs')}>{t('GIFs')}</button>
  </div>
  {#if tab === 'stickers' || chat.gifPrefs.on}
    <input class="find" type="search" bind:value={q} placeholder={tab === 'stickers' ? t('Search stickers') : t('Search GIFs')} aria-label={tab === 'stickers' ? t('Search stickers') : t('Search GIFs')} />
  {/if}
  {#if tab === 'stickers'}
    {#each packs as p (p.id)}
      <div class="label">{p.name}</div>
      <div class="grid">
        {#each p.stickers as s (s.shortcode)}
          <span class="cell">
            <button class="pick" onclick={() => sticker(s)} aria-label={s.body} title={s.body}><Thumb mxc={s.mxc} size={72} alt="" /></button>
            {#if p.id === 'user'}<button class="rm" onclick={() => drop(s.shortcode)} aria-label={t('Remove {name}', { name: s.shortcode })} title={t('Remove {name}', { name: s.shortcode })}><Icon name="x" size={11} /></button>{/if}
          </span>
        {/each}
      </div>
    {:else}
      <p class="empty">{q ? t('No sticker matches.') : t('No stickers yet. Add pictures of your own, or use a room that has a sticker pack.')}</p>
    {/each}
    <input type="file" accept="image/*" multiple hidden bind:this={fileInput} onchange={add} />
    <button class="add" onclick={() => fileInput?.click()}><Icon name="plus" size={14} /> {t('Add stickers')}</button>
  {:else if !chat.gifPrefs.on}
    <p class="empty">{t('GIF search is off. It sends what you search for, and your address, to Giphy, so it needs your own Giphy key. Chosen GIFs are uploaded to your homeserver, so nobody in the room contacts Giphy.')}</p>
    <button class="add" onclick={settings}>{t('Open Settings')}</button>
  {:else}
    <div class="grid gifs" aria-busy={busy}>
      {#each gifs as g (g.id)}<button class="pick g" onclick={() => gif(g)} aria-label={g.title || t('GIF')} title={g.title}><img src={g.preview} alt="" loading="lazy" referrerpolicy="no-referrer" draggable="false" /></button>{/each}
    </div>
    {#if !gifs.length && !busy && !err}<p class="empty">{t('No GIF found.')}</p>{/if}
    <p class="credit">{t('Powered by GIPHY')}</p>
  {/if}
  {#if err}<p class="err" role="alert">{err}</p>{/if}
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 30; }
  .picker { position: absolute; z-index: 31; bottom: calc(100% + 8px); right: 0; width: 340px; max-height: 420px; overflow-y: auto; padding: 8px 10px 10px; background: var(--bg); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow); }
  .picker.down { bottom: auto; top: calc(100% + 8px); }
  @media (max-width: 700px) { .picker { position: fixed; left: 8px; right: 8px; bottom: 70px; top: auto; width: auto; } }
  .tabs { display: flex; gap: 4px; margin-bottom: 8px; } .tabs button { padding: 4px 12px; border-radius: 8px; color: var(--muted); font-weight: 600; } .tabs button.on { background: var(--tile); color: var(--text); }
  .find { width: 100%; box-sizing: border-box; font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; margin-bottom: 8px; }
  .label { margin: 8px 0 4px; font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; } .gifs { grid-template-columns: repeat(3, 1fr); }
  .cell { position: relative; display: block; border-radius: 8px; }
  .pick { display: block; width: 100%; aspect-ratio: 1; border-radius: 8px; overflow: hidden; background: var(--tile); } .pick:hover, .pick:focus-visible { outline: 2px solid var(--accent); }
  .pick.g { aspect-ratio: 4 / 3; } .pick.g img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .rm { position: absolute; top: 2px; right: 2px; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: var(--bg); box-shadow: 0 0 0 1px var(--line); opacity: 0; } .cell:hover .rm, .cell:focus-within .rm, .rm:focus-visible { opacity: 1; } @media (hover: none) { .rm { opacity: 1; } }
  .add { margin-top: 10px; display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 8px; background: var(--tile); font-weight: 600; } .add:hover { background: var(--line); }
  .empty { margin: 8px 0; color: var(--muted); font-size: 13px; } .credit { margin: 8px 0 0; font-size: 11px; color: var(--muted); text-align: right; } .err { margin: 8px 0 0; color: var(--danger); font-size: 13px; }
</style>
