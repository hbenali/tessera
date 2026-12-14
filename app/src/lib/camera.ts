// Helpers for the camera button. SDK-free.
const p2 = (n: number) => String(n).padStart(2, '0')
/** photo-20261214-153042.jpg, in local time. */
export const photoName = (d: Date): string => `photo-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.jpg`
export const canCapture = (): boolean => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
/** The longest side a photo is sent at: a 4K frame is far more than a chat needs and slows the upload. */
export const MAX_SIDE = 2048
export function fit(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h))
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}
