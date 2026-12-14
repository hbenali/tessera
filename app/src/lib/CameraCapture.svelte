<script lang="ts">
  import { t } from './i18n.svelte'
  import Modal from './Modal.svelte'
  import { fit, photoName } from './camera'
  // Take a photo with the device's camera. The photo is handed to `onphoto` as a file: the caller attaches it, nothing is sent here.
  let { onphoto, onclose }: { onphoto: (f: File) => void; onclose: () => void } = $props()
  let video: HTMLVideoElement | undefined = $state()
  let facing = $state<'user' | 'environment'>('environment')
  let several = $state(false) // more than one camera: offer to switch
  let error = $state('')
  let shot = $state<{ blob: Blob; url: string } | null>(null)
  let busy = $state(false)
  let ready = $state(false) // the preview is playing: only then is a frame worth taking
  let closed = false

  $effect(() => {
    const v = video, want = facing
    if (!v || shot) return
    ready = false
    let live = true
    let stream: MediaStream | undefined
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: want } }, audio: false })
        if (!live) return stream.getTracks().forEach((tr) => tr.stop())
        v.srcObject = stream
        await v.play()
        if (!live) return
        ready = true
        several = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length > 1
      } catch (e) {
        if (!live) return
        const n = e instanceof DOMException ? e.name : ''
        error = n === 'NotAllowedError' ? t('Camera access was denied. Allow it in your browser, then try again.')
          : n === 'NotReadableError' ? t('The camera is in use by another app or tab.')
          : t('No camera could be started.')
      }
    })()
    return () => { live = false; ready = false; stream?.getTracks().forEach((tr) => tr.stop()); v.srcObject = null }
  })
  $effect(() => () => { closed = true; if (shot) URL.revokeObjectURL(shot.url) })

  function snap() {
    if (!ready || !video?.videoWidth || busy) return
    busy = true
    const { w, h } = fit(video.videoWidth, video.videoHeight)
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    c.getContext('2d')!.drawImage(video, 0, 0, w, h) // a canvas copy carries no location or device metadata
    c.toBlob((b) => {
      busy = false
      if (closed) return // the dialog went away while encoding: no URL to leak
      if (b) shot = { blob: b, url: URL.createObjectURL(b) }
      else error = t('Could not take the photo.')
    }, 'image/jpeg', 0.9)
  }
  const retake = () => { if (shot) URL.revokeObjectURL(shot.url); shot = null }
  const use = () => { if (!shot) return; onphoto(new File([shot.blob], photoName(new Date()), { type: 'image/jpeg' })); onclose() }
</script>

<Modal title={t('Take a photo')} {onclose}>
  <div class="cam">
    {#if error}<p class="err" role="alert">{error}</p>
    {:else if shot}<img src={shot.url} alt={t('The photo you took')} />
    {:else}<video bind:this={video} muted playsinline aria-label={t('Camera view')}></video>{/if}
    <div class="row">
      <button class="btn ghost" onclick={onclose}>{t('Cancel')}</button>
      {#if shot}
        <button class="btn ghost" onclick={retake}>{t('Retake')}</button>
        <button class="btn" onclick={use}>{t('Use photo')}</button>
      {:else if !error}
        {#if several}<button class="btn ghost" disabled={!ready} onclick={() => (facing = facing === 'user' ? 'environment' : 'user')}>{t('Switch camera')}</button>{/if}
        <button class="btn" onclick={snap} disabled={busy || !ready}>{t('Take photo')}</button>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .cam { display: grid; gap: 10px; width: 100%; } video, img { width: 100%; max-height: 60vh; border-radius: 10px; background: #000; object-fit: contain; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; } .err { color: var(--danger, #c0392b); margin: 0; }
</style>
