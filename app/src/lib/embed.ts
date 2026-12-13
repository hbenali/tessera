/**
 * Tessera inside another page. Only when it is framed by exactly one of the origins this build was told about (VITE_EMBED_ORIGINS,
 * comma separated, empty by default so nothing is ever sent) does it tell the page around it who the open conversation is with, so
 * that page can offer a call. Outbound only: nothing the embedder sends is ever read, and nothing but the kind of room and a direct
 * chat's other person is sent (no names, texts or room ids).
 */
export type Participants = { kind: 'dm' | 'group' | 'none'; partners: string[] }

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

/** Who the open conversation is with. A direct chat gives its one other person; any other room, or a direct chat that is not one-to-one, is a group and gives nobody. */
export function participants(room: string | null, isDM: boolean, self: string, members: string[]): Participants {
  if (!room) return { kind: 'none', partners: [] }
  const others = members.filter((id) => id !== self)
  if (isDM && others.length === 1 && MATRIX_ID.test(others[0])) return { kind: 'dm', partners: [others[0]] }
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
    win.parent.postMessage({ source: 'tessera-embed', type: 'participants', kind: p.kind, partners: p.partners }, origin)
    return true
  }
}
