import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { install } from './lib/install.svelte'
import { SHARE_KEY, readShare, readShareFiles, withoutShare } from './lib/share'
import { keepLink, keptLink, linkFromHash, readShortcut, withoutShortcut } from './lib/shortcuts'
import { ui } from './lib/ui.svelte'

install.listen()

// Opened from another app's share sheet: keep the text (it survives signing in) and clean the address.
{
  const shared = readShare(location.search)
  const nFiles = readShareFiles(location.search)
  if (nFiles) try { sessionStorage.setItem('tessera.share.files', String(nFiles)) } catch { /* kept in memory below */ }
  ui.sharedFiles = nFiles || Number((() => { try { return sessionStorage.getItem('tessera.share.files') } catch { return 0 } })() ?? 0) || 0
  if (shared || nFiles) {
    if (shared) try { sessionStorage.setItem(SHARE_KEY, shared) } catch { /* private mode: it is kept in memory below */ }
    history.replaceState(null, '', withoutShare(location.href))
  }
  try { ui.shared = shared ?? sessionStorage.getItem(SHARE_KEY) } catch { ui.shared = shared ?? null }
  // Opened from an app shortcut (long-press the icon) or a link that names a screen.
  const sc = readShortcut(location.search)
  if (sc.action || sc.view || sc.matrix) { ui.pending = sc; history.replaceState(null, '', withoutShortcut(location.href)) }
  // Opened as a matrix.to link with Tessera's address in place of matrix.to (https://tessera.example/#/#room:server).
  const hashLink = linkFromHash(location.hash)
  if (hashLink) { ui.pending = { ...ui.pending, matrix: hashLink }; history.replaceState(null, '', location.pathname + location.search) }
  // A link waits through signing in, single sign-on's round trip included, until the app can open it.
  if (ui.pending?.matrix) keepLink(ui.pending.matrix)
  else { const kept = keptLink(); if (kept) ui.pending = { ...ui.pending, matrix: kept } }
}

// Already open when a shortcut or share is used: the installed app is focused instead of reloaded, and told what to show.
type LaunchQueue = { setConsumer(f: (p: { targetURL?: string }) => void): void }
;(window as unknown as { launchQueue?: LaunchQueue }).launchQueue?.setConsumer(({ targetURL }) => {
  if (!targetURL) return
  const target = new URL(targetURL)
  const q = target.search
  const sc = readShortcut(q)
  const hashLink = linkFromHash(target.hash)
  if (hashLink) sc.matrix = hashLink
  if (sc.action || sc.view || sc.matrix) ui.pending = sc
  const text = readShare(q)
  if (text) { try { sessionStorage.setItem(SHARE_KEY, text) } catch { /* kept in memory */ } ui.shared = text }
})

const app = mount(App, {
  target: document.getElementById('app')!,
})

// The page is now Tessera's own: take the static first-paint splash down.
document.getElementById('splash')?.remove()

export default app

// Offline shell for the installed app; skipped in dev so HMR is never cached.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () =>
    navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((reg) => {
      // once installed and online, have the worker keep the big files too, so a cold start works offline
      if (navigator.onLine) setTimeout(() => reg.active?.postMessage({ type: 'warm' }), 3000)
    }).catch(() => {}),
  )
}

// Handy for debugging in the browser console; stripped from production builds.
if (import.meta.env.DEV) {
  import('./lib/matrix.svelte').then(({ chat }) => ((window as unknown as { __chat: typeof chat }).__chat = chat))
}
