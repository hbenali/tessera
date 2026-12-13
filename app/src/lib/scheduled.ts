// Send later: the homeserver holds a message and sends it at the chosen time (delayed events, MSC4140), so it goes out
// even when no Tessera is open. SDK-free. What the server lists is untrusted: only well-formed entries are kept.
import { ROOM_ID } from './ids'

export interface Scheduled {
  id: string
  room: string
  /** When it will be sent (ms). */
  at: number
  /** The words, when they can be read: a plain message from this or another device, or one remembered here. */
  preview?: string
  encrypted: boolean
}

export const FEATURE = 'org.matrix.msc4140'
/** The server's own limit may be lower; this keeps the picker to something a person would mean. */
export const MAX_AHEAD_MS = 365 * 24 * 3600_000
export const MIN_AHEAD_MS = 10_000
const MAX_LIST = 200

/**
 * From the server's list: room messages only, soonest first. `remembered` holds the text of encrypted ones sent from here.
 * Servers differ: the list is `scheduled` or `delayed_events`, the wait `delay` or `delay_ms`, its start `running_since`
 * or `delayed_since_ts` (Synapse sends both spellings).
 */
export function parseScheduled(json: unknown, remembered: Record<string, string> = {}): Scheduled[] {
  const j = json as { scheduled?: unknown; delayed_events?: unknown } | null | undefined
  const items = Array.isArray(j?.scheduled) ? j.scheduled : j?.delayed_events
  if (!Array.isArray(items)) return []
  const out: Scheduled[] = []
  for (const v of items.slice(0, MAX_LIST)) {
    const x = v as Record<string, unknown> | null
    if (!x || typeof x !== 'object') continue
    const { delay_id: id, room_id: room, type, state_key: stateKey } = x
    const delay = x.delay ?? x.delay_ms
    const since = x.running_since ?? x.delayed_since_ts
    if (typeof id !== 'string' || !id || id.length > 200 || typeof room !== 'string' || !ROOM_ID.test(room)) continue
    if (stateKey !== undefined) continue
    if (type !== 'm.room.message' && type !== 'm.room.encrypted') continue
    if (typeof delay !== 'number' || typeof since !== 'number' || !Number.isFinite(delay) || !Number.isFinite(since) || delay < 0 || since <= 0) continue
    const content = (x.content && typeof x.content === 'object' ? x.content : {}) as Record<string, unknown>
    const own = typeof content.body === 'string' && type === 'm.room.message' ? content.body : remembered[id]
    out.push({ id, room, at: since + delay, preview: typeof own === 'string' ? own.slice(0, 500) : undefined, encrypted: type === 'm.room.encrypted' })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** How long to ask the server to wait, or why not. */
export function delayFor(at: number, now: number): { ms: number } | { error: 'past' | 'far' } {
  const ms = Math.round(at - now)
  if (!Number.isFinite(ms) || ms < MIN_AHEAD_MS) return { error: 'past' }
  if (ms > MAX_AHEAD_MS) return { error: 'far' }
  return { ms }
}

/** Keep what a text said for the ones the server can only list as ciphertext, never more than the newest few. */
export function remember(map: Record<string, string>, id: string, body: string, keep = 100): Record<string, string> {
  const next = { ...map, [id]: body.slice(0, 500) }
  const ids = Object.keys(next)
  for (const old of ids.slice(0, Math.max(0, ids.length - keep))) delete next[old]
  return next
}

/** Drop what the server no longer lists (sent or cancelled). */
export const forget = (map: Record<string, string>, live: readonly Scheduled[]): Record<string, string> =>
  Object.fromEntries(Object.entries(map).filter(([id]) => live.some((s) => s.id === id)))
