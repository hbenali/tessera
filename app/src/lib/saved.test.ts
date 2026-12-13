import { describe, expect, it } from 'vitest'
import { MAX_SAVED, parseSaved, toggleSaved } from './saved'

const s = (event: string, at: number, room = '!r:x') => ({ room, event, at })

describe('saved messages', () => {
  it('reads nothing from nothing', () => {
    for (const c of [undefined, null, {}, { items: 'x' }]) expect(parseSaved(c)).toEqual([])
  })
  it('keeps a message in a room whose id has no server part (room version 12)', () => {
    expect(parseSaved({ items: [s('$a', 1, '!rH8J6zfKV0vmPqpwEb-SHI4gUfY10U2rVFgDSkmkLOE')] })).toHaveLength(1)
  })
  it('keeps only well-formed entries, newest first, without repeats', () => {
    const got = parseSaved({ items: [s('$a', 1), s('$b', 3), s('$a', 2), { room: 'nope', event: '$c', at: 1 }, { room: '!r:x', event: 'no-dollar', at: 1 }, null, 'x', { room: '!r:x', event: '$d' }] })
    expect(got.map((x) => x.event)).toEqual(['$b', '$a', '$d'])
    expect(got[2].at).toBe(0)
  })
  it('is capped', () => expect(parseSaved({ items: Array.from({ length: MAX_SAVED + 20 }, (_, i) => s(`$${i}`, i)) }).length).toBe(MAX_SAVED))
  it('saves to the top, saving again moves it up, and unsaving takes it out', () => {
    let l = toggleSaved([], '!r:x', '$a', true, 1)
    l = toggleSaved(l, '!r:x', '$b', true, 2)
    expect(l.map((x) => x.event)).toEqual(['$b', '$a'])
    l = toggleSaved(l, '!r:x', '$a', true, 3)
    expect(l.map((x) => x.event)).toEqual(['$a', '$b'])
    expect(toggleSaved(l, '!r:x', '$a', false).map((x) => x.event)).toEqual(['$b'])
  })
})
