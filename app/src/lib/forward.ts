import { MD_MARK, formattedBody } from './markdown'
import { sanitizeHtml } from './html'

// What may be copied into another room when forwarding a message. SDK-free.
export type Forward = { content: Record<string, unknown> } | { error: string }

const stripReply = (body: string): string => {
  if (!body.startsWith('> ')) return body
  const lines = body.split('\n')
  let i = 0
  while (i < lines.length && (lines[i].startsWith('> ') || lines[i] === '>')) i++
  while (i < lines.length && lines[i] === '') i++
  return lines.slice(i).join('\n')
}

/**
 * Copy a message for another room. Replies, threads, edit markers and mentions stay behind (a copied mention would notify
 * people about a message that was never meant for them). An encrypted attachment carries its decryption key in the event, so
 * it must never be put in a room that is not encrypted: the homeserver would be handed the key to a file it already stores.
 */
export function forwardContent(src: Record<string, unknown>, targetEncrypted: boolean): Forward {
  if (src.file && !targetEncrypted) return { error: 'This file is encrypted. It cannot be forwarded into a room that is not encrypted, because that would give the server the key to it.' }
  const content: Record<string, unknown> = { ...src }
  for (const k of ['m.relates_to', 'm.new_content', 'm.mentions', 'formatted_body', 'format']) delete content[k]
  if (typeof content.body === 'string') content.body = stripReply(content.body)
  return { content }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const TEXT = new Set(['m.text', 'm.notice', 'm.emote'])

/**
 * What to send to share a message with another conversation: the formatting and the attachments are kept, with "Shared from
 * <author>" above, and nothing says which conversation it came from. A text message carries the line itself; a picture or a file
 * cannot, so the line goes first as a message of its own. Replies, threads and mentions stay behind, as for forwarding.
 */
export function shareContent(src: Record<string, unknown>, targetEncrypted: boolean, author: string): { contents: Record<string, unknown>[] } | { error: string } {
  const f = forwardContent(src, targetEncrypted)
  if ('error' in f) return f
  const c = f.content
  const line = `Shared from ${author}`
  if (!TEXT.has(String(c.msgtype)) || typeof c.body !== 'string') return { contents: [{ msgtype: 'm.text', body: line }, c] }
  const out: Record<string, unknown> = { ...c, msgtype: 'm.text' }
  const body = `*${line.replace(/[*\n]/g, '')}*\n${c.body}`
  out.body = body
  if (src[MD_MARK]) {
    const fb = formattedBody(body)
    if (fb) Object.assign(out, { format: 'org.matrix.custom.html', formatted_body: fb, [MD_MARK]: true })
  } else if (src.format === 'org.matrix.custom.html' && typeof src.formatted_body === 'string') {
    Object.assign(out, { format: 'org.matrix.custom.html', formatted_body: `<p><em>${esc(line)}</em></p>${sanitizeHtml(src.formatted_body)}` })
  }
  return { contents: [out] }
}
