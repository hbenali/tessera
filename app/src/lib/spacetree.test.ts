import { describe, expect, it } from 'vitest'
import { buildTree, MAX_ROWS } from './spacetree'

const child = (id: string, extra: object = {}, ts = 1) => ({ type: 'm.space.child', state_key: id, origin_server_ts: ts, content: { via: ['s.org'], ...extra } })
const room = (id: string, extra: object = {}) => ({ room_id: id, name: id.slice(1), num_joined_members: 3, join_rule: 'public', ...extra })

describe('buildTree', () => {
  it('lists the rooms of a space, subspaces indented, and marks the ones I am in', () => {
    const rows = buildTree([
      room('!root:s', { room_type: 'm.space', children_state: [child('!a:s', {}, 1), child('!sub:s', {}, 2)] }),
      room('!a:s'),
      room('!sub:s', { room_type: 'm.space', children_state: [child('!b:s')] }),
      room('!b:s'),
    ], '!root:s', new Set(['!a:s']))
    expect(rows.map((r) => [r.id, r.depth, r.isSpace, r.mine])).toEqual([['!a:s', 0, false, true], ['!sub:s', 0, true, false], ['!b:s', 1, false, false]])
  })
  it('orders by `order`, then age, and keeps a room once, even in a loop', () => {
    const rows = buildTree([
      room('!root:s', { children_state: [child('!z:s', { order: 'a' }, 9), child('!y:s', { order: 'b' }, 1), child('!n:s', {}, 5), child('!root:s')] }),
      room('!z:s'), room('!y:s'), room('!n:s'),
    ], '!root:s', new Set())
    expect(rows.map((r) => r.id)).toEqual(['!z:s', '!y:s', '!n:s'])
  })
  it('ignores removed links (no via), unknown rooms, and rooms without a valid id', () => {
    const rows = buildTree([
      room('!root:s', { children_state: [child('!a:s', { via: [] }), child('!gone:s'), { type: 'm.space.child', state_key: 'not a room', content: { via: ['s.org'] } }, child('!ok:s', { suggested: true })] }),
      room('!a:s'), room('!ok:s'),
    ], '!root:s', new Set())
    expect(rows.map((r) => [r.id, r.suggested])).toEqual([['!ok:s', true]])
  })
  it('works out how to join, and keeps hostile text bounded', () => {
    const [k, i, p] = buildTree([
      room('!root:s', { children_state: [child('!k:s', {}, 1), child('!i:s', {}, 2), child('!p:s', { via: ['good.org', 'bad host!', 5] }, 3)] }),
      room('!k:s', { join_rule: 'knock' }), room('!i:s', { join_rule: 'invite' }), room('!p:s', { name: 'x'.repeat(500), topic: 7, avatar_url: 'https://evil/x', join_rule: 'restricted' }),
    ], '!root:s', new Set())
    expect([k.join, i.join, p.join]).toEqual(['knock', 'invite', 'public'])
    expect(p.name.length).toBe(120)
    expect(buildTree([room('!root:s', { children_state: [child('!q:s', { via: ['a.org'] })] }), room('!q:s', { name: 'ev\u202eil' })], '!root:s', new Set())[0]).toMatchObject({ name: 'evil', via: ['a.org', 's'] })
    expect(p.topic).toBeUndefined()
    expect(p.avatar).toBeUndefined()
    expect(p.via).toEqual(['good.org', 's'])
  })
  it('stops at the depth and row limits, and survives garbage', () => {
    const many = Array.from({ length: MAX_ROWS + 50 }, (_, n) => `!r${n}:s`)
    const rows = buildTree([room('!root:s', { children_state: many.map((id, n) => child(id, {}, n)) }), ...many.map((id) => room(id))], '!root:s', new Set())
    expect(rows.length).toBe(MAX_ROWS)
    expect(buildTree(null, '!root:s', new Set())).toEqual([])
    expect(buildTree([null, 3, { room_id: 5 }], '!root:s', new Set())).toEqual([])
    const chain = Array.from({ length: 10 }, (_, n) => room(`!s${n}:s`, { room_type: 'm.space', children_state: [child(`!s${n + 1}:s`)] }))
    expect(buildTree([room('!root:s', { children_state: [child('!s0:s')] }), ...chain], '!root:s', new Set()).length).toBeLessThanOrEqual(6)
  })
})
