<script lang="ts">
  import Login from './lib/Login.svelte'
  import { install } from './lib/install.svelte'
  import Skeleton from './lib/Skeleton.svelte'
  import { t } from './lib/i18n.svelte'

  // The Matrix SDK and crypto module are large, so they load only once someone
  // signs in or a saved session needs resuming. The login page stays tiny.
  type Mod = typeof import('./lib/matrix.svelte')
  let mod = $state<Mod | null>(null)
  const load = async () => (mod ??= await import('./lib/matrix.svelte'))
  const shell = () => import('./lib/Shell.svelte')
  let shellLoad: ReturnType<typeof shell> | undefined
  const shellOnce = () => (shellLoad ??= shell())

  // Resume a saved session, or finish an SSO redirect that landed with ?loginToken=, or an OpenID Connect one with ?code=&state=.
  const started = (() => {
    try {
      const q = new URL(location.href).searchParams
      return !!localStorage.getItem('tessera.session') || q.has('loginToken') || (q.has('state') && (q.has('code') || q.has('error')))
    } catch {
      return false
    }
  })()
  let resuming = $state(started)
  // A sign-in that came back with an error: show the sign-in page with what went wrong, not a skeleton for good.
  let failure = $state('')
  if (started) {
    // The app shell downloads alongside the Matrix SDK instead of after it, so a returning user waits for the slower of the two.
    shellOnce()
    load().then(async ({ chat }) => {
      const handled = (await chat.finishSso()) || (await chat.finishOidc())
      const saved = chat.loadSession()
      if (!handled && saved) chat.start(saved)
      else if (handled && !chat.userId) { failure = chat.error; resuming = false }
    })
  }
  const loggedIn = $derived(!!mod?.chat.userId)
</script>

{#if install.updated}
  <div class="update" role="status">{t('A new version of Tessera is ready.')} <button onclick={() => location.reload()}>{t('Reload')}</button></div>
{/if}

{#if loggedIn}
  {#await shellOnce()}
    <Skeleton />
  {:then { default: Shell }}
    <!-- a switch to another account starts the shell afresh, so nothing the last one showed stays on screen -->
    {#key mod?.chat.userId}<Shell />{/key}
  {:catch}
    <div class="boot" role="alert">{t('Tessera could not load.')} <button onclick={() => location.reload()}>{t('Reload')}</button></div>
  {/await}
{:else if !resuming}
  <Login {load} notice={failure} />
{:else}
  <Skeleton />
{/if}

<style>
  .update { position: fixed; z-index: 40; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; gap: 12px; align-items: center; padding: 10px 14px; border-radius: 10px; background: var(--text); color: var(--bg); box-shadow: var(--shadow); font-size: 14px; }
  .update button { font-weight: 700; text-decoration: underline; color: inherit; }
  .boot { height: 100%; display: grid; place-items: center; gap: 8px; align-content: center; color: var(--muted); } .boot button { text-decoration: underline; color: var(--text); font-weight: 600; }
</style>
