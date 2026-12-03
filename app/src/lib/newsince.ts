// "New messages" on opening a room: which message is the first I have not read, and how many there are. SDK-free: the
// caller gives the loaded timeline in order. Only messages from others count (not mine, edits, reactions, state, or
// replies inside a thread). Sending a message means having read up to it, so my last message moves the line too.

export interface Ev {
  id: string
  sender: string
  type: string
  ts: number
  /** An edit (m.replace) of another message. */
  replace?: boolean
  /** A reply inside a thread (shown in the thread, not the room). */
  thread?: boolean
}

export interface NewSince {
  /** The first unread message. */
  first: string
  count: number
  /** Where I had read is not loaded: there may be more than `count`. */
  more: boolean
  /** When the last message I had read was sent. */
  since?: number
}

const COUNTED = new Set(['m.room.message', 'm.room.encrypted', 'm.sticker', 'm.poll.start', 'org.matrix.msc3381.poll.start'])

export function newSince(events: readonly Ev[], readId: string | null | undefined, me: string): NewSince | null {
  const read = readId ? events.findIndex((e) => e.id === readId) : -1
  let mine = -1
  for (let i = events.length - 1; i >= 0; i--) if (events[i].sender === me && COUNTED.has(events[i].type) && !events[i].replace && !events[i].thread) { mine = i; break }
  const from = Math.max(read, mine)
  const after = events.slice(from + 1).filter((e) => e.sender !== me && COUNTED.has(e.type) && !e.replace && !e.thread)
  if (!after.length) return null
  return { first: after[0].id, count: after.length, more: from < 0, since: from >= 0 ? events[from].ts : undefined }
}
