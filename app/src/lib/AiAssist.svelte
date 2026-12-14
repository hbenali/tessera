<script lang="ts">
  import { untrack } from 'svelte'
  import { t, i18n, LANGUAGES } from './i18n.svelte'
  import { aiPrefs } from './ai.svelte'
  import { runAi, AiError, REWRITE_STYLES, chatUrl, type AiTask, type RewriteStyle } from './ai'
  import Modal from './Modal.svelte'

  // Translate or reformulate a text. `onuse` (the composer) offers to put the result in the draft; without it (a received
  // message) the result can only be copied, and the message itself is never changed.
  let { text, kind, onclose, onuse }: { text: string; kind: 'translate' | 'rewrite'; onclose: () => void; onuse?: (s: string) => void } = $props()

  const TARGETS = ['English', 'French', 'Spanish', 'German', 'Italian', 'Portuguese', 'Dutch', 'Arabic', 'Chinese', 'Japanese']
  const own = LANGUAGES.find((l) => l.id === i18n.lang)?.name
  const ownEnglish = { en: 'English', fr: 'French', es: 'Spanish', de: 'German' }[i18n.lang] ?? 'English'
  let to = $state(ownEnglish)
  let style = $state<RewriteStyle>('fix')
  let out = $state('')
  let err = $state('')
  let busy = $state(false)
  let copied = $state(false)
  let ctl: AbortController | undefined
  const host = $derived((() => { try { return new URL(chatUrl(aiPrefs.cfg.url) ?? '').host } catch { return '' } })())
  const STYLE_LABEL: Record<RewriteStyle, string> = { fix: 'Fix spelling and grammar', shorter: 'Shorter', formal: 'More formal', friendly: 'Friendlier' }

  async function run() {
    ctl?.abort(); ctl = new AbortController()
    const mine = ctl
    busy = true; err = ''; out = ''; copied = false
    const task: AiTask = kind === 'translate' ? { kind, to } : { kind, style }
    try { const r = await runAi(aiPrefs.cfg, task, text, mine.signal); if (!mine.signal.aborted) out = r }
    catch (e) { if (!mine.signal.aborted) err = e instanceof AiError ? t(e.message) : t('Could not reach the assistant') }
    if (ctl === mine) busy = false
  }
  $effect(() => { untrack(() => { void run() }); return () => ctl?.abort() }) // once on mount: the controls below call run themselves
  const copy = () => navigator.clipboard.writeText(out).then(() => (copied = true), () => (err = t('Could not copy')))
</script>

<Modal title={kind === 'translate' ? t('Translate') : t('Reformulate')} onclose={onclose}>
  <div class="ai">
    {#if kind === 'translate'}
      <label>{t('Translate into')}<select bind:value={to} onchange={run}>{#each TARGETS as l (l)}<option value={l}>{l}</option>{/each}{#if !TARGETS.includes(ownEnglish)}<option value={ownEnglish}>{own}</option>{/if}</select></label>
    {:else}
      <div class="chips" role="group" aria-label={t('Style')}>{#each REWRITE_STYLES as s (s)}<button class="chip" class:on={style === s} aria-pressed={style === s} onclick={() => { style = s; void run() }}>{t(STYLE_LABEL[s])}</button>{/each}</div>
    {/if}
    <div class="box orig"><small>{t('Original')}</small><p>{text}</p></div>
    <div class="box" aria-live="polite" aria-busy={busy}>
      <small>{kind === 'translate' ? to : t('Result')}</small>
      {#if busy}<p class="muted"><span class="spin" aria-hidden="true"></span> {t('Working…')}</p>
      {:else if err}<p class="err" role="alert">{err}</p>
      {:else}<p>{out}</p>{/if}
    </div>
    <p class="hint">{t('The text is sent to {host}.', { host })}</p>
    <div class="row">
      <button class="btn ghost" onclick={onclose}>{t('Close')}</button>
      <button class="btn ghost" onclick={run} disabled={busy}>{t('Try again')}</button>
      <button class="btn ghost" onclick={copy} disabled={!out}>{copied ? t('Copied') : t('Copy')}</button>
      {#if onuse}<button class="btn" disabled={!out} onclick={() => { onuse(out); onclose() }}>{t('Use this')}</button>{/if}
    </div>
  </div>
</Modal>

<style>
  .ai { display: grid; gap: 10px; min-width: min(480px, 80vw); } label { display: grid; gap: 6px; font-size: 13px; }
  select { font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; } .chip { font: inherit; font-size: 13px; padding: 5px 11px; border-radius: 999px; border: 1px solid var(--line); background: var(--tile); color: var(--text); cursor: pointer; } .chip.on { background: var(--accent); border-color: var(--accent); color: #fff; }
  .box { background: var(--tile); border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; max-height: 32vh; overflow: auto; } .box small { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; } .box p { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .orig { opacity: .8; } .muted { color: var(--muted); } .err { color: var(--danger, #c0392b); } .hint { margin: 0; color: var(--muted); font-size: 12px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
  .spin { display: inline-block; width: 12px; height: 12px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: sp .8s linear infinite; vertical-align: -2px; } @keyframes sp { to { transform: rotate(360deg); } } @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
</style>
