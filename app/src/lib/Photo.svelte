<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from './i18n.svelte'
  import { originalUrl, originalUrlNow, photoBox, thumb, thumbNow } from './media'
  import { blurhashUrl } from './blurhash'
  import type { EncryptedFile } from './attachments'
  let { mxc, alt, file, w, h, blurhash, onopen }: { mxc: string; alt: string; file?: EncryptedFile; w?: number; h?: number; blurhash?: string; onopen?: (opener: HTMLElement) => void } = $props()
  // An encrypted image cannot be resized by the server, so it is downloaded, decrypted and shown from a local copy.
  const now = (m: string) => (file ? originalUrlNow(m) : thumbNow(m, 320, 'scale'))
  // A picture that has already been fetched is drawn in the first frame, not after a placeholder (the effect below
  // follows later changes of mxc).
  let url = $state<string | undefined>(now(untrack(() => mxc)))
  let failed = $state(false)
  // The size the message announces reserves the picture's box before it arrives, so the messages around it stay still.
  const box = $derived(photoBox(w, h))
  // The blurred preview the sender attached (blurhash) fills the box until the picture is drawn over it.
  const soft = $derived(box ? blurhashUrl(blurhash) : undefined)
  const style = $derived(box ? `width: min(100%, ${box.width}px); aspect-ratio: ${box.ratio}${soft ? `; background-image: url(${soft})` : ''}` : undefined)
  $effect(() => {
    const m = mxc
    const hit = now(m)
    url = hit
    failed = false
    if (hit) return
    let live = true
    ;(file ? originalUrl(m, file) : thumb(m, 320, 'scale')).then((u) => { if (live) url = u }, () => { if (live) failed = true })
    return () => { live = false }
  })
</script>

{#if url}<button class="open" class:sized={!!box} {style} onclick={(e) => onopen?.(e.currentTarget)} aria-label={t("Open image: {alt}", { alt })} aria-haspopup="dialog"><img src={url} alt="" /></button>{:else}<div class="ph" class:sized={!!box} {style} role="img" aria-label={alt}>{failed ? t('Image unavailable') : ''}</div>{/if}

<style>
  .open { display: block; padding: 0; margin-top: 4px; border-radius: 10px; cursor: zoom-in; } .open img { margin-top: 0; }
  img { display: block; max-width: min(100%, 480px); max-height: 360px; border-radius: 10px; margin-top: 4px; }
  .open.sized { overflow: hidden; background: var(--tile) center / cover no-repeat; } .open.sized img { width: 100%; height: 100%; max-width: none; max-height: none; object-fit: contain; }
  .ph { width: 240px; height: 160px; border-radius: 10px; margin-top: 4px; background: var(--tile); display: grid; place-items: center; color: var(--muted); font-size: 12px; }
  .ph.sized { height: auto; max-width: 100%; background: var(--tile) center / cover no-repeat; }
</style>
