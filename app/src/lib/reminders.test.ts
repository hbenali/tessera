import { describe, expect, it } from 'vitest'
import { MAX_REMINDERS, dueReminders, parseReminders, reminderChoices, setReminder } from './reminders'

const R = '!r:example.org'
describe('reminders', () => {
  it('keeps only well-formed entries, soonest first, once per message', () => {
    const list = parseReminders({
      items: [
        { room: R, event: '$b', due: 300 },
        { room: R, event: '$a', due: 100 },
        { room: R, event: '$a', due: 200 }, // a repeat
        { room: 'not a room', event: '$c', due: 1 },
        { room: R, event: 'no-dollar', due: 1 },
        { room: R, event: '$d', due: 'soon' },
        { room: R, event: '$e', due: Number.POSITIVE_INFINITY },
        { room: R, event: '$f', due: -5 },
        { room: R, event: '$g', due: 1e15 }, // year 33658
        null,
        'x',
      ],
    })
    expect(list.map((r) => [r.event, r.due])).toEqual([['$a', 100], ['$b', 300]])
    expect(parseReminders(null)).toEqual([])
    expect(parseReminders({ items: 'x' })).toEqual([])
  })

  it('keeps a reminder in a room whose id has no server part (room version 12)', () => {
    expect(parseReminders({ items: [{ room: '!rH8J6zfKV0vmPqpwEb-SHI4gUfY10U2rVFgDSkmkLOE', event: '$e', due: 5 }] })).toHaveLength(1)
  })
  it('holds at most a bounded number', () => {
    const items = Array.from({ length: MAX_REMINDERS + 50 }, (_, i) => ({ room: R, event: `$e${i}`, due: 1000 + i }))
    expect(parseReminders({ items })).toHaveLength(MAX_REMINDERS)
  })

  it('sets, moves and cancels a reminder', () => {
    let l = setReminder([], R, '$a', 500)
    l = setReminder(l, R, '$b', 100)
    expect(l.map((r) => r.event)).toEqual(['$b', '$a'])
    l = setReminder(l, R, '$a', 50)
    expect(l.map((r) => [r.event, r.due])).toEqual([['$a', 50], ['$b', 100]])
    expect(setReminder(l, R, '$a', null).map((r) => r.event)).toEqual(['$b'])
  })

  it('splits the reminders that are due', () => {
    const l = setReminder(setReminder([], R, '$a', 100), R, '$b', 200)
    expect(dueReminders(l, 150).map((r) => r.event)).toEqual(['$a'])
    expect(dueReminders(l, 50)).toEqual([])
  })

  it('offers in an hour, this evening, tomorrow morning and next Monday', () => {
    const morning = new Date(2026, 11, 3, 10, 15) // a Thursday
    const c = reminderChoices(morning)
    expect(c.map((x) => x.key)).toEqual(['hour', 'evening', 'tomorrow', 'week'])
    expect(c[0].due).toBe(morning.getTime() + 3600_000)
    expect(new Date(c[1].due)).toEqual(new Date(2026, 11, 3, 18, 0))
    expect(new Date(c[2].due)).toEqual(new Date(2026, 11, 4, 9, 0))
    expect(new Date(c[3].due)).toEqual(new Date(2026, 11, 7, 9, 0))
    // Late in the day there is no "this evening"; on a Sunday next week is the next day.
    expect(reminderChoices(new Date(2026, 11, 3, 17, 30)).map((x) => x.key)).toEqual(['hour', 'tomorrow', 'week'])
    expect(new Date(reminderChoices(new Date(2026, 11, 6, 12, 0)).at(-1)!.due)).toEqual(new Date(2026, 11, 7, 9, 0))
  })
})
