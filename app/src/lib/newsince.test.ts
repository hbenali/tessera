import { describe, expect, it } from 'vitest'
import { newSince, type Ev } from './newsince'

const ev = (id: string, sender = '@bob:x', extra: Partial<Ev> = {}): Ev => ({ id, sender, type: 'm.room.message', ts: Number(id.slice(1)) * 1000, ...extra })

describe('newSince', () => {
  it('counts the messages from others after where I had read, and names the first', () => {
    const list = [ev('$1'), ev('$2', '@me:x'), ev('$3'), ev('$4'), ev('$5')]
    expect(newSince(list, '$2', '@me:x')).toEqual({ first: '$3', count: 3, more: false, since: 2000 })
  })
  it('is nothing when I had read everything', () => {
    expect(newSince([ev('$1'), ev('$2')], '$2', '@me:x')).toBeNull()
  })
  it('does not count my own messages, edits, reactions, state or thread replies', () => {
    const list = [
      ev('$1'),
      ev('$2', '@me:x'),
      ev('$3', '@bob:x', { replace: true }),
      ev('$4', '@bob:x', { type: 'm.reaction' }),
      ev('$5', '@bob:x', { type: 'm.room.member' }),
      ev('$6', '@bob:x', { thread: true }),
      ev('$7', '@bob:x', { type: 'm.room.encrypted' }),
    ]
    expect(newSince(list, '$1', '@me:x')).toEqual({ first: '$7', count: 1, more: false, since: 2000 }) // my $2 is where I had read
  })
  it('starts after the last of my own messages when my receipt is older (sending is reading)', () => {
    const list = [ev('$1'), ev('$2'), ev('$3', '@me:x'), ev('$4')]
    expect(newSince(list, '$1', '@me:x')).toEqual({ first: '$4', count: 1, more: false, since: 3000 })
  })
  it('says there may be more when where I had read is not loaded', () => {
    expect(newSince([ev('$8'), ev('$9')], '$1', '@me:x')).toEqual({ first: '$8', count: 2, more: true, since: undefined })
    expect(newSince([ev('$8'), ev('$9')], null, '@me:x')).toEqual({ first: '$8', count: 2, more: true, since: undefined })
  })
})
