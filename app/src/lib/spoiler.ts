// Spoilers in a message (see sanitizeHtml): hidden until pressed, with the keyboard too. Which messages were revealed is
// remembered for the session, so a row that is drawn again (scrolling, reopening the room) stays as it was left.
import { t } from './i18n.svelte'

const revealed = new Set<string>()

function show(el: HTMLElement, on: boolean) {
  el.classList.toggle('shown', on)
  el.setAttribute('aria-expanded', String(on))
  // While hidden, a screen reader hears that there is a spoiler, not the text behind it.
  if (on) el.removeAttribute('aria-label')
  else el.setAttribute('aria-label', el.dataset.reason ? t('Spoiler: {reason}. Press to show', { reason: el.dataset.reason }) : t('Spoiler. Press to show'))
}

/** Svelte action for a message's text: wires its spoilers. `id` is the message id. */
export function spoilers(node: HTMLElement, id: string) {
  let key = id
  const all = () => node.querySelectorAll<HTMLElement>('.spoiler')
  const sync = () => { for (const el of all()) show(el, revealed.has(key)) }
  const toggle = (el: HTMLElement) => {
    const on = !el.classList.contains('shown')
    show(el, on)
    // Showing one shows the message's others too only when they are all shown: remember the message once every one is.
    if ([...all()].every((s) => s.classList.contains('shown'))) revealed.add(key)
    else revealed.delete(key)
  }
  const click = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.spoiler')
    if (!el || !node.contains(el)) return
    // A link or a mention inside a hidden spoiler is not followed: the press shows the spoiler.
    if (!el.classList.contains('shown') || e.target === el) { e.preventDefault(); e.stopPropagation(); toggle(el) }
  }
  const key_ = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const el = e.target as HTMLElement
    if (!el.classList?.contains('spoiler')) return
    e.preventDefault()
    e.stopPropagation()
    toggle(el)
  }
  sync()
  // {@html} can replace the content without remounting the element (an edit): follow it.
  const mo = new MutationObserver(() => sync())
  mo.observe(node, { childList: true, subtree: true })
  node.addEventListener('click', click, true)
  node.addEventListener('keydown', key_, true)
  return {
    update(next: string) { key = next; sync() },
    destroy() { mo.disconnect(); node.removeEventListener('click', click, true); node.removeEventListener('keydown', key_, true) },
  }
}
