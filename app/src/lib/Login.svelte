<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from './i18n.svelte'
  import { SESSION_KEY, readAccounts } from './accounts'
  import { loginOptions, probeRegistration, registerAccount, startSso, type LoginOptions, type RegisterProbe } from './discover'
  import { beginOidc } from './oidc'
  type Mod = typeof import('./matrix.svelte')
  let { load, notice = '' }: { load: () => Promise<Mod>; notice?: string } = $props()
  let error = $state(untrack(() => notice)) // the notice a failed sign-in came back with, shown once
  // The public homeserver most people have an account on; remembered once you sign in somewhere else.
  const DEFAULT_SERVER = 'matrix.org'
  const remembered = (() => { try { return localStorage.getItem('tessera.server') } catch { return null } })()
  let server = $state(remembered || DEFAULT_SERVER)
  let user = $state('')
  let password = $state('')
  let busy = $state(false)
  let options = $state<LoginOptions | null>(null)
  let probing: ReturnType<typeof setTimeout> | undefined

  // Ask the homeserver how people can sign in, once the address stops changing.
  let probeSeq = 0
  function probe() {
    clearTimeout(probing)
    options = null
    const seq = ++probeSeq // an answer for an address that has since been changed must not be shown
    if (server.trim().length < 4) return
    probing = setTimeout(async () => {
      const asked = server
      try {
        const o = await loginOptions(asked)
        if (seq === probeSeq) options = o
      } catch { if (seq === probeSeq) options = null }
    }, 500)
  }
  probe()

  // Adding an account: the saved ones stay signed in, and Back returns to the one that was open.
  const saved = readAccounts()
  const cameFrom = (() => { try { return sessionStorage.getItem('tessera.adding') } catch { return null } })()
  const back = saved.find((a) => a.userId === cameFrom) ?? saved[0]
  function goBack() {
    if (!back) return
    try { sessionStorage.removeItem('tessera.adding') } catch { /* nothing to clear */ }
    localStorage.setItem(SESSION_KEY, JSON.stringify(back))
    location.reload()
  }
  const ended = (() => { try { const v = sessionStorage.getItem('tessera.ended'); sessionStorage.removeItem('tessera.ended'); return v } catch { return null } })()
  let mode = $state<'in' | 'up'>('in')
  let token = $state('')
  let again = $state('')
  let signup = $state<RegisterProbe | null>(null)
  let upTimer: ReturnType<typeof setTimeout> | undefined
  async function chooseUp() {
    mode = 'up'; error = ''; signup = null
    try { signup = await probeRegistration(options?.baseUrl ?? (await (await import('./discover')).discover(server))) } catch { signup = { closed: t('Could not reach that homeserver') } }
  }
  async function submitUp(e: Event) {
    e.preventDefault()
    if (!signup || 'closed' in signup) return
    error = ''
    if (password !== again) { error = t('The passwords differ'); return }
    busy = true
    try {
      const baseUrl = options?.baseUrl ?? (await (await import('./discover')).discover(server))
      const s = await registerAccount(baseUrl, user.trim().toLowerCase(), password, signup.plan, signup.session, token)
      localStorage.setItem('tessera.server', server)
      const { chat } = await load()
      await chat.adopt(s)
      error = chat.error
    } catch (x) { error = x instanceof Error ? x.message : String(x) }
    busy = false
  }

  async function startOidc(create: boolean) {
    if (!options?.oidc) return
    error = ''; busy = true
    try {
      localStorage.setItem('tessera.server', server)
      await beginOidc(options.baseUrl, options.oidc, create)
    } catch (x) { error = x instanceof Error ? x.message : String(x); busy = false }
  }

  async function submit(e: Event) {
    e.preventDefault()
    busy = true
    localStorage.setItem('tessera.server', server)
    const { chat } = await load()
    await chat.login(server, user, password)
    error = chat.error
    busy = false
  }
</script>

<main>
  <section class="card">
    <div class="brand"><img src="/icon-192.png" alt="" width="40" height="40" /><span>Tessera</span></div>
    {#if back}<button type="button" class="link goback" onclick={goBack}>← {t("Back to")} {back.name || back.userId}</button>{/if}
    <h1>{mode === 'in' ? t('Sign in') : t('Create an account')}</h1>
    {#if ended}<p class="err" role="status">{t('You were signed out: this session was ended from another device or by your server. Sign in again to carry on.')}</p>{/if}
    <p class="lede">{t("Use your Matrix account on any homeserver.")}</p>
    {#if options?.sso.length}
      <div class="sso">
        {#each options.sso as p (p.id)}<button type="button" class="btn ghost" onclick={() => startSso(options!.baseUrl, p.id)}>{t('Continue with {name}', { name: p.name })}</button>{/each}
      </div>
      {#if options.password}<div class="or"><span>{t('or use a password')}</span></div>{/if}
    {/if}
    {#if options?.oidc}
      <form onsubmit={(e) => { e.preventDefault(); void startOidc(false) }}>
        <label>{t('Homeserver')}<input bind:value={server} oninput={probe} placeholder="matrix.example.org" required /></label>
        {#if error}<div class="err" role="alert">{error}</div>{/if}
        <button class="btn" disabled={busy}>{busy ? t('Opening the sign-in page…') : t('Continue')}</button>
      </form>
      <p class="lede small">{t('This homeserver signs you in on its own page.')}</p>
      {#if options.oidc.prompts.includes('create')}<p class="switchmode">{t('New here?')} <button type="button" class="link" onclick={() => startOidc(true)}>{t('Create an account')}</button></p>{/if}
    {:else if mode === 'up'}
      <form onsubmit={submitUp}>
        <label>{t('Homeserver')}<input bind:value={server} oninput={() => { probe(); signup = null; clearTimeout(upTimer); upTimer = setTimeout(chooseUp, 600) }} placeholder="matrix.example.org" required /></label>
        {#if signup && 'closed' in signup}<p class="err" role="alert">{signup.closed}</p>{/if}
        {#if !signup}<p class="lede">{t('Checking the homeserver…')}</p>{/if}
        {#if signup && 'plan' in signup}
          <label>{t('Username')}<input bind:value={user} autocomplete="username" required /></label>
          <label>{t('Password')}<input type="password" bind:value={password} autocomplete="new-password" minlength="8" required /></label>
          <label>{t('Repeat the password')}<input type="password" bind:value={again} autocomplete="new-password" required /></label>
          {#if signup.plan.needsToken}<label>{t('Registration token')}<input bind:value={token} autocomplete="off" required /></label>{/if}
          {#if error}<div class="err" role="alert">{error}</div>{/if}
          <button class="btn" disabled={busy}>{busy ? t('Creating…') : t('Create account')}</button>
        {/if}
      </form>
      <p class="switchmode">{t('Already have one?')} <button type="button" class="link" onclick={() => { mode = 'in'; error = '' }}>{t('Sign in')}</button></p>
    {:else if !options || options.password}
    <form onsubmit={submit}>
      <label>{t("Homeserver")}<input bind:value={server} oninput={probe} placeholder="matrix.example.org" required /></label>
      <label>{t("Username")}<input bind:value={user} autocomplete="username" required /></label>
      <label>{t("Password")}<input type="password" bind:value={password} autocomplete="current-password" required /></label>
      {#if error}<div class="err" role="alert">{error}</div>{/if}
      <button class="btn" disabled={busy}>{busy ? t('Signing in…') : t('Continue')}</button>
    </form>
    {/if}
    {#if mode === 'in' && !options?.oidc}<p class="switchmode">{t("New here?")} <button type="button" class="link" onclick={chooseUp}>{t("Create an account")}</button></p>{/if}
  </section>
</main>

<style>
  main { min-height: 100%; display: grid; place-items: center; padding: 24px; background: var(--panel); }
  .card { width: min(400px, 100%); padding: 32px; background: var(--bg); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow); }
  .brand { display: flex; align-items: center; gap: 12px; font-weight: 700; font-size: 18px; letter-spacing: -.02em; margin-bottom: 22px; }
  .brand img { border-radius: 10px; }
  h1 { margin: 0; font-size: 24px; letter-spacing: -.02em; } .lede { margin: 4px 0 20px; color: var(--muted); }
  form { display: grid; gap: 14px; } label { display: grid; gap: 6px; font-size: 13px; font-weight: 500; }
  .sso { display: grid; gap: 8px; margin-bottom: 14px; } .sso .btn { padding: 10px; }
  .or { display: flex; align-items: center; gap: 10px; margin: 0 0 14px; color: var(--muted); font-size: 12px; } .or::before, .or::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  .btn { padding: 10px; margin-top: 4px; } .err { color: var(--danger); font-size: 13px; }
  .switchmode { margin: 16px 0 0; text-align: center; color: var(--muted); font-size: 13px; } .link { color: var(--accent); text-decoration: underline; }
  .small { margin: 12px 0 0; font-size: 13px; }
  .goback { display: block; margin: -8px 0 12px; font-size: 13px; }
</style>
