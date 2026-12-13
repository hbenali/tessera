/**
 * Tessera inside another page. Only when it is framed by exactly one of the origins this build was told about (VITE_EMBED_ORIGINS,
 * comma separated, empty by default so nothing is ever sent) does it tell the page around it who the open conversation is with, so
 * that page can offer a call. Outbound only: nothing the embedder sends is ever read, and nothing but the kind of room and a direct
 * chat's other person is sent (no names, texts or room ids).
 */
/** A group also carries its room id and name, and its other joined members (at most MAX_GROUP; more, or none, and nobody is named). */
export type Participants = { kind: 'dm' | 'group' | 'none'; partners: string[]; room?: string; title?: string }

// A room id the report may carry: no spaces, bounded.
const roomOk = (room: string) => room.length <= 255 && !/\s/.test(room)

export const MAX_GROUP = 50
const MAX_TITLE = 100

/** The origin of the page that frames this one: the browser's own answer where there is one, else the referrer (an origin only, when the embedder sets referrerpolicy="origin"). */
export function embedderOrigin(ancestor: string | undefined, referrer: string): string {
  if (ancestor) return ancestor
  try { return new URL(referrer).origin } catch { return '' }
}

/** The origins named in a comma separated setting, each reduced to its bare origin; anything that is not an http(s) URL is dropped. */
export function parseOrigins(list: string | undefined): string[] {
  const out: string[] = []
  for (const part of (list ?? '').split(',')) {
    try {
      const u = new URL(part.trim())
      if ((u.protocol === 'https:' || u.protocol === 'http:') && /^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i.test(u.hostname)) out.push(u.origin)
    } catch { /* not a URL */ }
  }
  return out
}

/** Post only from inside a frame, and only to an origin that was named for this build, exactly. */
export function shouldPost(framed: boolean, origin: string, allowed: string[]): boolean {
  return framed && origin !== '' && allowed.includes(origin)
}

// "@localpart:server", bounded: it is the one thing a direct chat reveals.
const MATRIX_ID = /^@[^\s:@]{1,255}:[^\s@]{1,255}$/ // the server part may carry a port

/** A room name for a call title: control, bidirectional and zero-width characters out, spaces collapsed, cut at MAX_TITLE characters, never ending in a space. */
export function cleanTitle(name: string | undefined): string { return cleanText(name, MAX_TITLE) }
/** The same cleaning, cut at `max` characters. */
export function cleanText(name: string | undefined, max: number): string {
  // eslint-disable-next-line no-control-regex
  const t = (name ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim()
  return [...t].slice(0, max).join('').trim()
}

/**
 * Who the open conversation is with. A direct chat gives its one other person (joined or invited) and its room id. A group gives its room id, its
 * name and its other JOINED members, so a call can be offered to them; with too many members, or none, or an odd room id, it names
 * nobody. `group` is only the joined members and the room's name.
 */
export function participants(room: string | null, isDM: boolean, self: string, members: string[], group?: { joined: string[]; title: string }): Participants {
  if (!room) return { kind: 'none', partners: [] }
  const others = members.filter((id) => id !== self)
  // Every report names its room, so the page can tell a report about the room showing from a stale one.
  if (isDM && others.length === 1 && MATRIX_ID.test(others[0]) && roomOk(room)) return { kind: 'dm', partners: [others[0]], room }
  if (!isDM && group && roomOk(room)) {
    const joined = [...new Set(group.joined.filter((id) => id !== self && MATRIX_ID.test(id)))]
    if (joined.length > 0 && joined.length <= MAX_GROUP) return { kind: 'group', partners: joined, room, title: cleanTitle(group.title) || 'Tessera' }
  }
  return { kind: 'group', partners: [] }
}

/** Posts a change to the page around this one; a repeat of the last thing sent is skipped. Returns whether anything was posted. */
export function createReporter(win: Window = window, allowed: string[] = parseOrigins(import.meta.env.VITE_EMBED_ORIGINS)): (p: Participants) => boolean {
  let last = ''
  return (p) => {
    const origin = embedderOrigin(win.location.ancestorOrigins?.[0], win.document.referrer)
    if (!shouldPost(win !== win.top, origin, allowed)) return false
    const key = JSON.stringify(p)
    if (key === last) return false
    last = key
    win.parent.postMessage({ source: 'tessera-embed', type: 'participants', kind: p.kind, partners: p.partners, ...(p.room ? { room: p.room } : {}), ...(p.title ? { title: p.title } : {}) }, origin)
    return true
  }
}
