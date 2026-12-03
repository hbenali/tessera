<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { t } from './i18n.svelte'
  import { originalOf, originalUrl, originalUrlNow, photoBox, thumb, thumbNow } from './media'
  import { blurhashUrl } from './blurhash'
  import { formatSize } from './files'
  import type { Msg } from './matrix.svelte'
  import FileCard from './FileCard.svelte'
  import { chat } from './matrix.svelte'
  import Icon from './Icon.svelte'

  // A video in the chat: its poster (the sender's thumbnail, else its blurred preview) with a play button. Pressing it
  // plays it here: streamed through the service worker in an unencrypted room (media needs the token, which a bare
  // <video src> cannot send), else downloaded first (decrypted, in an encrypted room). A video that would have to be
  // downloaded first stays a file to download when it is very large.
  let { v, name, sender, ts, blurhash }: { v: NonNullable<Msg['video']>; name: string; sender?: string; ts?: number; blurhash?: string } = $props()

  const MAX_INLINE = 200 * 1024 * 1024
  // Streamed when not encrypted and a worker controls the page; checked again when play is pressed.
  const canStream = () => !v.file && typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller
  const playable = $derived.by(() => {
    if (v.size && v.size > MAX_INLINE && !canStream()) return false
    if (!v.mimetype || typeof document === 'undefined') return true
    return document.createElement('video').canPlayType(v.mimetype) !== ''
  })
  const box = $derived(photoBox(v.w, v.h, 480, 360) ?? { width: 320, ratio: String(16 / 9) })
  const posterNow = () => (v.thumbFile ? originalUrlNow(v.thumbFile.url) : v.thumbMxc ? thumbNow(v.thumbMxc, 320, 'scale') : undefined)
  let poster = $state<string | undefined>(untrack(posterNow))
  const soft = $derived(blurhashUrl(blurhash))
  $effect(() => {
    const hit = posterNow()
    poster = hit
    if (hit) return
    let live = true
    const p = v.thumbFile ? originalUrl(v.thumbFile.url, v.thumbFile) : v.thumbMxc ? thumb(v.thumbMxc, 320, 'scale') : undefined
    p?.then((u) => { if (live) poster = u }, () => {})
    return () => { live = false }
  })

  let phase = $state<'idle' | 'loading' | 'playing' | 'failed'>('idle')
  let src = $state<string>()
  let video: HTMLVideoElement | undefined = $state()
  let streamed = false
  let resumeAt = 0
  async function play(stream = true) {
    if (phase === 'loading') return
    phase = 'loading'
    try {
      const s = stream && canStream() ? await chat.streamUrl(v.mxc, v.mimetype) : undefined
      if (s) {
        streamed = true
        src = s
      } else {
        if (v.size && v.size > MAX_INLINE) throw new Error('too big to download first')
        streamed = false
        const b = await originalOf(v.mxc, v.file, false)
        src = URL.createObjectURL(v.mimetype && !b.type ? new Blob([b], { type: v.mimetype }) : b)
      }
      phase = 'playing'
    } catch {
      phase = 'failed'
    }
  }
  /** A stream that broke (the worker was restarted and forgot it, the network dropped): open it again where it was, once. */
  let retried = false
  function broke() {
    if (!streamed || retried) { phase = 'failed'; return }
    retried = true
    resumeAt = video?.currentTime ?? 0
    release()
    phase = 'idle'
    void play(true)
  }
  function release() {
    if (!src) return
    if (streamed) chat.endStream(src)
    else URL.revokeObjectURL(src)
    src = undefined
  }
  $effect(() => {
    if (phase === 'playing' && video) {
      if (resumeAt) { video.currentTime = resumeAt; resumeAt = 0 }
      video.focus({ preventScroll: true })
      void video.play().catch(() => {})
    }
  })
  onDestroy(release)

  const length = $derived(v.duration ? `${Math.floor(v.duration / 60000)}:${String(Math.round(v.duration / 1000) % 60).padStart(2, '0')}` : '')
  const style = $derived(`width: min(100%, ${box.width}px); aspect-ratio: ${box.ratio}${soft && !poster ? `; background-image: url(${soft})` : ''}`)
</script>

{#if !playable || phase === 'failed'}
  <FileCard mxc={v.mxc} file={v.file} {name} size={v.size} mimetype={v.mimetype} {sender} {ts} />
  {#if phase === 'failed'}<div class="err" role="alert">{t('This video could not be played here. You can still download it.')}</div>{/if}
{:else}
  <div class="vid" {style}>
    {#if phase === 'playing' && src}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} {src} controls playsinline poster={poster} aria-label={t('Video: {name}', { name })} onerror={broke}></video>
    {:else}
      {#if poster}<img src={poster} alt="" />{/if}
      <button class="play" onclick={() => play()} disabled={phase === 'loading'} aria-label={t('Play video: {name}', { name })}>
        {#if phase === 'loading'}<span class="spin" aria-hidden="true"></span>{:else}<Icon name="play" size={26} />{/if}
      </button>
      {#if phase === 'loading'}<span class="sr" role="status">{t('Loading the video…')}</span>{/if}
      {#if length || v.size}<span class="meta" aria-hidden="true">{[length, formatSize(v.size)].filter(Boolean).join(' · ')}</span>{/if}
    {/if}
  </div>
{/if}

<style>
  .vid { position: relative; margin-top: 4px; border-radius: 10px; overflow: hidden; background: var(--tile) center / cover no-repeat; }
  .vid img, .vid video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; display: block; }
  .vid img { background: transparent; }
  .play { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; background: rgb(0 0 0 / .55); color: #fff; box-shadow: 0 2px 10px rgb(0 0 0 / .35); } .play:hover:not(:disabled) { background: rgb(0 0 0 / .72); } .play:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
  .meta { position: absolute; right: 8px; bottom: 8px; padding: 2px 7px; border-radius: 6px; background: rgb(0 0 0 / .6); color: #fff; font-size: 11px; font-variant-numeric: tabular-nums; }
  .spin { width: 22px; height: 22px; border-radius: 50%; border: 3px solid currentColor; border-top-color: transparent; animation: spin .8s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
  .err { color: var(--danger); font-size: 12px; margin: 4px 0 0 4px; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; border-top-color: currentColor; opacity: .7; } }
</style>
