import { t } from './i18n.svelte'
// Membership and profile events (joins, leaves, name and avatar changes): kept out of a room's activity, and shown in the timeline only when asked.
export interface MemberEvent {
  sender: string
  stateKey: string
  content: Record<string, unknown>
  prev?: Record<string, unknown>
}

/** One line for a membership or profile event, or null when nothing visible changed (e.g. only the reason or a re-sent join). */
export function memberNotice(e: MemberEvent, nameOf: (id: string) => string): string | null {
  const now = typeof e.content.membership === 'string' ? e.content.membership : ''
  const was = typeof e.prev?.membership === 'string' ? e.prev.membership : ''
  const name = (c: Record<string, unknown> | undefined) => (typeof c?.displayname === 'string' && c.displayname ? c.displayname : '')
  const who = name(e.content) || nameOf(e.stateKey)
  if (now === 'join' && was === 'join') {
    if (name(e.content) !== name(e.prev)) return name(e.content) ? t('{old} changed their name to {new}', { old: name(e.prev) || e.stateKey, new: name(e.content) }) : t('{name} removed their name', { name: name(e.prev) || e.stateKey })
    if ((e.content.avatar_url ?? '') !== (e.prev?.avatar_url ?? '')) return t('{name} changed their avatar', { name: who })
    return null
  }
  if (now === 'join') return t('{name} joined', { name: who })
  if (now === 'invite') return t('{name} was invited', { name: nameOf(e.stateKey) })
  if (now === 'ban') return t('{name} was banned', { name: nameOf(e.stateKey) })
  if (now === 'leave') {
    if (was === 'ban') return t('{name} was unbanned', { name: nameOf(e.stateKey) })
    if (was === 'invite' && e.sender !== e.stateKey) return t('{name}\'s invitation was withdrawn', { name: nameOf(e.stateKey) })
    return e.sender === e.stateKey ? t('{name} left', { name: who }) : t('{name} was removed', { name: nameOf(e.stateKey) })
  }
  return null
}

/**
 * When a room last had something happen, for ordering the list. Membership events are left out: someone changing
 * their name or joining must not push the room up. An invitation has nothing else, so it counts there.
 */
export function activityTs(events: { type: string; ts: number }[], invited = false): number {
  let other = 0
  let member = 0
  for (const e of events) {
    if (e.type === 'm.room.member') member = Math.max(member, e.ts)
    else other = Math.max(other, e.ts)
  }
  return other || (invited ? member : 0)
}
