import { MENTION_ID, type MentionPill } from './mentions'
import { tone } from './ui.svelte'
import { htmlToMarkdown, sanitizeHtml } from './html'

/** Tiny, dependency-free renderer for the Markdown subset chat needs. Escapes first, so output is safe for {@html}. */
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface RenderOptions {
  /** Display name for a Matrix user id, if known. */
  name?: (id: string) => string | undefined
  me?: string
  /** People mentioned by name rather than by id (messages from other clients). */
  pills?: MentionPill[]
}


const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The pill for one person. The dot is the colour of their avatar tile; click or Enter opens their card (wired by the timeline). */
const pill = (id: string, label: string, me?: string) =>
  `<span class="mention${id === me ? ' me' : ''}" data-user="${id}" role="button" tabindex="0" aria-haspopup="dialog" title="${id}"><i style="background:var(--t${tone(label)})"></i>@${label.replace(/^@/, '')}</span>`

export function render(src: string, opts: RenderOptions = {}): string {
  const blocks: string[] = []
  // Fenced code first so its contents are not touched by inline rules.
  let s = esc(src.replace(/\u0000/g, '')).replace(/```([\w+#-]{1,20})?\n?([\s\S]*?)```/g, (_, lang: string | undefined, code: string) => {
    blocks.push(`<pre tabindex="0"><code${lang ? ` class="language-${lang.toLowerCase()}"` : ''}>${code.replace(/\n$/, '')}</code></pre>`)
    return `\u0000${blocks.length - 1}\u0000`
  })
  s = s
    .replace(/`([^`\n]+)`/g, (_, code) => {
      blocks.push(`<code>${code}</code>`)
      return `\u0000${blocks.length - 1}\u0000`
    })
    .replace(MENTION_ID, (_, pre, id) => {
      blocks.push(pill(id, esc(opts.name?.(id) ?? id), opts.me))
      return `${pre}\u0000${blocks.length - 1}\u0000`
    })
  // A person named in the text (the form other clients send): the name, with or without "@", at a word edge.
  for (const p of opts.pills ?? []) {
    const label = esc(p.label)
    s = s.replace(new RegExp(`(^|[^\\p{L}\\p{N}_@])@?${escapeRe(label)}(?![\\p{L}\\p{N}_])`, 'gu'), (_, pre: string) => {
      blocks.push(pill(p.id, label, opts.me))
      return `${pre}\u0000${blocks.length - 1}\u0000`
    })
  }
  s = s
    // [text](https://link): kept out of the later passes so the address is not linked a second time.
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
      blocks.push(`<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`)
      return `\u0000${blocks.length - 1}\u0000`
    })
    // "* item" is a list item, not emphasis.
    .replace(/^(\s*)\* /gm, '$1- ')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer nofollow">$1</a>')
  return blockify(s).replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[+i])
}

const BULLET = /^(\s*)([-+•]|\d{1,6}[.)]) +(.*)$/
const ROW = /^\s*\|.*\|\s*$/
const SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

const cells = (line: string): string[] => {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|').replace(/&lt;br&gt;/gi, '<br>'))
}

/** Lists, tables and quotes, over text that is already escaped. Block output carries its own line breaks, so no "\n" is added around it. */
function blockify(s: string): string {
  const lines = s.split('\n')
  const out: string[] = []
  let i = 0
  let lastBlock = false
  const push = (html: string, block: boolean) => {
    // a block ends its line: the break after it is not shown again as an empty line
    // a blank line next to a block is only the gap between them, not a line of its own
    if (block) while (out.length && (out[out.length - 1] === '' || out[out.length - 1] === '\n')) out.pop()
    else if (lastBlock && html === '') return
    out.push(block ? html : (out.length && !lastBlock ? '\n' : '') + html)
    lastBlock = block
  }
  while (i < lines.length) {
    const line = lines[i]
    if (ROW.test(line) && i + 1 < lines.length && SEP.test(lines[i + 1])) {
      const head = cells(line)
      const body: string[][] = []
      i += 2
      while (i < lines.length && ROW.test(lines[i])) body.push(cells(lines[i++]))
      const w = head.length
      const tr = (r: string[], tag: string) => `<tr>${Array.from({ length: w }, (_, c) => `<${tag}>${r[c] ?? ''}</${tag}>`).join('')}</tr>`
      push(`<div class="tablewrap" tabindex="0" role="region" aria-label="Table"><table><thead>${tr(head, 'th')}</thead><tbody>${body.map((r) => tr(r, 'td')).join('')}</tbody></table></div>`, true)
      continue
    }
    if (BULLET.test(line)) {
      const items: { depth: number; ordered: boolean; start: number; html: string }[] = []
      while (i < lines.length && BULLET.test(lines[i])) {
        const m = BULLET.exec(lines[i++])!
        items.push({ depth: Math.floor(m[1].replace(/\t/g, '  ').length / 2), ordered: /\d/.test(m[2]), start: parseInt(m[2], 10), html: m[3] })
      }
      push(list(items), true)
      continue
    }
    if (/^&gt; ?/.test(line)) {
      const q: string[] = []
      while (i < lines.length && /^&gt; ?/.test(lines[i])) q.push(lines[i++].replace(/^&gt; ?/, ''))
      push(`<blockquote>${q.join('\n')}</blockquote>`, true)
      continue
    }
    push(line, false)
    i++
  }
  return out.join('')
}

function list(items: { depth: number; ordered: boolean; start: number; html: string }[]): string {
  const base = items[0].depth
  let html = ''
  const open: ('ul' | 'ol')[] = []
  let depth = base - 1
  for (const it of items) {
    const d = Math.max(base, Math.min(it.depth, depth + 1))
    const kind = it.ordered ? 'ol' : 'ul'
    while (depth > d) { html += `</li></${open.pop()}>`; depth-- }
    if (depth === d) {
      if (open[open.length - 1] !== kind) { html += `</li></${open.pop()}><${kind}>`; open.push(kind) }
      else html += '</li>'
    } else { open.push(kind); depth = d; html += `<${kind}${it.ordered && it.start !== 1 ? ` start="${it.start}"` : ''}>` }
    html += `<li>${it.html}`
  }
  while (open.length) html += `</li></${open.pop()}>`
  return html
}

/** A message as one plain line of text, for the room list, notifications and search: the markers are gone, the words stay. */
export function plainMarkdown(body: string): string {
  return body
    .replace(/```(?:\w+)?\n?([\s\S]*?)```/g, '$1')
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, r: string) => r.split('|').map((c) => c.trim()).filter(Boolean).join(' '))
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/^\s*(?:[-+•*]|\d{1,6}[.)]) +/gm, '')
    .replace(/^> ?/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\s*\n\s*/g, ' ')
    .trim()
}

/** Marks a message this app wrote: its Markdown body is the source, so it is shown from the body (with mention pills). */
export const MD_MARK = 'dev.tessera.markdown'

/**
 * The formatted body other Matrix clients read, for a Markdown body that has formatting in it; undefined for plain text.
 * Line breaks become <br> (outside code), since other clients do not keep newlines in HTML.
 */
export function formattedBody(body: string): string | undefined {
  const html = sanitizeHtml(render(body))
  if (!/<(strong|em|del|code|pre|blockquote|ul|ol|table|a )/.test(html)) return undefined
  return html
    .split(/(<pre[\s\S]*?<\/pre>)/)
    .map((part, i) => (i % 2 ? part : part.replace(/\n/g, '<br>')))
    .join('')
}

/** What to put in a message's content so other clients show the formatting. */
export function richContent(body: string): Record<string, unknown> {
  const formatted = formattedBody(body)
  return formatted ? { format: 'org.matrix.custom.html', formatted_body: formatted, [MD_MARK]: true } : {}
}

/**
 * A spoiler message (/spoiler): the text, with its formatting, hidden behind a spoiler in the formatted body. The plain
 * body that apps without spoilers, notifications and the room list show does not carry the text.
 */
export function spoilerContent(text: string): Record<string, unknown> {
  return {
    msgtype: 'm.text',
    body: '[Spoiler]',
    format: 'org.matrix.custom.html',
    formatted_body: `<span data-mx-spoiler>${sanitizeHtml(render(text), false).replace(/\n/g, '<br>')}</span>`,
    // What was typed, so the message can be edited as written. It says nothing the formatted body does not already say.
    [SPOILER_MARK]: text,
  }
}
export const SPOILER_MARK = 'ovh.hbenali.tessera.spoiler'

/**
 * The text to edit for a message that is one whole spoiler (with no reason), or undefined. What Tessera typed is used
 * when it matches what the message shows; otherwise the shown spoiler is read back into markdown.
 */
export function spoilerSource(content: Record<string, unknown> | undefined): string | undefined {
  const html = content?.format === 'org.matrix.custom.html' && typeof content.formatted_body === 'string' ? content.formatted_body : ''
  const m = /^<span data-mx-spoiler>([\s\S]*)<\/span>$/.exec(html.trim())
  if (!m || /data-mx-spoiler|<\/span>/.test(m[1])) return undefined
  const typed = content?.[SPOILER_MARK]
  if (typeof typed === 'string' && typed.length <= 65_536 && spoilerContent(typed).formatted_body === html) return typed
  return htmlToMarkdown(m[1]).md
}

/** The safe HTML of a message another app sent with formatting, or undefined to show it from its plain body. */
export function foreignHtml(content: Record<string, unknown> | undefined): string | undefined {
  if (!content || content[MD_MARK] || content.format !== 'org.matrix.custom.html' || typeof content.formatted_body !== 'string') return undefined
  const html = sanitizeHtml(content.formatted_body)
  return html.trim() ? html : undefined
}
