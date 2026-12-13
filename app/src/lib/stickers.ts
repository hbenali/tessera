// Sticker packs: the standard Matrix image packs (MSC2545, as Element and others write them). A pack is account data of
// mine (`im.ponies.user_emotes`) or room state (`im.ponies.room_emotes`); its images are mxc:// files with a shortcode.
// A sticker is sent as an `m.sticker` event. SDK-free; everything read from a pack is untrusted and bounded.

export const USER_PACK_TYPE = 'im.ponies.user_emotes'
export const ROOM_PACK_TYPE = 'im.ponies.room_emotes'
export const MAX_PACKS = 40
export const MAX_STICKERS = 300

export interface StickerInfo { w?: number; h?: number; mimetype?: string; size?: number }
export interface Sticker { shortcode: string; mxc: string; body: string; info: StickerInfo }
export interface StickerPack { id: string; name: string; stickers: Sticker[] }

const MXC = /^mxc:\/\/[^/\s?#]{1,255}\/[^/\s?#]{1,255}$/
const num = (v: unknown, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v) : undefined)

export const isMxc = (v: unknown): v is string => typeof v === 'string' && MXC.test(v)

/** The stickers of one pack's content. Images the pack marks for emoji only are left out; a pack with none yields undefined. */
export function parsePack(content: unknown, id: string, fallbackName: string): StickerPack | undefined {
  const c = content as { pack?: Record<string, unknown>; images?: Record<string, unknown> } | null | undefined
  if (!c || typeof c !== 'object' || !c.images || typeof c.images !== 'object') return undefined
  const packUsage = Array.isArray(c.pack?.usage) ? (c.pack!.usage as unknown[]) : undefined
  const stickers: Sticker[] = []
  for (const [shortcode, v] of Object.entries(c.images).slice(0, MAX_STICKERS * 2)) {
    const img = v as { url?: unknown; body?: unknown; info?: Record<string, unknown>; usage?: unknown } | null
    if (!img || typeof img !== 'object' || !isMxc(img.url) || shortcode.length > 100) continue
    const usage = Array.isArray(img.usage) ? (img.usage as unknown[]) : packUsage
    if (usage && !usage.includes('sticker')) continue
    const info = img.info && typeof img.info === 'object' ? img.info : {}
    stickers.push({
      shortcode,
      mxc: img.url,
      body: (typeof img.body === 'string' && img.body.trim() ? img.body : shortcode).slice(0, 200),
      info: { w: num(info.w, 10_000), h: num(info.h, 10_000), mimetype: typeof info.mimetype === 'string' && /^image\/[\w.+-]{1,40}$/.test(info.mimetype) ? info.mimetype : undefined, size: num(info.size, 100_000_000) },
    })
    if (stickers.length >= MAX_STICKERS) break
  }
  if (!stickers.length) return undefined
  const named = c.pack?.display_name
  return { id, name: (typeof named === 'string' && named.trim() ? named : fallbackName).slice(0, 80), stickers }
}

/** The `m.sticker` content for one sticker. */
export function stickerContent(s: Sticker): Record<string, unknown> {
  const info: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(s.info)) if (v !== undefined) info[k] = v
  return { body: s.body, url: s.mxc, info }
}

/** My own pack with one more image (replacing one with the same shortcode). */
export function withSticker(content: unknown, shortcode: string, mxc: string, info: StickerInfo): Record<string, unknown> {
  const c = (content && typeof content === 'object' ? content : {}) as { pack?: Record<string, unknown>; images?: Record<string, unknown> }
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(info)) if (v !== undefined) clean[k] = v
  return { ...c, pack: { display_name: 'My stickers', ...(c.pack ?? {}) }, images: { ...(c.images ?? {}), [shortcode]: { url: mxc, body: shortcode, info: clean, usage: ['sticker'] } } }
}

/** A shortcode from a file name: letters, digits, dash and underscore, unique among `taken`. */
export function shortcodeFor(fileName: string, taken: readonly string[]): string {
  const base = fileName.replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'sticker'
  let code = base
  for (let n = 2; taken.includes(code); n++) code = `${base}_${n}`
  return code
}

/** Keep the search to what is worth showing: the packs with stickers, mine first, bounded. */
export const limitPacks = (packs: StickerPack[]): StickerPack[] => packs.slice(0, MAX_PACKS)

/** Filter a pack list by a search over shortcodes and names. */
export function searchStickers(packs: readonly StickerPack[], q: string): StickerPack[] {
  const needle = q.trim().toLowerCase()
  if (!needle) return [...packs]
  return packs
    .map((p) => ({ ...p, stickers: p.stickers.filter((s) => s.shortcode.toLowerCase().includes(needle) || s.body.toLowerCase().includes(needle)) }))
    .filter((p) => p.stickers.length)
}
