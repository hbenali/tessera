import { describe, expect, it } from 'vitest'
import { fit, photoName } from './camera'

describe('photoName', () => {
  it('is dated, zero padded, local time', () => expect(photoName(new Date(2026, 0, 5, 3, 4, 9))).toBe('photo-20260105-030409.jpg'))
})
describe('fit', () => {
  it('leaves a small frame alone', () => expect(fit(1280, 720)).toEqual({ w: 1280, h: 720 }))
  it('scales the long side down, keeping the ratio', () => { expect(fit(4096, 2160)).toEqual({ w: 2048, h: 1080 }); expect(fit(2160, 4096)).toEqual({ w: 1080, h: 2048 }) })
  it('never returns zero', () => expect(fit(1, 100000)).toEqual({ w: 1, h: 2048 }))
})
