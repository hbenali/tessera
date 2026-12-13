// The rooms of a space as the server's /hierarchy answer describes them, laid out as an indented list. SDK-free.
import { ROOM_ID } from './ids'
import { cleanText } from './embed'

export interface TreeRow {
  id: string
  name: string
  topic?: string
  members: number
  avatar?: string
  isSpace: boolean
  depth: number
  suggested: boolean
  /** Servers to join through: the parent's m.space.child list, then the room id's own server when it has one. */
  via: string[]
  join: 'public' | 'knock' | 'invite'
  mine: boolean
}

interface Raw { room_id?: unknown; name?: unknown; topic?: unknown; num_joined_members?: unknown; avatar_url?: unknown; room_type?: unknown; join_rule?: unknown; canonical_alias?: unknown; children_state?: unknown }
interface Child { type?: unknown; state_key?: unknown; content?: unknown; origin_server_ts?: unknown }

export const MAX_ROWS = 300
export const MAX_DEPTH = 4
// names and topics come from other servers: control, bidirectional and zero-width characters out
const str = (v: unknown, n: number): string => (typeof v === 'string' ? cleanText(v.slice(0, n * 4), n) : '')

/** A child link counts only when it names a room and has a `via` (an empty or missing one means it was removed). */
function links(raw: Raw): { id: string; via: string[]; suggested: boolean; order: string; ts: number }[] {
  const cs = Array.isArray(raw.children_state) ? (raw.children_state as Child[]).slice(0, 500) : []
  const out: { id: string; via: string[]; suggested: boolean; order: string; ts: number }[] = []
  for (const c of cs) {
    if (!c || c.type !== 'm.space.child' || typeof c.state_key !== 'string' || !ROOM_ID.test(c.state_key)) continue
    const content = (c.content ?? {}) as { via?: unknown; suggested?: unknown; order?: unknown }
    const via = Array.isArray(content.via) ? content.via.filter((v): v is string => typeof v === 'string' && /^[a-z0-9.\-:[\]]{1,255}$/i.test(v)).slice(0, 5) : []
    if (!via.length) continue
    const order = typeof content.order === 'string' && /^[\x20-\x7e]{1,50}$/.test(content.order) ? content.order : ''
    const own = /^![^:\s]+:([a-z0-9.\-:[\]]{1,255})$/i.exec(c.state_key)?.[1]
    if (own && !via.includes(own)) via.push(own)
    out.push({ id: c.state_key, via, suggested: content.suggested === true, order, ts: typeof c.origin_server_ts === 'number' ? c.origin_server_ts : 0 })
  }
  // MSC1772: children with a valid `order` first by it, then the rest by age, then by id
  return out.sort((a, b) => (a.order && b.order ? (a.order < b.order ? -1 : a.order > b.order ? 1 : 0) : a.order ? -1 : b.order ? 1 : 0) || a.ts - b.ts || (a.id < b.id ? -1 : 1))
}

/**
 * Depth-first rows below `root`, each room once (a room in two subspaces, or a loop, shows at its first place), bounded in
 * depth and count. The root itself is not a row. `mine` is the set of rooms I am in.
 */
export function buildTree(rooms: unknown, root: string, mine: Set<string>): TreeRow[] {
  const list = (Array.isArray(rooms) ? rooms : []).slice(0, 1000) as Raw[]
  const byId = new Map<string, Raw>()
  for (const r of list) if (r && typeof r.room_id === 'string' && ROOM_ID.test(r.room_id)) byId.set(r.room_id, r)
  const out: TreeRow[] = []
  const seen = new Set<string>([root])
  const walk = (parent: string, depth: number) => {
    const p = byId.get(parent)
    if (!p || depth > MAX_DEPTH) return
    for (const l of links(p)) {
      if (out.length >= MAX_ROWS) return
      const r = byId.get(l.id)
      if (!r || seen.has(l.id)) continue // a child the server did not describe (not visible to me) is left out
      seen.add(l.id)
      const rule = str(r.join_rule, 30)
      const isSpace = r.room_type === 'm.space'
      out.push({
        id: l.id,
        name: str(r.name, 120) || str(r.canonical_alias, 120) || l.id,
        topic: str(r.topic, 300) || undefined,
        members: typeof r.num_joined_members === 'number' && r.num_joined_members >= 0 ? Math.floor(r.num_joined_members) : 0,
        avatar: typeof r.avatar_url === 'string' && /^mxc:\/\/[^/\s]+\/[^/\s]+$/.test(r.avatar_url) ? r.avatar_url : undefined,
        isSpace,
        depth,
        suggested: l.suggested,
        via: l.via,
        join: rule === 'knock' || rule === 'knock_restricted' ? 'knock' : rule === 'public' || rule === 'restricted' ? 'public' : 'invite',
        mine: mine.has(l.id),
      })
      if (isSpace) walk(l.id, depth + 1)
    }
  }
  walk(root, 0)
  return out
}
