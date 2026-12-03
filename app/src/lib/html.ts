// Safe handling of formatted text coming from outside the message box: the formatted body other Matrix clients send, and
// HTML pasted from a document, a web page or an email. No DOM needed, so it runs (and is tested) anywhere. Pure.
//
// Everything that is not on the allow-list is dropped without notice: scripts, styles, colours, fonts, embedded frames,
// forms, images inside the text, titles. Only the structure a chat message can show stays. A spoiler (a span with
// data-mx-spoiler) is kept, hidden until it is pressed; any other span is dropped and its text kept.

type Tok = { t: 'text'; v: string } | { t: 'open'; tag: string; attrs: Record<string, string>; self: boolean } | { t: 'close'; tag: string }

const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|<!--[\s\S]*?-->/g
const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr'])

function tokens(html: string): Tok[] {
  const out: Tok[] = []
  let last = 0
  TAG.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = TAG.exec(html)); ) {
    if (m.index > last) out.push({ t: 'text', v: html.slice(last, m.index) })
    last = TAG.lastIndex
    if (!m[2]) continue // a comment
    const tag = m[2].toLowerCase()
    if (m[1]) { out.push({ t: 'close', tag }); continue }
    const attrs: Record<string, string> = {}
    ATTR.lastIndex = 0
    for (let a: RegExpExecArray | null; (a = ATTR.exec(m[3])); ) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? ''
    out.push({ t: 'open', tag, attrs, self: VOID.has(tag) || /\/\s*$/.test(m[3]) })
  }
  if (last < html.length) out.push({ t: 'text', v: html.slice(last) })
  return out
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
export const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
    }
    return ENT[e.toLowerCase()] ?? all
  })
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Tags whose whole content goes with them. */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'select', 'textarea', 'template', 'noscript', 'svg', 'math', 'head', 'title', 'button', 'mx-reply', 'canvas', 'audio', 'video'])
const ALIAS: Record<string, string> = { b: 'strong', i: 'em', s: 'del', strike: 'del', h1: 'p', h2: 'p', h3: 'p', h4: 'p', h5: 'p', h6: 'p', div: 'p', center: 'p', section: 'p', article: 'p' }
const KEEP = new Set(['p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sup', 'sub', 'hr'])
const SAFE_HREF = /^(https?:|mailto:|matrix:)/i

/** A link target that cannot run script: http(s), mailto and matrix only. */
export const safeHref = (h: string | undefined): string | undefined => {
  const v = decode(h ?? '').replace(/[\u0000- ]/g, '')
  return SAFE_HREF.test(v) ? decode(h ?? '').trim() : undefined
}

/** HTML a chat message may show: the allow-listed tags with at most a link target, a start number and cell spans. */
export function sanitizeHtml(html: string, wrap = true): string {
  let out = ''
  const stack: string[] = []
  let skip = 0
  let skipTag = ''
  for (const k of tokens(html)) {
    if (skip) {
      if (k.t === 'open' && k.tag === skipTag && !k.self) skip++
      else if (k.t === 'close' && k.tag === skipTag && --skip === 0) skipTag = ''
      continue
    }
    if (k.t === 'text') { out += esc(decode(k.v)); continue }
    const tag = ALIAS[k.tag] ?? k.tag
    if (k.t === 'open' && DROP.has(k.tag)) { if (!k.self) { skip = 1; skipTag = k.tag } continue }
    // Every span is tracked, so the end of a plain span inside a spoiler cannot end the spoiler early and show the rest.
    if (tag === 'span') {
      if (k.t === 'close') {
        const i = Math.max(stack.lastIndexOf('span'), stack.lastIndexOf('#span'))
        if (i < 0) continue
        while (stack.length > i) { const top = stack.pop()!; if (top !== '#span') out += `</${top}>` }
      } else if (!k.self) {
        if ('data-mx-spoiler' in k.attrs) {
          const why = decode(k.attrs['data-mx-spoiler']).replace(/\s+/g, ' ').trim().slice(0, 100)
          out += `<span class="spoiler" role="button" tabindex="0" aria-expanded="false"${why ? ` data-reason="${esc(why)}"` : ''}>`
          stack.push('span')
        } else stack.push('#span')
      }
      continue
    }
    if (!KEEP.has(tag)) continue
    if (k.t === 'close') {
      const i = stack.lastIndexOf(tag)
      if (i < 0) continue
      while (stack.length > i) { const top = stack.pop()!; if (top !== '#span') out += `</${top}>` }
      continue
    }
    let attr = ''
    if (tag === 'a') {
      const href = safeHref(k.attrs.href)
      if (!href) continue // a link with no safe target is just its text
      attr = ` href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow"`
    } else if (tag === 'ol' && /^\d{1,6}$/.test(k.attrs.start ?? '') && +k.attrs.start !== 1) attr = ` start="${+k.attrs.start}"`
    else if (tag === 'code') {
      // A code block's language (Element and others send class="language-x"): that one class only, strictly checked.
      const lang = /(?:^|\s)language-([a-z0-9+#-]{1,20})(?:\s|$)/i.exec(decode(k.attrs.class ?? ''))?.[1]
      if (lang) attr = ` class="language-${lang.toLowerCase()}"`
    } else if (tag === 'td' || tag === 'th') for (const n of ['colspan', 'rowspan']) if (/^\d{1,2}$/.test(k.attrs[n] ?? '') && +k.attrs[n] > 1) attr += ` ${n}="${+k.attrs[n]}"`
    if (tag === 'br' || tag === 'hr') { out += `<${tag}>`; continue }
    out += `<${tag}${attr}>`
    if (!k.self) stack.push(tag)
    else out += `</${tag}>`
  }
  while (stack.length) { const top = stack.pop()!; if (top !== '#span') out += `</${top}>` }
  // Wide tables and code scroll sideways, and can be reached with the keyboard.
  if (!wrap) return out
  return out.replace(/<table>/g, '<div class="tablewrap" tabindex="0" role="region" aria-label="Table"><table>').replace(/<\/table>/g, '</table></div>').replace(/<pre>/g, '<pre tabindex="0">')
}

// ---- HTML to the message box's Markdown ---------------------------------------------------------------------------

export interface Pasted {
  /** The Markdown for the message box. */
  md: string
  /** Where the pictures in the content came from, in order. */
  images: string[]
}

interface Ctx { kind: 'ul' | 'ol'; n: number }

/** True when the pasted HTML is just text from a code editor or a terminal (fixed-width, spaces kept): leave it as plain text. */
export function looksLikeCode(html: string): boolean {
  if (/<(table|ul|ol|blockquote|img|a)\b/i.test(html)) return false
  return /font-family:[^;"]*(mono|courier|consolas|menlo)|white-space:\s*pre/i.test(html) || /<pre\b/i.test(html) && !/<(p|strong|b|em|i)\b/i.test(html)
}

/** Whether pasting this HTML gains anything over pasting its plain text. */
export function hasStructure(html: string): boolean {
  return /<(ul|ol|table|blockquote|pre|img|a|strong|b|em|i|del|s|strike|code|br|p|h[1-6])\b/i.test(html) && !looksLikeCode(html)
}

export function htmlToMarkdown(html: string): Pasted {
  const images: string[] = []
  const lists: Ctx[] = []
  let out = ''
  let inline = '' // pending text of the current block
  let pre = 0
  let quote = 0
  let skip = 0
  let skipTag = ''
  let href: string | undefined
  let linkAt = 0
  let cell: string[] | null = null
  let row: string[] | null = null
  let rows: string[][] = []
  let pendingSpan: number[] = []
  const rowspans: number[] = []
  const flush = () => {
    const text = inline.replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, '')
    inline = ''
    if (!text.trim()) return
    const prefix = quote ? '> ' : ''
    out += text.split('\n').map((l) => prefix + l).join('\n') + '\n'
  }
  const block = () => { flush(); if (out && !out.endsWith('\n\n') && !lists.length && !cell) out += '\n' }
  const text = (s: string) => {
    if (pre) { inline += s; return }
    inline += decode(s).replace(/\s+/g, ' ')
  }
  for (const k of tokens(html)) {
    if (skip) {
      if (k.t === 'open' && k.tag === skipTag && !k.self) skip++
      else if (k.t === 'close' && k.tag === skipTag && --skip === 0) skipTag = ''
      continue
    }
    if (k.t === 'text') { text(k.v); continue }
    if (k.t === 'open' && DROP.has(k.tag)) { if (!k.self) { skip = 1; skipTag = k.tag } continue }
    const tag = k.tag
    if (k.t === 'open') {
      if (tag === 'br') { inline += pre ? '\n' : cell ? '<br>' : '\n'; continue }
      if (tag === 'img') { const s = k.attrs.src; if (s && /^(https?:|data:image\/|blob:)/i.test(s.trim())) images.push(decode(s.trim())); continue }
      if (tag === 'hr') { block(); continue }
      if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'center'].includes(tag)) { if (!cell) block(); else if (inline) inline += '<br>'; continue }
      if (tag === 'ul' || tag === 'ol') { if (!lists.length) block(); else flush(); lists.push({ kind: tag, n: tag === 'ol' && /^\d+$/.test(k.attrs.start ?? '') ? +k.attrs.start - 1 : 0 }); continue }
      if (tag === 'li') {
        flush()
        const c = lists[lists.length - 1] ?? { kind: 'ul', n: 0 }
        c.n++
        out += `${'  '.repeat(Math.max(0, lists.length - 1))}${c.kind === 'ol' ? `${c.n}.` : '-'} `
        continue
      }
      if (tag === 'blockquote') { block(); quote++; continue }
      if (tag === 'pre') { block(); pre++; inline = ''; continue }
      if (tag === 'strong' || tag === 'b') { inline += '**'; continue }
      if (tag === 'em' || tag === 'i') { inline += '*'; continue }
      if (tag === 'del' || tag === 's' || tag === 'strike') { inline += '~~'; continue }
      if (tag === 'code' && !pre) { inline += '`'; continue }
      if (tag === 'a') { href = safeHref(k.attrs.href); linkAt = inline.length; continue }
      if (tag === 'table') { block(); rows = []; rowspans.length = 0; continue }
      if (tag === 'tr') { row = []; pendingSpan = []; continue }
      if (tag === 'td' || tag === 'th') {
        cell = []
        // a cell covered by an earlier row's rowspan is an empty one here
        while (rowspans[row?.length ?? 0] > 0) { rowspans[row!.length]--; row!.push('') }
        const cs = /^\d+$/.test(k.attrs.colspan ?? '') ? Math.min(+k.attrs.colspan, 20) : 1
        const rs = /^\d+$/.test(k.attrs.rowspan ?? '') ? Math.min(+k.attrs.rowspan, 50) : 1
        pendingSpan.push(cs, rs)
        inline = ''
        continue
      }
      continue
    }
    // closing tags
    if (tag === 'p' || tag === 'div' || /^h[1-6]$/.test(tag) || tag === 'section' || tag === 'article' || tag === 'center') { if (!cell) block(); continue }
    if (tag === 'li') {
      // an item's own text goes on the line the bullet opened
      const t = inline.replace(/^\s+|\s+$/g, '')
      inline = ''
      if (cell) { cell.push(t); continue }
      out += t + '\n'
      continue
    }
    if (tag === 'ul' || tag === 'ol') { flush(); lists.pop(); if (!lists.length && out && !out.endsWith('\n\n')) out += '\n'; continue }
    if (tag === 'blockquote') { flush(); quote = Math.max(0, quote - 1); if (!quote && out && !out.endsWith('\n\n')) out += '\n'; continue }
    if (tag === 'pre') {
      const code = inline.replace(/^\n+|\n+$/g, '')
      inline = ''
      pre = Math.max(0, pre - 1)
      out += `\`\`\`\n${code}\n\`\`\`\n\n`
      continue
    }
    if (tag === 'strong' || tag === 'b') { inline += '**'; continue }
    if (tag === 'em' || tag === 'i') { inline += '*'; continue }
    if (tag === 'del' || tag === 's' || tag === 'strike') { inline += '~~'; continue }
    if (tag === 'code' && !pre) { inline += '`'; continue }
    if (tag === 'a') {
      if (href) {
        const label = inline.slice(linkAt).trim()
        inline = inline.slice(0, linkAt) + (!label || label === href ? href : `[${label}](${href})`)
      }
      href = undefined
      continue
    }
    if (tag === 'td' || tag === 'th') {
      const [cs, rs] = pendingSpan.splice(0, 2)
      const t = (cell && cell.length ? cell.join('<br>') + (inline.trim() ? '<br>' : '') : '') + inline.replace(/^\s+|\s+$/g, '').replace(/\n/g, '<br>')
      cell = null
      inline = ''
      const at = row!.length
      row!.push(t.replace(/\\/g, '\\\\').replace(/\|/g, '\\|'))
      for (let i = 1; i < cs; i++) row!.push('')
      if (rs > 1) for (let i = 0; i < cs; i++) rowspans[at + i] = rs - 1
      continue
    }
    if (tag === 'tr') { if (row && row.length) rows.push(row); row = null; continue }
    if (tag === 'table') {
      const width = Math.max(0, ...rows.map((r) => r.length))
      if (width) {
        const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`
        out += `${line(rows[0])}\n| ${Array.from({ length: width }, () => '---').join(' | ')} |\n${rows.slice(1).map(line).join('\n')}${rows.length > 1 ? '\n' : ''}\n`
      }
      rows = []
      continue
    }
  }
  flush()
  return { md: out.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, ''), images }
}
