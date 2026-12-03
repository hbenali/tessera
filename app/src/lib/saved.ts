// Saved messages: a private list of messages you want to find again, kept in your account data so it follows you
// between devices. Only the room and event ids are stored, never any text: account data is not end-to-end encrypted,
// and the messages may be. SDK-free and pure.

export interface Saved {
  room: string
  event: string
  /** When it was saved (ms). */
  at: number
}

export const SAVED_TYPE = 'ovh.hbenali.tessera.saved'
export const MAX_SAVED = 500

const ROOM_ID = /^![^\s:]{1,255}:[^\s]{1,255}$/
const EVENT_ID = /^\$[^\s]{1,255}$/

/** From the account data: well-formed entries only, newest first, no repeats, at most 500. */
export function parseSaved(content: unknown): Saved[] {
  const items = (content as { items?: unknown } | null | undefined)?.items
  if (!Array.isArray(items)) return []
  const out: Saved[] = []
  const seen = new Set<string>()
  for (const v of items) {
    if (!v || typeof v !== 'object') continue
    const { room, event, at } = v as Record<string, unknown>
    if (typeof room !== 'string' || typeof event !== 'string' || !ROOM_ID.test(room) || !EVENT_ID.test(event) || seen.has(event)) continue
    seen.add(event)
    out.push({ room, event, at: typeof at === 'number' && Number.isFinite(at) ? at : 0 })
  }
  return out.sort((a, b) => b.at - a.at).slice(0, MAX_SAVED)
}

/** The list with this message saved (moved to the top if it already was), or taken out. */
export function toggleSaved(list: readonly Saved[], room: string, event: string, on: boolean, now = Date.now()): Saved[] {
  const rest = list.filter((s) => s.event !== event)
  return (on ? [{ room, event, at: now }, ...rest] : rest).slice(0, MAX_SAVED)
}
