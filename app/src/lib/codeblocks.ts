// Code blocks in a message: colour (see syntax.ts) and a Copy button. Built from text nodes only, so nothing in a
// message can become markup. The block is wrapped once; the button sits over its corner and shows on hover or focus
// (always on a touch screen), so it never changes the message's height.
import { languageOf, syntax } from './syntax'
import { t } from './i18n.svelte'

function decorate(root: HTMLElement) {
  for (const code of root.querySelectorAll<HTMLElement>('pre > code')) {
    const pre = code.parentElement as HTMLElement
    if (pre.parentElement?.classList.contains('codewrap')) continue
    const text = code.textContent ?? ''
    const toks = syntax(text, languageOf(code.getAttribute('class')))
    if (toks.some((x) => x.k)) {
      code.replaceChildren(...toks.map((x) => {
        if (!x.k) return document.createTextNode(x.v)
        const s = document.createElement('span')
        s.className = `tok-${x.k}`
        s.textContent = x.v
        return s
      }))
    }
    const wrap = document.createElement('div')
    wrap.className = 'codewrap'
    pre.replaceWith(wrap)
    wrap.append(pre)
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'copycode'
    b.textContent = t('Copy')
    b.setAttribute('aria-label', t('Copy code'))
    b.addEventListener('click', (e) => {
      e.stopPropagation()
      navigator.clipboard.writeText(text).then(() => {
        b.textContent = t('Copied')
        setTimeout(() => { b.textContent = t('Copy') }, 1500)
      }, () => {})
    })
    wrap.append(b)
  }
}

/** Svelte action for a message's text. */
export function codeblocks(node: HTMLElement) {
  decorate(node)
  // {@html} can replace the content without remounting the element (an edit): decorate the new blocks too.
  const mo = new MutationObserver(() => decorate(node))
  mo.observe(node, { childList: true, subtree: true })
  return { destroy: () => mo.disconnect() }
}
