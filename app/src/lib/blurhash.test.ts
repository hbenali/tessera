import { describe, expect, it } from 'vitest'
import { blurhashSize, decodeBlurhash, encodeBlurhash } from './blurhash'

// The example from the reference implementation's README (4 x 3 components).
const SAMPLE = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'

describe('encodeBlurhash', () => {
  // Mean difference over the colour channels (the alpha of a decoded preview is always opaque).
  const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let s = 0, n = 0; for (let i = 0; i < a.length; i++) if (i % 4 !== 3) { s += Math.abs(a[i] - b[i]); n++ } return s / n }
  it('makes a well-formed 4 x 3 hash that decodes back to the picture it came from', () => {
    const px = decodeBlurhash(SAMPLE, 32, 32)!
    const hash = encodeBlurhash(px, 32, 32)
    expect(blurhashSize(hash)).toEqual({ x: 4, y: 3 })
    expect(hash[0]).toBe(SAMPLE[0]) // the component count
    // What the reference implementation (npm blurhash 2) gives for the same pixels.
    expect(hash).toBe('LIHV6ot875tRyZj[WBWq%gj[VsjZ')
    expect(diff(decodeBlurhash(hash, 32, 32)!, px)).toBeLessThan(6)
  })
  it('keeps a plain colour, and where the colours are', () => {
    const w = 16, h = 8
    const px = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) { const left = i % w < w / 2; px.set(left ? [220, 30, 30, 255] : [30, 30, 220, 255], i * 4) }
    const out = decodeBlurhash(encodeBlurhash(px, w, h), w, h)!
    const at = (x: number) => [...out.slice((x + 4 * w) * 4, (x + 4 * w) * 4 + 3)]
    expect(at(1)[0]).toBeGreaterThan(at(1)[2]) // red on the left
    expect(at(w - 2)[2]).toBeGreaterThan(at(w - 2)[0]) // blue on the right
    const flat = new Uint8ClampedArray(32 * 32 * 4).fill(128)
    expect(diff(decodeBlurhash(encodeBlurhash(flat, 32, 32), 32, 32)!, flat)).toBeLessThan(6)
  })
})

describe('blurhash', () => {
  it('reads the size of a well-formed hash', () => expect(blurhashSize(SAMPLE)).toEqual({ x: 4, y: 3 }))
  it('refuses anything malformed', () => {
    for (const bad of [undefined, 42, '', 'short', SAMPLE.slice(0, -1), SAMPLE + 'a', 'LEHV6nWB2yk8pyo0adR*.7kCMdn"', 'x'.repeat(500)]) expect(blurhashSize(bad)).toBeUndefined()
  })
  it('decodes to opaque pixels of the asked size, capped at 64', () => {
    const px = decodeBlurhash(SAMPLE, 8, 6)!
    expect(px.length).toBe(8 * 6 * 4)
    for (let i = 3; i < px.length; i += 4) expect(px[i]).toBe(255)
    expect(decodeBlurhash(SAMPLE, 5000, 5000)!.length).toBe(64 * 64 * 4)
  })
  it('gives the average colour for a hash with only that colour', () => {
    // one component (size flag 0), max AC 0, DC colour #FF0000
    const dc = 0xff0000
    const enc = (v: number, n: number) => { const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~'; let s = ''; for (let i = n - 1; i >= 0; i--) s += C[Math.floor(v / 83 ** i) % 83]; return s }
    const px = decodeBlurhash('00' + enc(dc, 4), 2, 2)!
    expect([px[0], px[1], px[2]]).toEqual([255, 0, 0])
  })
  it('returns nothing for a malformed hash', () => expect(decodeBlurhash('nope')).toBeUndefined())
})
