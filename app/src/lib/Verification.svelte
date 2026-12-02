<script lang="ts">
  import { t } from './i18n.svelte'
  import Modal from './Modal.svelte'
  import QrCode from './QrCode.svelte'
  import QrScanner from './QrScanner.svelte'
  import { security } from './security.svelte'
  import { VerificationPhase as P } from 'matrix-js-sdk/lib/crypto-api/verification'

  let camera = $state(false)
  let file: HTMLInputElement | undefined = $state()
  $effect(() => { if (security.phase !== P.Ready) camera = false })

  async function fromImage() {
    const f = file?.files?.[0]
    if (file) file.value = ''
    if (!f) return
    try {
      const bmp = await createImageBitmap(f)
      const c = document.createElement('canvas')
      c.width = bmp.width
      c.height = bmp.height
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(bmp, 0, 0)
      const { decode } = await import('./qr')
      const bytes = decode(g.getImageData(0, 0, c.width, c.height))
      if (bytes) await security.scan(bytes)
      else security.scanError = t('No QR code was found in that image.')
    } catch {
      security.scanError = t('That file could not be read as an image.')
    }
  }
</script>

{#if security.request}
  <Modal title={t('Verify session')} onclose={() => security.cancel()}>
    {#if security.sas}
      <p>{t('Check that these symbols match on your other device.')}</p>
      <div class="emoji">{#each security.sas.emoji as [e, n] (n)}<div><span>{e}</span><small class="mono">{n}</small></div>{/each}</div>
      <div class="row"><button class="btn" onclick={() => security.sas?.confirm()}>{t('They match')}</button><button class="btn ghost" onclick={() => security.sas?.mismatch()}>{t('They do not')}</button></div>
    {:else if security.reciprocate}
      <p>{t('Your other device scanned this code. Does it say the scan worked?')}</p>
      <div class="row"><button class="btn" onclick={() => security.reciprocate?.confirm()}>{t('Yes, it did')}</button><button class="btn ghost" onclick={() => security.reciprocate?.cancel()}>{t('No')}</button></div>
    {:else if security.phase === P.Requested && !security.request.initiatedByMe}
      <p>{t('Another session is asking to verify.')}</p>
      <div class="row"><button class="btn" onclick={() => security.accept()}>{t('Accept')}</button><button class="btn ghost" onclick={() => security.cancel()}>{t('Decline')}</button></div>
    {:else if security.phase === P.Ready}
      {#if security.qr}
        <p>{t('Scan this code with your other device.')}</p>
        <QrCode bytes={security.qr} label={t('QR code to scan with your other device')} />
        <p class="or">{t('Or scan the code it shows')}</p>
      {:else}
        <p>{t('Choose how to verify.')}</p>
      {/if}
      {#if camera}<QrScanner onscan={(b) => { camera = false; security.scan(b) }} />{/if}
      <div class="row wrap">
        <button class="btn ghost" onclick={() => (camera = !camera)} aria-pressed={camera}>{camera ? t('Stop camera') : t('Scan with camera')}</button>
        <input type="file" accept="image/*" hidden bind:this={file} onchange={fromImage} />
        <button class="btn ghost" onclick={() => file?.click()}>{t('Use a screenshot')}</button>
        <button class="btn ghost" onclick={() => security.startEmoji()}>{t('Compare emoji instead')}</button>
      </div>
      {#if security.scanError}<p class="err" role="alert">{security.scanError}</p>{/if}
    {:else if security.phase === P.Done}
      <p>{t('Verified.')}</p><button class="btn" onclick={() => security.dismiss()}>{t('Done')}</button>
    {:else if security.phase === P.Cancelled}
      <p>{#if security.request.cancellationCode}{#each t('Verification was cancelled ({code}).').split(/(\{code\})/) as part}{#if part === '{code}'}<span class="mono">{security.request.cancellationCode}</span>{:else}{part}{/if}{/each}{:else}{t('Verification was cancelled.')}{/if}</p><button class="btn" onclick={() => security.dismiss()}>{t('Close')}</button>
    {:else}
      <p>{t('Waiting for the other device. Open another client and accept the request.')}</p>
    {/if}
  </Modal>
{/if}

<style>
  .emoji { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px 8px; text-align: center; margin: 18px 0 22px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); padding: 16px 0; }
  .emoji span { font-size: 30px; display: block; } small { color: var(--muted); }
  .row { display: flex; gap: 10px; } .wrap { flex-wrap: wrap; margin-top: 12px; }
  .or { text-align: center; color: var(--muted); font-size: 13px; }
  .err { color: var(--danger); font-size: 13px; }
</style>
