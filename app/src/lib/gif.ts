// GIF search through Giphy, off until the person turns it on and gives their own API key (Settings, Privacy): the search
// words and their address then go to Giphy, so this is never on by default. A chosen GIF is downloaded and uploaded to the
// person's own homeserver, so the people in the room never contact Giphy. SDK-free; Giphy's answers are untrusted.

export interface Gif { id: string; title: string; preview: string; url: string; w: number; h: number }

export const GIF_KEY = 'tessera.gif'
const HOST = /^(?:media\d*|i)\.giphy\.com$/

/** An https Giphy media address, or undefined. */
export function giphyUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > 600) return undefined
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && HOST.test(u.hostname) && !u.username && !u.password ? u.href : undefined
  } catch {
    return undefined
  }
}

const size = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= 4000 ? Math.round(n) : 0 }

export function parseGifs(json: unknown): Gif[] {
  const data = (json as { data?: unknown })?.data
  if (!Array.isArray(data)) return []
  const out: Gif[] = []
  for (const g of data.slice(0, 50)) {
    const x = g as { id?: unknown; title?: unknown; images?: Record<string, { url?: unknown; width?: unknown; height?: unknown }> } | null
    const id = typeof x?.id === 'string' && /^[\w-]{1,40}$/.test(x.id) ? x.id : undefined
    const original = giphyUrl(x?.images?.fixed_height?.url) ?? giphyUrl(x?.images?.original?.url)
    const preview = giphyUrl(x?.images?.fixed_height_small?.url) ?? giphyUrl(x?.images?.fixed_height?.url)
    if (!id || !original || !preview) continue
    const dim = x!.images!.fixed_height ?? x!.images!.original
    out.push({ id, title: typeof x?.title === 'string' ? x.title.slice(0, 120) : '', preview, url: original, w: size(dim?.width), h: size(dim?.height) })
  }
  return out
}

export interface GifPrefs { on: boolean; key: string }
export function readGifPrefs(raw: string | null): GifPrefs {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<GifPrefs> | null
    const key = typeof v?.key === 'string' && /^[\w-]{8,64}$/.test(v.key) ? v.key : ''
    return { on: v?.on === true && !!key, key }
  } catch {
    return { on: false, key: '' }
  }
}

/** The search address. The key goes in the query string, as Giphy requires; it is never logged here. */
export function searchUrl(key: string, q: string, limit = 24): string {
  const u = new URL(q.trim() ? 'https://api.giphy.com/v1/gifs/search' : 'https://api.giphy.com/v1/gifs/trending')
  u.searchParams.set('api_key', key)
  if (q.trim()) u.searchParams.set('q', q.trim().slice(0, 100))
  u.searchParams.set('limit', String(limit))
  u.searchParams.set('rating', 'pg-13')
  return u.href
}
