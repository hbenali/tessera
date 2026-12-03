import type { EncryptedFile } from './attachments'

/** SDK-free bridge so avatars can load authenticated media without importing the Matrix SDK. */
export type Thumb = (mxc: string, size: number, method?: 'crop' | 'scale') => Promise<string>

let fetcher: Thumb | null = null
// Thumbnails that have arrived, by the same key the loader caches them under: a picture that is drawn again (a row that
// scrolls back into view, the room opened again, the viewer's preview) shows at once instead of flashing a placeholder.
const ready = new Map<string, string>()
const keyOf = (mxc: string, size: number, method: 'crop' | 'scale' = 'crop') => `${mxc}@${size}${method}`

export const setThumbLoader = (f: Thumb) => { fetcher = f; ready.clear() }

/** The original file behind an mxc:// URL, fetched with the access token. */
/** The file behind an attachment; for an encrypted room it is decrypted here (file carries the key). */
export type Original = (mxc: string, file?: EncryptedFile, keep?: boolean) => Promise<Blob>
let original: Original | null = null
// Object URLs of kept originals (the loader keeps those blobs for the session anyway), so a decrypted picture is not
// turned into a new URL, and reloaded by the <img>, every time it is drawn.
const originalUrls = new Map<string, Promise<string>>()
const originalReady = new Map<string, string>()
export const setOriginalLoader = (f: Original) => {
  original = f
  for (const u of originalReady.values()) URL.revokeObjectURL(u)
  originalUrls.clear()
  originalReady.clear()
}
export const originalOf: Original = (mxc, file, keep) => (original ? original(mxc, file, keep) : Promise.reject(new Error('not signed in')))

/** A kept original as an object URL, the same one every time. */
export function originalUrl(mxc: string, file?: EncryptedFile): Promise<string> {
  let hit = originalUrls.get(mxc)
  if (!hit) {
    hit = originalOf(mxc, file).then((b) => {
      const u = URL.createObjectURL(b)
      originalReady.set(mxc, u)
      return u
    })
    hit.catch(() => originalUrls.delete(mxc))
    originalUrls.set(mxc, hit)
  }
  return hit
}
/** The object URL of an original that has already arrived, if any. */
export const originalUrlNow = (mxc: string): string | undefined => originalReady.get(mxc)

export const thumb: Thumb = (mxc, size, method) =>
  fetcher
    ? fetcher(mxc, size, method).then((u) => { ready.set(keyOf(mxc, size, method), u); return u })
    : Promise.reject(new Error('not signed in'))

/** A thumbnail that has already arrived, if any, so it can be drawn in the first frame. */
export const thumbNow = (mxc: string, size: number, method?: 'crop' | 'scale'): string | undefined => ready.get(keyOf(mxc, size, method))

/**
 * The box a picture in the chat takes (it fits 480 by 360 and never grows past its own size), from the width and height
 * its message announces. Reserving it up front keeps the messages around a picture still while it loads. The sender
 * chooses those numbers, so the shape is kept between 1:8 and 8:1: a lie cannot make a picture a line too thin to see
 * or click (the picture is fitted inside the box, never cropped).
 */
export function photoBox(w: number | undefined, h: number | undefined, maxW = 480, maxH = 360): { width: number; ratio: string } | undefined {
  if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return undefined
  const r = Math.min(8, Math.max(1 / 8, w / h))
  let width = Math.min(w, maxW)
  if (width / r > maxH) width = maxH * r
  return { width: Math.max(1, Math.round(width)), ratio: String(Math.round(r * 10_000) / 10_000) }
}
