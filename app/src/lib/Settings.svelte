<script lang="ts">
  import { aiPrefs } from './ai.svelte'
  import { chatUrl } from './ai'
  import { LANGUAGES, i18n, t } from './i18n.svelte'
  import { keywordProblem } from './keywords'
  import Icon from './Icon.svelte'
  import LayoutPicker from './LayoutPicker.svelte'
  import Sessions from './Sessions.svelte'
  import KeyBackup from './KeyBackup.svelte'
  import AccountManage from './AccountManage.svelte'
  import Modal from './Modal.svelte'
  import { chat } from './matrix.svelte'
  import { security } from './security.svelte'
  import { THEMES, ui } from './ui.svelte'
  import Avatar from './Avatar.svelte'
  import About from './About.svelte'
  import { STYLES, beep, setSoundOn, setSoundStyle, soundOn, soundStyle, type Style } from './sound'
  import { install } from './install.svelte'
  import { applySettings, currentSettings } from './settingsio'
  import { MAX_BYTES, describe, fileName, parseSettingsFile, serialize, type Settings } from './settingsfile'
  import { saveBlob } from './export'
  import { pushDevices } from './pushdevices'
  import { DEFAULT_QUICK, MAX_QUICK, MAX_QUICK_LENGTH, cleanQuickReplies } from './quickreplies'
  import { PUSH_APP_ID, currentSubscription } from './push'
  import { installHelp, isStandalone } from './installhelp'
  const help = installHelp(navigator.userAgent, isStandalone(), navigator.maxTouchPoints > 1)
  import { loadPushConfig, pushSupported, type PushConfig } from './push'

  // Export and import of this browser's own settings (appearance, room list, sound, language). Never accounts, keys or messages.
  let importInput: HTMLInputElement | undefined = $state()
  let incoming = $state<{ settings: Settings; ignored: string[]; newer: boolean } | null>(null)
  let backupNote = $state('')
  let backupErr = $state('')
  function exportSettings() {
    backupErr = ''; backupNote = ''
    saveBlob(new Blob([serialize(currentSettings(), new Date(), 'Tessera ' + __APP_VERSION__)], { type: 'application/json' }), fileName())
    backupNote = t('Settings saved to a file.')
  }
  async function pickSettings() {
    const f = importInput?.files?.[0]
    if (importInput) importInput.value = ''
    incoming = null; backupNote = ''; backupErr = ''
    if (!f) return
    if (f.size > MAX_BYTES) { backupErr = t('This file is too large to be a Tessera settings file.'); return }
    const r = parseSettingsFile(await f.text())
    if (!r.ok) { backupErr = t(r.error); return }
    incoming = { settings: r.settings, ignored: r.ignored, newer: r.newer }
  }
  function applyIncoming() {
    if (!incoming) return
    applySettings(incoming.settings)
    sound = soundOn(); style = soundStyle() // the sound section below shows what was just applied
    backupNote = t('Settings applied.')
    incoming = null
  }
  // The browsers that have background notifications on for this account, so a device that stopped receiving can be told apart.
  // Quick replies: the one-tap answers shown as buttons on a notification. Edited here, kept in the account data.
  let qr = $state<string[]>([...chat.quickReplies])
  let outArmed = $state(false)
  let qrErr = $state('')
  $effect(() => { qr = [...chat.quickReplies] })
  const qrChanged = $derived(JSON.stringify(cleanQuickReplies(qr)) !== JSON.stringify(chat.quickReplies))
  async function saveQuick() {
    qrErr = ''
    try { await chat.setQuickReplies(qr) } catch (e) { qrErr = e instanceof Error ? e.message : t('That did not work') }
  }
  let mineKey = $state<string | null>(null)
  let removing = $state<string | null>(null)
  let removeErr = $state('')
  $effect(() => { chat.pushers; chat.pushOn; currentSubscription().then((s) => (mineKey = s?.p256dh ?? null), () => (mineKey = null)) })
  async function removeDevice(id: string) {
    removeErr = ''
    try { await chat.removePusher(id) } catch (e) { removeErr = e instanceof Error ? e.message : t('That did not work') }
    removing = null
  }
  let tab = $state<'look' | 'security' | 'notify' | 'privacy' | 'sessions' | 'account' | 'about'>('security')
  let perm = $state(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  async function enableNotifications() {
    perm = await Notification.requestPermission()
  }
  // Background (web push) notifications need a push gateway named in this deployment's config.json.
  let pushCfg = $state<PushConfig | null | undefined>(undefined) // undefined: still looking
  const devices = $derived(pushDevices(chat.pushers, PUSH_APP_ID, mineKey, pushCfg?.gateway ?? null))
  let pushBusy = $state(false)
  let pushErr = $state('')
  let testSent = $state(false)
  const canPush = pushSupported()
  $effect(() => {
    loadPushConfig().then((c) => (pushCfg = c))
    chat.refreshPush()
  })
  async function togglePush() {
    pushErr = ''
    pushBusy = true
    try {
      if (chat.pushOn) await chat.disablePush()
      else {
        if (Notification.permission !== 'granted') perm = await Notification.requestPermission()
        await chat.enablePush(pushCfg!)
      }
    } catch (e) {
      pushErr = e instanceof Error ? e.message : t('Could not change background notifications')
    } finally {
      pushBusy = false
    }
  }
  async function testNotification() {
    testSent = true
    const reg = await navigator.serviceWorker.ready
    await reg.showNotification('Tessera', { body: t('Notifications are working.'), icon: '/icon-192.png', tag: 'tessera-test' })
  }
  let sound = $state(soundOn())
  let style = $state<Style>(soundStyle())
  let photo: HTMLInputElement | undefined = $state()
  let name = $state('')
  let profileErr = $state('')
  async function pickPhoto() {
    const f = photo?.files?.[0]
    if (!f) return
    profileErr = ''
    if (!f.type.startsWith('image/')) { profileErr = t('Choose an image file'); return }
    try { await chat.setMyAvatar(f) } catch (x) { profileErr = x instanceof Error ? x.message : t('Could not upload') }
  }
  async function saveName(e: Event) {
    e.preventDefault()
    profileErr = ''
    try { await chat.setMyName(name); name = '' } catch (x) { profileErr = x instanceof Error ? x.message : t('Could not save') }
  }
  let kw = $state('')
  let kwErr = $state('')
  let password = $state('')
  let recovery = $state('')
  $effect(() => { security.refresh() })
</script>

<Modal title={t("Settings")} onclose={() => (ui.modal = null)}>
  <div class="tabs" role="tablist">
    {#each [['look', 'Appearance'], ['security', 'Security'], ['notify', 'Notifications'], ['privacy', 'Privacy'], ['sessions', 'Sessions'], ['account', 'Account'], ['about', 'About']] as [k, label] (k)}
      <button role="tab" aria-selected={tab === k} class:on={tab === k} onclick={() => (tab = k as typeof tab)}>{t(label)}</button>
    {/each}
  </div>

  {#if tab === 'look'}
    <h3 class="label">{t("Language")}</h3>
    <select class="lang" aria-label={t("Language")} value={i18n.lang} onchange={(e) => i18n.set(e.currentTarget.value as never)}>
      {#each LANGUAGES as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
    </select>
    <p class="hint">{t("The translations were written with a machine and have not been reviewed by native speakers. Messages from the server stay as the server wrote them.")}</p>
    <h3 class="label">{t("Theme")}</h3>
    <div class="themes" role="radiogroup" aria-label={t("Theme")}>
      {#each THEMES as th (th.id)}
        <button class="theme" role="radio" aria-checked={ui.theme === th.id} class:on={ui.theme === th.id} onclick={() => ui.setTheme(th.id)}>
          <span class="swatch" style="background:{th.bg};color:{th.fg}"><i style="background:{th.ac}"></i><b>Aa</b></span>
          <span>{t(th.label)}</span>
        </button>
      {/each}
    </div>
    <h3 class="label">{t("Room layout")}</h3>
    <LayoutPicker value={ui.layout} onpick={(l) => ui.setLayout(l)} label={t("Default room layout")} />
    <p class="hint">{t("The look of every room that has not picked its own. Change one room from its details.")}</p>
    <h3 class="label">{t("Messages")}</h3>
    <div class="seg" role="radiogroup" aria-label={t("Message density")}>
      {#each [['comfortable', 'Comfortable'], ['compact', 'Compact']] as [v, lb] (v)}
        <button role="radio" aria-checked={ui.density === v} class:on={ui.density === v} onclick={() => ui.setLook({ density: v as 'compact' })}>{t(lb)}</button>
      {/each}
    </div>
    <div class="seg" role="radiogroup" aria-label={t("Text size")} style="margin-top:8px">
      {#each [['small', 'Small text'], ['normal', 'Normal text'], ['large', 'Large text']] as [v, lb] (v)}
        <button role="radio" aria-checked={ui.textSize === v} class:on={ui.textSize === v} onclick={() => ui.setLook({ textSize: v as 'small' })}>{t(lb)}</button>
      {/each}
    </div>
    <div class="seg" role="radiogroup" aria-label={t("Sent and seen ticks")} style="margin-top:8px">
      {#each [['all', 'Ticks on all'], ['latest', 'Latest only'], ['none', 'Hide ticks']] as [v, lb] (v)}
        <button role="radio" aria-checked={ui.ticks === v} class:on={ui.ticks === v} onclick={() => ui.setTicks(v as 'all')}>{t(lb)}</button>
      {/each}
    </div>
    <p class="hint">{t("The ✓ and ✓✓ beside your messages. “Latest only” keeps them on your newest message. Sending and failed messages always show their state, and the Seen line by the message box stays.")}</p>
    <label class="check"><input type="checkbox" checked={ui.showMySeen} onchange={(e) => { ui.setShowMySeen(e.currentTarget.checked); chat.refreshMessages() }} /> {t("Show where I have read up to, with my own picture")}</label>
    <p class="hint">{t("Your picture joins the readers under the last message you have read, on this device or another one. Only you see it.")}</p>
    <label class="check"><input type="checkbox" checked={ui.showMembership} onchange={(e) => { ui.setShowMembership(e.currentTarget.checked); chat.refreshMessages() }} /> {t("Show joins, leaves and name changes in the timeline")}</label>
    <p class="hint">{t("These never move a room up the list, whether shown or not.")}</p>
    <h3 class="label">{t("My settings")}</h3>
    <p class="hint">{t("Save the settings of this browser (appearance, room list, sound, language) to a file, or load them from one, for example on another device. Accounts, keys and messages are never included.")}</p>
    <div class="actions">
      <button class="btn ghost" onclick={exportSettings}><Icon name="download" size={14} /> {t("Export settings")}</button>
      <button class="btn ghost" onclick={() => importInput?.click()}>{t("Import settings…")}</button>
      <input type="file" accept=".json,application/json" hidden bind:this={importInput} onchange={pickSettings} aria-label={t("Settings file")} />
    </div>
    {#if incoming}
      <div class="incoming" role="group" aria-label={t("Settings in this file")}>
        <p><b>{t("This file will change:")}</b></p>
        <ul>{#each describe(incoming.settings) as d (d.key)}<li><span>{t(d.label)}</span><b>{d.value}</b></li>{/each}</ul>
        {#if incoming.ignored.length}<p class="hint">{t("Left out, because Tessera does not use or accept them:")} {incoming.ignored.join(', ')}</p>{/if}
        {#if incoming.newer}<p class="hint">{t("This file comes from a newer Tessera; only the settings this version knows are used.")}</p>{/if}
        <div class="actions"><button class="btn" onclick={applyIncoming}>{t("Apply")}</button><button class="btn ghost" onclick={() => (incoming = null)}>{t("Cancel")}</button></div>
      </div>
    {/if}
    {#if backupErr}<p class="err" role="alert">{backupErr}</p>{:else if backupNote}<p class="status ok" role="status">{backupNote}</p>{/if}
  {:else if tab === 'security'}
    <p class="status" class:ok={security.verified}>{security.verified ? t('This session is verified.') : t('This session is not verified.')}
      <span class="mono">{security.hasBackup ? t('Key backup on') : t('Key backup off')}</span></p>

    {#if security.generatedKey}
      <div class="key">
        <p><b>{t('Save your recovery key.')}</b> {t('It is shown once. Without it, encrypted history can be lost.')}</p>
        <code>{security.generatedKey}</code>
        <div class="row"><button class="btn ghost" onclick={() => navigator.clipboard.writeText(security.generatedKey)}>{t("Copy")}</button>
          <button class="btn" onclick={() => (security.generatedKey = '')}>{t("I have saved it")}</button></div>
      </div>
    {:else}
      <h3 class="label">{t("Verify with another device")}</h3>
      <button class="btn" disabled={security.busy} onclick={() => security.requestVerification()}>{t("Start verification")}</button>
      <h3 class="label">{t("Restore with recovery key")}</h3>
      <form onsubmit={(e) => { e.preventDefault(); security.restore(recovery); recovery = '' }}>
        <input bind:value={recovery} placeholder={t("Recovery key")} autocomplete="off" />
        <button class="btn" disabled={security.busy || !recovery}>{t("Restore")}</button>
      </form>
      <h3 class="label">{t("First time: set up encryption")}</h3>
      <form onsubmit={(e) => { e.preventDefault(); security.setup(password, chat.oidc); password = '' }}>
        {#if !chat.oidc}<input type="password" bind:value={password} placeholder={t("Account password")} autocomplete="current-password" />{/if}
        <button class="btn" disabled={security.busy || (!chat.oidc && !password)}>{t("Set up")}</button>
      </form>
    {/if}
    {#if security.message}<div class="err" role="alert">{security.message}</div>{/if}
  {:else if tab === 'notify'}
    <h3 class="label">{t("Keywords")}</h3>
    <p class="hint">{t("Get notified when a message contains one of these words, in any room. Stored as standard push rules, so other clients honour them too.")}</p>
    <form class="kwform" onsubmit={async (e) => { e.preventDefault(); kwErr = keywordProblem(kw, chat.keywords) ?? ''; if (kwErr) return; try { await chat.addKeyword(kw); kw = '' } catch (x) { kwErr = x instanceof Error ? x.message : t('Could not add it') } }}>
      <input aria-label={t("New keyword")} placeholder={t("A word or phrase")} bind:value={kw} maxlength="50" /><button class="btn">{t("Add")}</button>
    </form>
    {#if kwErr}<p class="err" role="alert">{kwErr}</p>{/if}
    <ul class="kws">{#each chat.keywords as w (w)}<li><span>{w}</span><button class="icon-btn" aria-label="{t('Remove keyword')} {w}" onclick={() => chat.removeKeyword(w).catch((x) => (kwErr = x instanceof Error ? x.message : t('Could not remove it')))}><Icon name="x" size={14} /></button></li>{/each}</ul>
    <h3 class="label">{t("Sound")}</h3>
    <div class="switches">
      <label class="switch"><span><b>{t("Play a sound when a message arrives")}</b><small>{t("Follows your notification settings: a muted room is silent, a room set to mentions only sounds only for a mention, and do not disturb or quiet hours silence it. A mention gets a longer sound. It is kept quiet and rare: one sound covers a burst, and a busy room sounds at most once a minute. Browsers allow sound only after you have clicked or typed in the page.")}</small></span>
        <input type="checkbox" role="switch" checked={sound} onchange={(e) => { sound = e.currentTarget.checked; setSoundOn(sound) }} /></label>
    </div>
    {#if sound}
      <div class="row soundrow">
        <div class="seg" role="radiogroup" aria-label={t("Sound")}>
          {#each STYLES as s (s.id)}
            <button role="radio" aria-checked={style === s.id} class:on={style === s.id} onclick={() => { style = s.id; setSoundStyle(s.id); beep('message', { force: true, style: s.id }) }}>{t(s.label)}</button>
          {/each}
        </div>
        <button class="btn ghost" onclick={() => beep('message', { force: true, style })}>{t("Play")}</button>
        <button class="btn ghost" onclick={() => beep('mention', { force: true, style })}>{t("Play mention")}</button>
      </div>
    {/if}
    <h3 class="label">{t("Do not disturb")}</h3>
    {#if chat.manualDnd}
      <p class="status ok">{chat.dnd?.until ? t('On until {time}.', { time: new Date(chat.dnd.until).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) }) : t('On until you turn it off.')}</p>
      <button class="btn" onclick={() => chat.endDnd()}>{t("Turn off")}</button>
    {:else}
      <p class="hint">{t("Silence notifications for a while. Choose a duration from your name in the sidebar, or here.")}</p>
      <div class="row"><button class="btn ghost" onclick={() => chat.setDnd(Date.now() + 3600_000)}>{t("1 hour")}</button><button class="btn ghost" onclick={() => chat.setDnd(Date.now() + 8 * 3600_000)}>{t("8 hours")}</button><button class="btn ghost" onclick={() => chat.setDnd(null)}>{t("Until I turn it off")}</button></div>
    {/if}
    <h3 class="label">{t("Automatic reply")}</h3>
    <div class="switches">
      <label class="switch"><span><b>{t("Reply when someone mentions me")}</b><small>{t("While do not disturb or quiet hours are on, send the message below to anyone who tags you.")}</small></span>
        <input type="checkbox" role="switch" checked={chat.autoReply.enabled} onchange={(e) => chat.setAutoReply({ enabled: e.currentTarget.checked })} /></label>
    </div>
    {#if chat.autoReply.enabled}
      <label class="field">{t('Message')}
        <textarea rows="3" maxlength="500" value={chat.autoReply.message} onchange={(e) => chat.setAutoReply({ message: e.currentTarget.value })}></textarea>
      </label>
      <label class="check"><input type="checkbox" checked={chat.autoReply.dms} onchange={(e) => chat.setAutoReply({ dms: e.currentTarget.checked })} /> {t("Also reply to direct messages")}</label>
      <p class="hint">{t('Use {until} for the time it ends, for example “Back at {until}.” Sent as a notice, at most once per room every 6 hours, and never to another automatic message. It only works while Tessera is open on some device: Matrix has no server-side auto-reply.')}</p>
    {/if}
    <h3 class="label">{t("Quiet hours")}</h3>
    <div class="switches">
      <label class="switch"><span><b>{t("Do not disturb on a schedule")}</b><small>{chat.quietNow ? t('Quiet hours are on now.') : t('Silence notifications at fixed times, on the days you choose.')}</small></span>
        <input type="checkbox" role="switch" checked={chat.schedule.enabled} onchange={(e) => chat.setSchedule({ enabled: e.currentTarget.checked })} /></label>
    </div>
    {#if chat.schedule.enabled}
      <div class="days" role="group" aria-label={t("Days quiet hours start on")}>
        {#each [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']] as [d, label] (d)}
          <button class="day" class:on={chat.schedule.days.includes(d as number)} aria-pressed={chat.schedule.days.includes(d as number)}
            onclick={() => chat.setSchedule({ days: chat.schedule.days.includes(d as number) ? chat.schedule.days.filter((x) => x !== d) : [...chat.schedule.days, d as number] })}>{t(label as string)}</button>
        {/each}
      </div>
      <div class="times">
        <label>{t("From")}<input type="time" value={chat.schedule.from} onchange={(e) => e.currentTarget.value && chat.setSchedule({ from: e.currentTarget.value })} /></label>
        <label>{t("Until")}<input type="time" value={chat.schedule.to} onchange={(e) => e.currentTarget.value && chat.setSchedule({ to: e.currentTarget.value })} /></label>
      </div>
      <p class="hint">{chat.schedule.from === chat.schedule.to ? t('The same start and end means the whole day.') : chat.schedule.to < chat.schedule.from ? t('Runs overnight: the end is the next morning.') : t('Starts and ends on the same day.')} {t('The days are the days it starts on. Background notifications still arrive during quiet hours, silently, because browsers require every push to show something.')}</p>
    {/if}
    <p class="hint">{t("Unread counts keep counting. If background notifications are on, the server is also told to stop sending while this is on, and it then does not count new messages as unread; everything else stays as it was.")}</p>
    <h3 class="label">{t("Desktop notifications")}</h3>
    {#if perm === 'unsupported'}
      <p class="hint">{t("This browser does not support notifications.")}</p>
    {:else if perm === 'granted'}
      <p class="status ok">{t("Enabled. You will be notified of new messages while this tab is in the background.")}</p>
    {:else if perm === 'denied'}
      <p class="hint">{t("Blocked in your browser settings. Allow notifications for this site, then reload.")}</p>
    {:else}
      <p class="hint">{t("Get a notification when a message arrives in a room you are not looking at.")}</p>
      <button class="btn" onclick={enableNotifications}>{t("Enable notifications")}</button>
    {/if}
    <h3 class="label">{t("When Tessera is closed")}</h3>
    {#if !canPush}
      <p class="hint">{t("This browser cannot receive background notifications.")}</p>
    {:else if pushCfg === undefined}
      <p class="hint">{t("Checking…")}</p>
    {:else if pushCfg === null}
      <p class="hint">{t("Background notifications need a push gateway, which this site has not set up. Notifications above still work while a Tessera tab is open. Whoever runs this site can follow docs/push.md.")}</p>
    {:else}
      <p class="status" class:ok={chat.pushOn}>{chat.pushOn ? t('On: you will be notified even when Tessera is closed.') : t('Off.')}</p>
      <p class="hint">{t("Only the event id goes through the push gateway. The text is fetched from your homeserver by this browser, and not for encrypted rooms. Turning it on keeps your session available to this browser's background worker until you turn it off or sign out.")}</p>
      <div class="row">
        <button class="btn" disabled={pushBusy || perm === 'denied'} onclick={togglePush}>{chat.pushOn ? t('Turn off') : t('Turn on')}</button>
        {#if chat.pushOn}<button class="btn ghost" onclick={testNotification}>{t("Send a test notification")}</button>{/if}
      </div>
      {#if perm === 'denied'}<p class="hint">{t("Notifications are blocked in your browser settings for this site.")}</p>{/if}
      {#if testSent}<p class="hint" role="status">{t("Sent. If nothing appeared, check your system's notification settings.")}</p>{/if}
      {#if pushErr}<div class="err" role="alert">{pushErr}</div>{/if}
      <h3 class="label">{t("Quick reply buttons")}</h3>
      <p class="hint">{t("Short answers shown as buttons on a notification, sent as a reply with one tap. A phone shows Reply and the first one; a computer may show more. They follow your account to your other devices.")}</p>
      <ul class="quick" aria-label={t("Quick reply buttons")}>
        {#each qr as _, i (i)}
          <li><input bind:value={qr[i]} maxlength={MAX_QUICK_LENGTH} aria-label="{t('Quick reply')} {i + 1}" placeholder={t('A short answer')} />
            <button class="icon-btn" onclick={() => (qr = qr.filter((_, j) => j !== i))} aria-label="{t('Remove')} {t('Quick reply')} {i + 1}"><Icon name="x" size={14} /></button></li>
        {/each}
      </ul>
      <div class="actions">
        {#if qr.length < MAX_QUICK}<button class="btn ghost" onclick={() => (qr = [...qr, ''])}>{t("Add a reply")}</button>{/if}
        <button class="btn" disabled={!qrChanged} onclick={saveQuick}>{t("Save")}</button>
        <button class="btn ghost" onclick={() => (qr = [...DEFAULT_QUICK])}>{t("Use the defaults")}</button>
      </div>
      {#if qrErr}<div class="err" role="alert">{qrErr}</div>{/if}
      <h3 class="label">{t("Devices with background notifications on")}</h3>
      {#if devices.length}
        <ul class="devs" aria-label={t("Devices with background notifications on")}>
          {#each devices as d (d.id)}
            <li>
              <span class="dn"><b>{d.name}</b>{#if d.mine}<span class="thisbrowser">{t("This browser")}</span>{/if}<small>{d.service}</small>
                {#if d.otherGateway}<small class="warn">{t("Set up for a different gateway, so it will not receive from this one. Turn it on again on that device.")}</small>{/if}</span>
              {#if !d.mine}
                {#if removing === d.id}<span class="ask"><button class="btn danger sm" onclick={() => removeDevice(d.id)}>{t("Remove")}</button><button class="btn ghost sm" onclick={() => (removing = null)}>{t("Cancel")}</button></span>
                {:else}<button class="btn ghost sm" onclick={() => (removing = d.id)} aria-label="{t('Remove')} {d.name}">{t("Remove")}</button>{/if}
              {/if}
            </li>
          {/each}
        </ul>
        <p class="hint">{t("Each browser or phone that turned this on is listed once. Removing one only stops it getting pushes; it can turn the feature on again.")}</p>
      {:else}
        <p class="hint">{t("No device has background notifications on for this account yet.")}</p>
      {/if}
      {#if !chat.pushOn && devices.length}<p class="hint">{t("This browser is not on the list: turn it on above if it should get notifications.")}</p>{/if}
      {#if removeErr}<div class="err" role="alert">{removeErr}</div>{/if}
    {/if}
    <h3 class="label">{t("App")}</h3>
    {#if install.canInstall}
      <p class="hint">{t("Install Tessera as an app with its own window and icon.")}</p>
      <button class="btn" onclick={() => install.ask()}>{t("Install Tessera")}</button>
    {:else if install.installed}
      <p class="status ok">{t("Installed.")}</p>
    {:else if help}
      <p class="hint"><b>{t(help.title)}</b></p>
      <ol class="hint steps">{#each help.steps as st (st)}<li>{t(st)}</li>{/each}</ol>
      {#if help.note}<p class="hint">{t(help.note)}</p>{/if}
    {:else}
      <p class="hint">{t("Your browser offers installing from its menu or address bar when this is supported.")}</p>
    {/if}
    <p class="hint">{t("Message text is shown in the notification for unencrypted rooms and, once decrypted on this device, for encrypted ones. Notifications follow your Matrix push rules.")}</p>
  {:else if tab === 'privacy'}
    <h3 class="label">{t("What others can see")}</h3>
    <div class="switches">
      <label class="switch"><span><b>{t("Send typing notifications")}</b><small>{t("People in the room see \"… is typing\" while you write.")}</small></span>
        <input type="checkbox" role="switch" checked={chat.privacy.typing} onchange={(e) => chat.setPrivacy({ typing: e.currentTarget.checked })} /></label>
      <label class="switch"><span><b>{t("Send read receipts")}</b><small>{t("People see that you have read their messages (\"Seen\"). When off, the server still clears your own unread count, and your other devices follow.")}</small></span>
        <input type="checkbox" role="switch" checked={chat.privacy.receipts} onchange={(e) => chat.setPrivacy({ receipts: e.currentTarget.checked })} /></label>
      <label class="switch"><span><b>{t("Show link previews")}</b><small>{t("Your homeserver fetches a linked page to build a small card. It sees the link (never in encrypted rooms, where no previews are made).")}</small></span>
        <input type="checkbox" role="switch" checked={chat.privacy.linkPreviews} onchange={(e) => chat.setPrivacy({ linkPreviews: e.currentTarget.checked })} /></label>
    </div>
    <h3 class="label">{t("Writing assistant")}</h3>
    <p class="hint">{t("Translate messages and reformulate your drafts with a model you choose: any OpenAI-compatible address (a local Ollama, your own server, a cloud service). Nothing is sent until you set it up, and then only the text you ask it to work on, including in encrypted rooms. The key is kept in this browser only.")}</p>
    <label class="gifkey">{t("Address")}<input type="url" autocomplete="off" spellcheck="false" value={aiPrefs.cfg.url} placeholder="https://api.example.com/v1" onchange={(e) => aiPrefs.set({ ...aiPrefs.cfg, url: e.currentTarget.value })} /></label>
    <label class="gifkey">{t("Model")}<input autocomplete="off" spellcheck="false" value={aiPrefs.cfg.model} placeholder="llama3.1" onchange={(e) => aiPrefs.set({ ...aiPrefs.cfg, model: e.currentTarget.value })} /></label>
    <label class="gifkey">{t("Key (optional for a local model)")}<input type="password" autocomplete="off" spellcheck="false" value={aiPrefs.cfg.key} placeholder="…" onchange={(e) => aiPrefs.set({ ...aiPrefs.cfg, key: e.currentTarget.value })} /></label>
    <div class="switches">
      <label class="switch"><span><b>{t("Suggest replies")}</b><small>{t("Off by default. When on, the latest messages of the room you have open are sent to your assistant when a recent message from someone else arrives or you open the room, to offer three short replies above the message box. Click a reply to send it, or the pencil to edit it first.")}</small></span>
        <input type="checkbox" role="switch" checked={aiPrefs.suggest.on} disabled={!aiPrefs.ready} onchange={(e) => aiPrefs.setSuggest({ ...aiPrefs.suggest, on: e.currentTarget.checked })} /></label>
      <label class="switch"><span><b>{t("Also in encrypted rooms")}</b><small>{t("Off by default. Encrypted rooms are private to their members: turning this on sends their messages to your assistant too.")}</small></span>
        <input type="checkbox" role="switch" checked={aiPrefs.suggest.enc} disabled={!aiPrefs.ready || !aiPrefs.suggest.on} onchange={(e) => aiPrefs.setSuggest({ ...aiPrefs.suggest, enc: e.currentTarget.checked })} /></label>
    </div>
    {#if aiPrefs.cfg.url && !chatUrl(aiPrefs.cfg.url)}<p class="hint" role="alert">{t("Use an https address (http only for this computer, such as localhost).")}</p>{/if}
    <h3 class="label">{t("GIF search")}</h3>
    <div class="switches">
      <label class="switch"><span><b>{t("Search GIFs with Giphy")}</b><small>{t("Off by default. When on, what you search for and your address go to Giphy. A GIF you pick is uploaded to your homeserver, so nobody in the room contacts Giphy.")}</small></span>
        <input type="checkbox" role="switch" checked={chat.gifPrefs.on} disabled={!chat.gifPrefs.key} onchange={(e) => chat.setGifPrefs({ on: e.currentTarget.checked, key: chat.gifPrefs.key })} /></label>
    </div>
    <label class="gifkey">{t("Your Giphy API key")}<input type="password" autocomplete="off" spellcheck="false" value={chat.gifPrefs.key} placeholder="…" onchange={(e) => chat.setGifPrefs({ on: chat.gifPrefs.on, key: e.currentTarget.value.trim() })} /></label>
    <p class="hint">{t("Get a free key at developers.giphy.com. It is kept in this browser only, and sent to Giphy in each search address.")}</p>
    <p class="hint">{#each t('Sending a message always shows that you were there. To read a single room without being seen, use {quiet} in its menu. Presence (online, away) is set from the sidebar.').split(/(\{quiet\})/) as part}{#if part === '{quiet}'}<b>{t('Read quietly')}</b>{:else}{part}{/if}{/each}</p>
  {:else if tab === 'sessions'}
    <Sessions />
    <KeyBackup />
  {:else if tab === 'about'}
    <About />
  {:else}
    <div class="me">
      <Avatar name={chat.me.name || chat.userId} size={64} round src={chat.me.avatar} presence={chat.myStatus} />
      <div><b>{chat.me.name || chat.userId}</b><div class="hint mono">{chat.userId}</div></div>
    </div>
    <input type="file" accept="image/*" hidden bind:this={photo} onchange={pickPhoto} />
    <button class="btn ghost" onclick={() => photo?.click()}>{t("Change photo")}</button>
    <form onsubmit={saveName}>
      <label class="grow">{t("Display name")}<input bind:value={name} maxlength="80" placeholder={chat.me.name} /></label>
      <button class="btn" disabled={!name.trim() || name.trim() === chat.me.name}>{t("Save")}</button>
    </form>
    {#if profileErr}<div class="err" role="alert">{profileErr}</div>{/if}
    <h3 class="label">{t("Status")}</h3>
    <div class="seg" role="radiogroup" aria-label={t("Status")}>
      {#each [['online', 'Online'], ['unavailable', 'Away'], ['offline', 'Invisible']] as [v, lb] (v)}
        <button role="radio" aria-checked={chat.myStatus === v} class:on={chat.myStatus === v} onclick={() => chat.setStatus(v as 'online')}>{t(lb)}</button>
      {/each}
    </div>
    <p class="hint">{t("Invisible shows you as offline. Presence must be enabled on your homeserver for others to see it.")}</p>
    <h3 class="label">{t("Session")}</h3>
    <button class="btn" onclick={() => { if (!outArmed) { outArmed = true; setTimeout(() => (outArmed = false), 4000) } else chat.logout() }} onblur={() => (outArmed = false)}>{outArmed ? t('Press again to sign out. Messages that are not backed up may be lost.') : t('Sign out')}</button>
    <AccountManage />
  {/if}
</Modal>

<style>
  /* Six tabs: one row when they fit, otherwise they wrap onto a second row. (Scrolling them sideways hid the last tab, About, on a phone.) */
  .tabs { display: flex; flex-wrap: wrap; gap: 2px; margin-bottom: 16px; padding: 3px; background: var(--tile); border-radius: 8px; }
  .tabs button { flex: 1 1 auto; padding: 6px 8px; border-radius: 6px; font-size: 13px; font-weight: 500; color: var(--muted); white-space: nowrap; } .tabs .on { background: var(--bg); color: var(--text); }
  .hint { color: var(--muted); font-size: 13px; }
  h3 { margin: 20px 0 8px; }
  .themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
  .theme { display: grid; gap: 6px; text-align: left; font-size: 13px; padding: 6px; border-radius: 8px; border: 2px solid transparent; } .theme.on { border-color: var(--accent); }
  .swatch { display: flex; align-items: center; justify-content: space-between; padding: 10px; border-radius: 6px; border: 1px solid var(--line); } .swatch i { width: 14px; height: 14px; border-radius: 3px; } .swatch b { font-size: 18px; }
  .row { display: flex; gap: 10px; }
  .gifkey { display: grid; gap: 6px; font-size: 13px; margin-top: 10px; } .gifkey input { font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; min-width: 0; }
  .switches { display: grid; gap: 4px; } .switch { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 12px 0; border-bottom: 1px solid var(--line); cursor: pointer; } .switch small { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; max-width: 38ch; }
  .switch input[role=switch] { appearance: none; flex: none; width: 40px; height: 24px; border-radius: 999px; background: var(--tile); box-shadow: inset 0 0 0 1px var(--line); position: relative; cursor: pointer; transition: background .15s; } .switch input[role=switch]::after { content: ''; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--muted); transition: transform .15s, background .15s; }
  .switch input[role=switch]:checked { background: var(--accent); } .switch input[role=switch]:checked::after { transform: translateX(16px); background: var(--accent-ink); } .switch input[role=switch]:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .switch input[role=switch], .switch input[role=switch]::after { transition: none; } }
  .field { display: grid; gap: 4px; margin: 10px 0 6px; font-size: 12px; color: var(--muted); } .field textarea { font: inherit; font-size: 14px; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; resize: vertical; }
  .check { display: flex; gap: 8px; align-items: center; font-size: 13px; margin: 6px 0; }
  .soundrow { align-items: center; flex-wrap: wrap; margin-top: 10px; } .soundrow .seg { flex: 1 1 200px; }
  .days { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 4px; } .day { padding: 6px 11px; border-radius: 999px; background: var(--tile); color: var(--muted); font-size: 13px; font-weight: 500; box-shadow: inset 0 0 0 1px var(--line); } .day.on { background: var(--accent); color: var(--accent-ink); box-shadow: none; }
  .times { display: flex; gap: 14px; margin: 10px 0; } .times label { display: grid; gap: 4px; font-size: 12px; color: var(--muted); } .times input { font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; }
  .me { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; } .grow { flex: 1; display: grid; gap: 4px; font-size: 12px; color: var(--muted); }
  .seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; padding: 2px; border-radius: 8px; background: var(--tile); } .seg button { padding: 6px 0; border-radius: 6px; color: var(--muted); } .seg button.on { background: var(--bg); color: var(--text); box-shadow: 0 0 0 1px var(--line); }
  .status { margin: 0; padding: 10px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; color: var(--danger); } .status.ok { color: var(--ok); } .status .mono { color: var(--muted); }
  form { display: flex; gap: 12px; align-items: end; } form .btn { white-space: nowrap; flex: none; }
  .key { padding: 14px 0; } code { display: block; word-break: break-all; margin: 10px 0 14px; padding: 12px; background: var(--tile); font-family: var(--mono); font-size: 13px; }
  .err { color: var(--danger); font-size: 13px; margin-top: 12px; }
  .kwform { display: flex; gap: 8px; } .kwform input { flex: 1; font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; } .kws { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; } .kws li { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px 2px 10px; border-radius: 14px; background: var(--tile); }
  .lang { font: inherit; color: var(--text); background: var(--tile); border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; min-width: 180px; }
  .steps { margin: 4px 0 8px; padding-left: 20px; display: grid; gap: 2px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; } .actions .btn { display: inline-flex; align-items: center; gap: 6px; }
  .incoming { margin-top: 12px; padding: 12px; border-radius: 10px; background: var(--tile); border: 1px solid var(--line); } .incoming p { margin: 0 0 6px; }
  .incoming ul { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 4px; } .incoming li { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; } .incoming li span { color: var(--muted); } .incoming li b { font-weight: 600; text-align: right; overflow-wrap: anywhere; }
  .devs { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; } .devs li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border-radius: 10px; background: var(--tile); }
  .dn { display: grid; gap: 1px; min-width: 0; } .dn b { font-weight: 600; overflow-wrap: anywhere; } .dn small { color: var(--muted); font-size: 12px; } .dn .warn { color: var(--danger); }
  .thisbrowser { margin-left: 8px; padding: 1px 7px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-size: 11px; font-weight: 600; }
  .ask { display: inline-flex; gap: 6px; } .btn.sm { padding: 4px 10px; font-size: 12px; } .btn.danger { background: var(--danger); color: var(--bg); }
  .quick { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; } .quick li { display: flex; align-items: center; gap: 6px; } .quick input { flex: 1; min-width: 0; }
</style>
