import { describe, expect, it, vi } from 'vitest'
import { Watcher, countUnread, freshOnes, readNotifications, type Notif } from './watch'

const note = (id: string, o: Record<string, unknown> = {}, ev: Record<string, unknown> = {}) => ({
  room_id: '!r:a.org', read: false, ts: 5, actions: ['notify'],
  event: { event_id: id, sender: '@bob:a.org', type: 'm.room.message', content: { msgtype: 'm.text', body: 'hi ' + id }, ...ev },
  ...o,
})

describe('readNotifications', () => {
  it('reads messages, encrypted messages, invitations and mentions', () => {
    const list = readNotifications({ notifications: [
      note('$1'),
      note('$2', { actions: ['notify', { set_tweak: 'highlight' }] }),
      note('$3', {}, { type: 'm.room.encrypted', content: { ciphertext: 'x' } }),
      note('$4', { room_id: '!s:a.org' }, { type: 'm.room.member', content: { membership: 'invite' } }),
    ] })
    expect(list.map((n) => [n.event, n.body, n.highlight, n.encrypted, n.invite])).toEqual([
      ['$1', 'hi $1', false, false, false],
      ['$2', 'hi $2', true, false, false],
      ['$3', undefined, false, true, false],
      ['$4', undefined, false, false, true],
    ])
  })
  it('drops what another server sent malformed, and bounds it', () => {
    expect(readNotifications(null)).toEqual([])
    expect(readNotifications({ notifications: 'x' })).toEqual([])
    expect(readNotifications({ notifications: [null, 1, {}, note('$1', { room_id: 5 }), note('$2', {}, { sender: 'x'.repeat(400) }), note('$3', { actions: [{ set_tweak: 'highlight', value: false }] })] }).map((n) => [n.event, n.highlight])).toEqual([['$3', false]])
    expect(readNotifications({ notifications: Array.from({ length: 80 }, (_, i) => note('$' + i)) })).toHaveLength(50)
    expect(readNotifications({ notifications: [note('$1', {}, { content: { body: 'x'.repeat(5000) } })] })[0].body).toHaveLength(1000)
  })
})

describe('countUnread', () => {
  it('counts only the unread ones, per room', () => {
    const list = readNotifications({ notifications: [note('$1'), note('$2', { read: true }), note('$3', { room_id: '!s:a.org', actions: [{ set_tweak: 'highlight' }] })] })
    expect(countUnread(list)).toEqual({ count: 2, highlights: 1, rooms: { '!r:a.org': 1, '!s:a.org': 1 }, more: false })
  })
})

describe('freshOnes', () => {
  const list = readNotifications({ notifications: [note('$1'), note('$2'), note('$3', { read: true }), note('$4', {}, { sender: '@me:a.org' })] })
  it('says nothing on the first look', () => expect(freshOnes(null, list, '@me:a.org')).toEqual([]))
  it('gives the unread ones not seen before, never my own', () => {
    expect(freshOnes(new Set(['$1']), list, '@me:a.org').map((n: Notif) => n.event)).toEqual(['$2'])
  })
})

describe('Watcher', () => {
  const account = { baseUrl: 'https://a.org/', accessToken: 'tok', userId: '@me:a.org', deviceId: 'D' }
  const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }))

  it('reports unread counts, then only what is new', async () => {
    vi.useFakeTimers()
    let page = [note('$1')]
    const calls: string[] = []
    const fetcher = vi.fn((url: string, init?: RequestInit) => { calls.push(url + ' ' + (init?.headers as Record<string, string>).Authorization); return reply(200, { notifications: page }) })
    const update = vi.fn()
    const fresh = vi.fn()
    const w = new Watcher(account, { update, fresh, ended: vi.fn() }, 1000, fetcher as never)
    w.start()
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(calls[0]).toBe('https://a.org/_matrix/client/v3/notifications?limit=50 Bearer tok')
    expect(fresh).not.toHaveBeenCalled()
    page = [note('$2'), note('$1')]
    await vi.advanceTimersByTimeAsync(1000)
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ count: 2 }))
    expect(fresh.mock.calls[0][0].map((n: Notif) => n.event)).toEqual(['$2'])
    w.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(update).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('never runs two loops when poked while a look is under way', async () => {
    vi.useFakeTimers()
    let release: () => void = () => {}
    let n = 0
    const fetcher = vi.fn(() => { n++; return n === 1 ? new Promise<Response>((r) => { release = () => r(new Response(JSON.stringify({ notifications: [] }))) }) : reply(200, { notifications: [] }) })
    const w = new Watcher(account, { update: vi.fn(), fresh: vi.fn(), ended: vi.fn() }, 1000, fetcher as never)
    w.start()
    w.poke()
    w.poke()
    expect(fetcher).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetcher).toHaveBeenCalledTimes(2) // the poke, right after
    await vi.advanceTimersByTimeAsync(3500)
    expect(fetcher).toHaveBeenCalledTimes(5) // then one every second: one loop
    w.stop()
    vi.useRealTimers()
  })

  it('stops and says so when the session was signed out, but not on a soft logout or a server error', async () => {
    for (const [status, body, ends] of [[401, { errcode: 'M_UNKNOWN_TOKEN' }, true], [401, { errcode: 'M_UNKNOWN_TOKEN', soft_logout: true }, false], [500, {}, false]] as const) {
      const ended = vi.fn()
      const w = new Watcher(account, { update: vi.fn(), fresh: vi.fn(), ended }, 1000, (() => reply(status, body)) as never)
      w.start()
      await new Promise((r) => setTimeout(r, 10))
      w.stop()
      expect(ended).toHaveBeenCalledTimes(ends ? 1 : 0)
    }
  })

  it('lists the joined rooms and reads a room name, ignoring junk', async () => {
    const fetcher = (url: string) => reply(200, url.includes('joined_rooms') ? { joined_rooms: ['!a:a.org', 5] } : { name: ' Gnome ' })
    const w = new Watcher(account, { update: vi.fn(), fresh: vi.fn(), ended: vi.fn() }, 1000, fetcher as never)
    expect([...(await w.joined())]).toEqual(['!a:a.org'])
    expect(await w.roomName('!a:a.org')).toBe('Gnome')
  })
})
