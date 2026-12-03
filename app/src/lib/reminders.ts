// Reminders: "remind me about this message" at a time. Like saved messages, the list is account data so it follows you
// between devices, and holds only the room id, event id and due time, never text (account data is not end-to-end
// encrypted). A reminder fires in whichever Tessera is open when it is due, or at the next start if none was. SDK-free.

export interface Reminder {
  room: string
  event: string
  /** When to remind (ms). */
  due: number
}

export const REMINDERS_TYPE = 'ovh.hbenali.tessera.reminders'
export const MAX_REMINDERS = 200
/** Year 2200: anything later is not a real reminder. */
const LATEST = 7_258_118_400_000

const ROOM_ID = /^![^\s:]{1,255}:[^\s]{1,255}$/
const EVENT_ID = /^\$[^\s]{1,255}$/

/** From the account data: well-formed entries only, soonest first, one per message, at most 200. */
export function parseReminders(content: unknown): Reminder[] {
  const items = (content as { items?: unknown } | null | undefined)?.items
  if (!Array.isArray(items)) return []
  const out: Reminder[] = []
  const seen = new Set<string>()
  for (const v of items) {
    if (!v || typeof v !== 'object') continue
    const { room, event, due } = v as Record<string, unknown>
    if (typeof room !== 'string' || typeof event !== 'string' || !ROOM_ID.test(room) || !EVENT_ID.test(event) || seen.has(event)) continue
    if (typeof due !== 'number' || !Number.isFinite(due) || due <= 0 || due > LATEST) continue
    seen.add(event)
    out.push({ room, event, due })
  }
  return out.sort((a, b) => a.due - b.due).slice(0, MAX_REMINDERS)
}

/** The list with a reminder for this message at `due` (replacing one it had), or without one when `due` is null. */
export function setReminder(list: readonly Reminder[], room: string, event: string, due: number | null): Reminder[] {
  const rest = list.filter((r) => r.event !== event)
  return (due === null ? rest : [...rest, { room, event, due }]).sort((a, b) => a.due - b.due).slice(0, MAX_REMINDERS)
}

/** The reminders whose time has come. */
export const dueReminders = (list: readonly Reminder[], now: number): Reminder[] => list.filter((r) => r.due <= now)

export type ChoiceKey = 'hour' | 'evening' | 'tomorrow' | 'week'

/** The quick choices: in an hour, this evening at 18:00 (until 17:00), tomorrow at 9:00, next Monday at 9:00. */
export function reminderChoices(now: Date): { key: ChoiceKey; due: number }[] {
  const at = (days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, 0, 0, 0).getTime()
  const out: { key: ChoiceKey; due: number }[] = [{ key: 'hour', due: now.getTime() + 3600_000 }]
  if (now.getHours() < 17) out.push({ key: 'evening', due: at(0, 18) })
  out.push({ key: 'tomorrow', due: at(1, 9) })
  const toMonday = ((8 - now.getDay()) % 7) || 7
  out.push({ key: 'week', due: at(toMonday, 9) })
  return out
}
