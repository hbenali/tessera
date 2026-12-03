// matrix: links (MSC2312): matrix:r/alias:server, matrix:roomid/!id:server[/e/$event], matrix:u/user:server. SDK-free.
export type MatrixLink =
  | { kind: 'room'; ref: string; event?: string; via: string[] }
  | { kind: 'user'; id: string }

const SERVER = /^[a-z0-9.\-]+(:\d{1,5})?$/i
const LOCAL = /^[^\s:@!#$?&/\\<>"'`]{1,200}$/
const USERNAME = /^[a-z0-9._=\-/+]{1,200}$/i
const EVENT = /^[A-Za-z0-9_\-+/=]{1,100}$/

/** Parse a matrix: or web+matrix: link. Anything that is not a well-formed reference to a room, an event or a person is refused. */
export function parseMatrixUri(input: string): MatrixLink | null {
  const m = /^(?:web\+matrix|matrix):(?:\/\/[^/]*\/)?([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(input.trim())
  if (!m || input.length > 600) return null
  const parts = m[1].split('/').map((p) => { try { return decodeURIComponent(p) } catch { return '\0' } })
  if (parts.some((p) => p === '\0')) return null
  const [kind, name, sub, ev] = parts
  const split = (s: string, sigil: string, local: RegExp) => {
    const i = s.indexOf(':') // the local part never contains one, the server name may (a port)
    const l = s.slice(0, i)
    const server = s.slice(i + 1)
    return i > 0 && local.test(l) && SERVER.test(server) ? sigil + l + ':' + server : null
  }
  if (kind === 'u' && name && parts.length === 2) {
    const id = split(name, '@', USERNAME)
    return id ? { kind: 'user', id } : null
  }
  if ((kind === 'r' || kind === 'roomid') && name) {
    const ref = split(name, kind === 'r' ? '#' : '!', LOCAL)
    if (!ref) return null
    let event: string | undefined
    if (parts.length > 2) {
      if (sub !== 'e' || !ev || parts.length !== 4 || !EVENT.test(ev)) return null
      event = '$' + ev
    }
    const via = readVia(m[2])
    return { kind: 'room', ref, event, via }
  }
  return null
}

const readVia = (query: string | undefined): string[] => new URLSearchParams(query ?? '').getAll('via').filter((v) => SERVER.test(v)).slice(0, 8)

/** "!opaque:server", or a room id of room version 12 and later, which has no server part. */
const V12_ROOM = /^![A-Za-z0-9_\-+/=]{20,100}$/

/** One sigilled id as matrix.to writes it: "#alias:server", "!id:server", "@user:server". */
function sigilled(s: string): string | null {
  const sigil = s[0]
  if (sigil === '!' && V12_ROOM.test(s)) return s
  const i = s.indexOf(':')
  if (i < 2) return null
  const local = s.slice(1, i)
  const server = s.slice(i + 1)
  const ok = sigil === '@' ? USERNAME.test(local) : sigil === '#' || sigil === '!' ? LOCAL.test(local) : false
  return ok && SERVER.test(server) ? s : null
}

/**
 * The fragment of a matrix.to link: "#/#alias:server", "#/!id:server/$event?via=a.org", "#/@user:server". Tessera reads the
 * same fragment in its own address, so swapping the host of a matrix.to link for Tessera's opens it here.
 */
export function parseMatrixToHash(hash: string): MatrixLink | null {
  if (hash.length > 600) return null
  const m = /^#\/([^?]*)(?:\?(.*))?$/.exec(hash.trim())
  if (!m) return null
  const parts = m[1].split('/').filter((p, i, all) => p !== '' || i < all.length - 1).map((p) => { try { return decodeURIComponent(p) } catch { return '\0' } })
  if (!parts.length || parts.some((p) => p === '\0' || !p)) return null
  const id = sigilled(parts[0])
  if (!id) return null
  if (id.startsWith('@')) return parts.length === 1 ? { kind: 'user', id } : null
  if (parts.length > 2) return null
  let event: string | undefined
  if (parts.length === 2) {
    if (!/^\$[A-Za-z0-9_\-+/=]{1,100}(:[a-z0-9.\-]+(:\d{1,5})?)?$/i.test(parts[1])) return null
    event = parts[1]
  }
  return { kind: 'room', ref: id, event, via: readVia(m[2]) }
}

/** A https://matrix.to/#/… link (the form Element and most apps share). */
export function parseMatrixTo(input: string): MatrixLink | null {
  if (input.length > 600) return null
  let u: URL
  try { u = new URL(input.trim()) } catch { return null }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.hostname.toLowerCase() !== 'matrix.to' || u.username || u.password) return null
  return parseMatrixToHash(u.hash)
}

/** Any way a person can hand Tessera a room, a message or a person: matrix:, web+matrix:, matrix.to, or a bare id. */
export function parseMatrixLink(input: string): MatrixLink | null {
  const s = input.trim()
  if (/^(web\+)?matrix:/i.test(s)) return parseMatrixUri(s)
  if (/^https?:/i.test(s)) return parseMatrixTo(s)
  if (/^[#!@]/.test(s) && !/[/?\s]/.test(s)) return parseMatrixToHash('#/' + encodeURIComponent(s))
  return null
}
