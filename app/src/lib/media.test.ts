import { describe, expect, it } from 'vitest'
import { photoBox } from './media'

describe('photoBox', () => {
  it('keeps a small picture at its own size', () => expect(photoBox(200, 100)).toEqual({ width: 200, ratio: '2' }))
  it('fits a wide picture to the width', () => expect(photoBox(1920, 1080)).toEqual({ width: 480, ratio: '1.7778' }))
  it('fits a tall picture to the height', () => expect(photoBox(540, 720)).toEqual({ width: 270, ratio: '0.75' }))
  it('fits a big square to the height', () => expect(photoBox(512, 512)).toEqual({ width: 360, ratio: '1' }))
  it('reserves nothing when the size is missing or nonsense', () => {
    for (const [w, h] of [[undefined, 100], [100, undefined], [0, 10], [-5, 10], [NaN, 10], [Infinity, 10]] as const) expect(photoBox(w, h)).toBeUndefined()
  })
  it('a lying size cannot make the picture a line too thin to see', () => {
    expect(photoBox(100_000, 1)).toEqual({ width: 480, ratio: '8' }) // 60px tall, not 0
    expect(photoBox(1, 100_000)).toEqual({ width: 1, ratio: '0.125' }) // its own (tiny) width; 8px tall
    expect(photoBox(1000, 100_000)).toEqual({ width: 45, ratio: '0.125' }) // 360px tall, 45px wide, not a hairline
  })
})
