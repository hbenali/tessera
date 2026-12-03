/**
 * Unsent text per room, kept so switching rooms (and, for unencrypted rooms, reloading) does not lose it.
 * Drafts of encrypted rooms stay in memory only: writing them to localStorage would leave plain text of an
 * end-to-end encrypted conversation on disk. SDK-free.
 */
const KEY = 'tessera.drafts'
const memory = new Map<string, string>()

/**
 * Whose drafts these are. Two saved accounts can be in the same room (two people on one server), so a draft is kept per
 * account and room: "<user id> <room id>".
 */
let owner = ''
export function setDraftOwner(userId: string) {
  owner = userId
  // Drafts from before were written by the account open then, which is the one that opens first now: they become its own,
  // so they never show in another account.
  if (!userId) return
  const all = read()
  const legacy = Object.keys(all).filter((k) => !k.includes(' '))
  if (!legacy.length) return
  for (const k of legacy) { all[`${userId} ${k}`] ??= all[k]; delete all[k] }
  write(all)
}
const keyOf = (room: string) => (owner ? `${owner} ${room}` : room)

function read(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} }
}

function write(all: Record<string, string>) {
  try { localStorage.setItem(KEY, JSON.stringify(all)) } catch { /* storage may be blocked */ }
}

/** Every draft of the current account that is waiting, by room (memory first, then storage). */
export const allDrafts = (): Record<string, string> => {
  const out: Record<string, string> = {}
  const prefix = owner ? owner + ' ' : ''
  for (const src of [read(), Object.fromEntries(memory)]) {
    for (const [k, v] of Object.entries(src)) {
      if (prefix ? k.startsWith(prefix) : !k.includes(' ')) out[k.slice(prefix.length)] = v
    }
  }
  return out
}

export const getDraft = (room: string): string => memory.get(keyOf(room)) ?? read()[keyOf(room)] ?? ''

export function setDraft(room: string, text: string, persist = true) {
  const key = keyOf(room)
  if (text.trim()) memory.set(key, text)
  else memory.delete(key)
  const all = read()
  if (persist && text.trim()) all[key] = text
  else if (key in all) delete all[key]
  else return
  write(all)
}

/** Forget one account's drafts (when it signs out and others stay). */
export function forgetDrafts(userId: string) {
  const prefix = userId + ' '
  for (const k of [...memory.keys()]) if (k.startsWith(prefix)) memory.delete(k)
  const all = read()
  const left = Object.fromEntries(Object.entries(all).filter(([k]) => !k.startsWith(prefix)))
  if (Object.keys(left).length !== Object.keys(all).length) write(left)
}

/** Forget every draft (on sign-out). */
export function clearDrafts() {
  memory.clear()
  try { localStorage.removeItem(KEY) } catch { /* storage may be blocked */ }
}
