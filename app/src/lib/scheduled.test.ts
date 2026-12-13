import { describe, expect, it } from 'vitest'
import { delayFor, forget, parseScheduled, remember } from './scheduled'

const item = (o: Record<string, unknown> = {}) => ({ delay_id: 'd1', room_id: '!r:a.org', type: 'm.room.message', content: { msgtype: 'm.text', body: 'later' }, delay: 60_000, running_since: 1_000_000, ...o })

describe('parseScheduled', () => {
  it('reads a plain message with its send time', () => {
    expect(parseScheduled({ scheduled: [item()] })).toEqual([{ id: 'd1', room: '!r:a.org', at: 1_060_000, preview: 'later', encrypted: false }])
  })
  it('reads the other spelling servers use (delayed_events, delay_ms, delayed_since_ts) and Synapse sending both', () => {
    expect(parseScheduled({ delayed_events: [item({ delay: undefined, running_since: undefined, delay_ms: 5000, delayed_since_ts: 2_000_000 })] })[0]).toMatchObject({ at: 2_005_000 })
    expect(parseScheduled({ delayed_events: [item({ delay_ms: 60_000, delayed_since_ts: 1_000_000 })] })[0]).toMatchObject({ at: 1_060_000 })
  })
  it('lists the soonest first', () => {
    expect(parseScheduled({ scheduled: [item({ delay_id: 'b', delay: 9 }), item({ delay_id: 'a', delay: 1 })] }).map((s) => s.id)).toEqual(['a', 'b'])
  })
  it('cannot read an encrypted one, unless this device remembers it', () => {
    const e = item({ type: 'm.room.encrypted', content: { ciphertext: 'x' } })
    expect(parseScheduled({ scheduled: [e] })[0]).toMatchObject({ encrypted: true, preview: undefined })
    expect(parseScheduled({ scheduled: [e] }, { d1: 'my words' })[0]).toMatchObject({ encrypted: true, preview: 'my words' })
  })
  it('keeps only well-formed room messages', () => {
    const bad = [null, 'x', item({ delay_id: '' }), item({ delay_id: 5 }), item({ room_id: 'room' }), item({ type: 'm.room.topic' }), item({ state_key: '' }), item({ delay: 'soon' }), item({ delay: -1 }), item({ running_since: 0 }), item({ delay: NaN })]
    expect(parseScheduled({ scheduled: bad })).toEqual([])
    expect(parseScheduled(null)).toEqual([])
    expect(parseScheduled({ scheduled: 'nope' })).toEqual([])
  })
  it('keeps a message in a room whose id has no server part (room version 12)', () => {
    expect(parseScheduled({ scheduled: [item({ room_id: '!rH8J6zfKV0vmPqpwEb-SHI4gUfY10U2rVFgDSkmkLOE' })] })).toHaveLength(1)
  })
  it('bounds the list and the preview', () => {
    const many = Array.from({ length: 300 }, (_, i) => item({ delay_id: 'd' + i }))
    expect(parseScheduled({ scheduled: many })).toHaveLength(200)
    expect(parseScheduled({ scheduled: [item({ content: { body: 'x'.repeat(5000) } })] })[0].preview).toHaveLength(500)
  })
})

describe('delayFor', () => {
  it('gives the wait in milliseconds', () => expect(delayFor(10_000_000, 4_000_000)).toEqual({ ms: 6_000_000 }))
  it('refuses a time that is now or past, and one a year or more away', () => {
    expect(delayFor(1000, 5000)).toEqual({ error: 'past' })
    expect(delayFor(5000 + 5000, 5000)).toEqual({ error: 'past' })
    expect(delayFor(NaN, 5000)).toEqual({ error: 'past' })
    expect(delayFor(5000 + 400 * 24 * 3600_000, 5000)).toEqual({ error: 'far' })
  })
})

describe('remember and forget', () => {
  it('keeps the newest few and drops what the server no longer lists', () => {
    let m: Record<string, string> = {}
    for (let i = 0; i < 5; i++) m = remember(m, 'd' + i, 'text ' + i, 3)
    expect(Object.keys(m)).toEqual(['d2', 'd3', 'd4'])
    expect(forget(m, [{ id: 'd3', room: '!r:a.org', at: 1, encrypted: true }])).toEqual({ d3: 'text 3' })
  })
})
