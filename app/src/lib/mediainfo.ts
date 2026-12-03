// What a picture or a video file looks like, read in the browser before it is sent: its size (so every app can reserve
// its space), and for a video its length and a poster frame. Everything is best effort: a file the browser cannot read
// is simply sent without these details.

export interface ImageInfo { w: number; h: number }
export interface VideoInfo { w: number; h: number; duration: number; poster?: { blob: Blob; w: number; h: number } }

/** Width and height of a picture, or undefined. */
export async function imageInfo(file: Blob): Promise<ImageInfo | undefined> {
  try {
    const bmp = await createImageBitmap(file)
    const out = { w: bmp.width, h: bmp.height }
    bmp.close()
    return out.w > 0 && out.h > 0 ? out : undefined
  } catch {
    return undefined
  }
}

/** The longest side of a poster frame. */
const POSTER = 640

/** Size, length (ms) and a JPEG poster frame of a video, or undefined if the browser cannot play it. */
export function videoInfo(file: Blob, timeout = 8000): Promise<VideoInfo | undefined> {
  if (typeof document === 'undefined') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    let done = false
    const finish = (r: VideoInfo | undefined) => {
      if (done) return
      done = true
      clearTimeout(timer)
      v.removeAttribute('src')
      v.load()
      URL.revokeObjectURL(url)
      resolve(r)
    }
    const timer = setTimeout(() => finish(undefined), timeout)
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    v.onerror = () => finish(undefined)
    v.onloadedmetadata = () => {
      if (!v.videoWidth || !v.videoHeight) return finish(undefined)
      // A frame a little way in is more telling than the very first one, which is often black.
      v.currentTime = Math.min(0.5, Number.isFinite(v.duration) ? v.duration / 3 : 0)
    }
    v.onseeked = () => {
      const base = { w: v.videoWidth, h: v.videoHeight, duration: Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : 0 }
      try {
        const k = Math.min(1, POSTER / Math.max(base.w, base.h))
        const c = document.createElement('canvas')
        c.width = Math.max(1, Math.round(base.w * k))
        c.height = Math.max(1, Math.round(base.h * k))
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
        c.toBlob((blob) => finish({ ...base, poster: blob ? { blob, w: c.width, h: c.height } : undefined }), 'image/jpeg', 0.8)
      } catch {
        finish(base)
      }
    }
    v.src = url
  })
}
