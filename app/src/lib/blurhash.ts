// Blurhash (https://blurha.sh): a few dozen characters that other Matrix apps attach to a picture or a video
// (info["xyz.amorgan.blurhash"], MSC2448) and that decode to a soft, blurred preview of it. Shown while the real picture
// loads. The string comes from whoever sent the message, so it is checked strictly before anything is decoded. Pure.

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~'
const VALUE = new Map([...CHARS].map((c, i) => [c, i]))

const base83 = (s: string): number => {
  let v = 0
  for (const c of s) v = v * 83 + (VALUE.get(c) ?? 0)
  return v
}

/** The number of components across and down, or undefined if the string is not a well-formed blurhash. */
export function blurhashSize(hash: unknown): { x: number; y: number } | undefined {
  if (typeof hash !== 'string' || hash.length < 6 || hash.length > 166) return undefined
  for (const c of hash) if (!VALUE.has(c)) return undefined
  const f = base83(hash[0])
  const x = (f % 9) + 1
  const y = Math.floor(f / 9) + 1
  return hash.length === 4 + 2 * x * y ? { x, y } : undefined
}

const toLinear = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
const toSrgb = (v: number) => {
  const c = Math.max(0, Math.min(1, v))
  return Math.round(c <= 0.0031308 ? c * 12.92 * 255 : (1.055 * c ** (1 / 2.4) - 0.055) * 255)
}
const signPow = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e

/** Decode to RGBA pixels (width x height, at most 64 x 64), or undefined for a malformed string. */
export function decodeBlurhash(hash: unknown, width = 32, height = 32, punch = 1): Uint8ClampedArray | undefined {
  const size = blurhashSize(hash)
  if (!size) return undefined
  const h = hash as string
  const w = Math.max(1, Math.min(64, Math.round(width)))
  const ht = Math.max(1, Math.min(64, Math.round(height)))
  const maxAc = ((base83(h[1]) + 1) / 166) * punch
  const colors: [number, number, number][] = []
  const dc = base83(h.slice(2, 6))
  colors.push([toLinear(dc >> 16), toLinear((dc >> 8) & 255), toLinear(dc & 255)])
  for (let i = 1; i < size.x * size.y; i++) {
    const v = base83(h.slice(4 + i * 2, 6 + i * 2))
    const q = (n: number) => signPow((n - 9) / 9, 2) * maxAc
    colors.push([q(Math.floor(v / (19 * 19))), q(Math.floor(v / 19) % 19), q(v % 19)])
  }
  const px = new Uint8ClampedArray(w * ht * 4)
  for (let py = 0; py < ht; py++) {
    for (let pxi = 0; pxi < w; pxi++) {
      let r = 0, g = 0, b = 0
      for (let j = 0; j < size.y; j++) {
        for (let i = 0; i < size.x; i++) {
          const basis = Math.cos((Math.PI * pxi * i) / w) * Math.cos((Math.PI * py * j) / ht)
          const c = colors[i + j * size.x]
          r += c[0] * basis; g += c[1] * basis; b += c[2] * basis
        }
      }
      const o = 4 * (pxi + py * w)
      px[o] = toSrgb(r); px[o + 1] = toSrgb(g); px[o + 2] = toSrgb(b); px[o + 3] = 255
    }
  }
  return px
}

const enc83 = (v: number, len: number): string => {
  let s = ''
  for (let i = 1; i <= len; i++) s += CHARS[Math.floor(v / 83 ** (len - i)) % 83]
  return s
}

/**
 * Encode RGBA pixels (a small copy of the picture, 32 x 32 is plenty) as a blurhash with `cx` x `cy` components, the
 * same as the reference implementation, so other apps show it too.
 */
export function encodeBlurhash(px: Uint8ClampedArray, width: number, height: number, cx = 4, cy = 3): string {
  const w = Math.max(1, Math.floor(width)), h = Math.max(1, Math.floor(height))
  cx = Math.max(1, Math.min(9, Math.floor(cx)))
  cy = Math.max(1, Math.min(9, Math.floor(cy)))
  const factors: [number, number, number][] = []
  for (let j = 0; j < cy; j++) {
    for (let i = 0; i < cx; i++) {
      const norm = i === 0 && j === 0 ? 1 : 2
      let r = 0, g = 0, b = 0
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const basis = norm * Math.cos((Math.PI * i * x) / w) * Math.cos((Math.PI * j * y) / h)
          const o = 4 * (x + y * w)
          r += basis * toLinear(px[o]); g += basis * toLinear(px[o + 1]); b += basis * toLinear(px[o + 2])
        }
      }
      const scale = 1 / (w * h)
      factors.push([r * scale, g * scale, b * scale])
    }
  }
  const [dc, ...ac] = factors
  let hash = enc83(cx - 1 + (cy - 1) * 9, 1)
  let maxAc = 1
  if (ac.length) {
    const actual = Math.max(...ac.flat().map(Math.abs))
    const q = Math.max(0, Math.min(82, Math.floor(actual * 166 - 0.5)))
    maxAc = (q + 1) / 166
    hash += enc83(q, 1)
  } else hash += enc83(0, 1)
  hash += enc83((toSrgb(dc[0]) << 16) + (toSrgb(dc[1]) << 8) + toSrgb(dc[2]), 4)
  const quant = (v: number) => Math.max(0, Math.min(18, Math.floor(signPow(v / maxAc, 0.5) * 9 + 9.5)))
  for (const [r, g, b] of ac) hash += enc83(quant(r) * 19 * 19 + quant(g) * 19 + quant(b), 2)
  return hash
}

const cache = new Map<string, string>()

/** A small data: URL of the decoded preview, for a CSS background, or undefined (no canvas, or a malformed string). */
export function blurhashUrl(hash: unknown): string | undefined {
  if (typeof hash !== 'string') return undefined
  const hit = cache.get(hash)
  if (hit) return hit
  const px = decodeBlurhash(hash, 32, 32)
  if (!px || typeof document === 'undefined') return undefined
  try {
    const c = document.createElement('canvas')
    c.width = 32
    c.height = 32
    const ctx = c.getContext('2d')
    if (!ctx) return undefined
    ctx.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, 32, 32), 0, 0)
    const url = c.toDataURL('image/png')
    if (cache.size > 300) cache.clear()
    cache.set(hash, url)
    return url
  } catch {
    return undefined
  }
}
