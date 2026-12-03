import { describe, expect, it } from 'vitest'
import { parseMatrixLink, parseMatrixTo, parseMatrixToHash, parseMatrixUri } from './matrixuri'

describe('parseMatrixTo', () => {
  it('reads a room alias, a room id with via servers, a message and a person', () => {
    expect(parseMatrixTo('https://matrix.to/#/#extensions:gnome.org')).toEqual({ kind: 'room', ref: '#extensions:gnome.org', event: undefined, via: [] })
    expect(parseMatrixTo('https://matrix.to/#/%23extensions%3Agnome.org')).toMatchObject({ ref: '#extensions:gnome.org' })
    expect(parseMatrixTo('https://matrix.to/#/!abc:example.org?via=a.org&via=b.org')).toEqual({ kind: 'room', ref: '!abc:example.org', event: undefined, via: ['a.org', 'b.org'] })
    expect(parseMatrixTo('https://matrix.to/#/!abc:example.org/$Ev_t-1?via=a.org')).toEqual({ kind: 'room', ref: '!abc:example.org', event: '$Ev_t-1', via: ['a.org'] })
    expect(parseMatrixTo('https://matrix.to/#/%21abc%3Aexample.org/%24Ev_t-1')).toMatchObject({ ref: '!abc:example.org', event: '$Ev_t-1' })
    expect(parseMatrixTo('https://matrix.to/#/@ann:example.org')).toEqual({ kind: 'user', id: '@ann:example.org' })
    expect(parseMatrixTo('https://MATRIX.TO/#/#room:example.org:8448/')).toMatchObject({ ref: '#room:example.org:8448' })
  })
  it('takes a room id of room version 12, which has no server part', () => {
    const id = '!' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v'
    expect(parseMatrixTo(`https://matrix.to/#/${encodeURIComponent(id)}?via=example.org`)).toMatchObject({ ref: id, via: ['example.org'] })
  })
  it('refuses other hosts and anything malformed', () => {
    for (const bad of ['', 'matrix.to/#/#a:b.org', 'https://evil.org/#/#a:b.org', 'https://matrix.to.evil.org/#/#a:b.org', 'https://u:p@matrix.to/#/#a:b.org', 'javascript:alert(1)//matrix.to/#/#a:b', 'https://matrix.to/#/', 'https://matrix.to/#/room:b.org', 'https://matrix.to/#/#noserver', 'https://matrix.to/#/@ann:b.org/x', 'https://matrix.to/#/#a:b.org/notanevent', 'https://matrix.to/#/#a:b.org/$e/extra', 'https://matrix.to/#/#a:ex ample.org', 'https://matrix.to/#/%E0%A4%A', 'https://matrix.to/#/+group:b.org', 'https://matrix.to/#/#a:b.org//$e']) expect(parseMatrixTo(bad), bad).toBeNull()
    expect(parseMatrixTo('https://matrix.to/#/#' + 'a'.repeat(700) + ':b.org')).toBeNull()
  })
})

describe('parseMatrixToHash', () => {
  it('reads Tessera\'s own address in the matrix.to shape, and leaves its room routes alone', () => {
    expect(parseMatrixToHash('#/#extensions:gnome.org')).toMatchObject({ kind: 'room', ref: '#extensions:gnome.org' })
    expect(parseMatrixToHash('#/room/!abc:example.org')).toBeNull()
    expect(parseMatrixToHash('')).toBeNull()
  })
})

describe('parseMatrixLink', () => {
  it('takes every form: matrix:, matrix.to and a bare id', () => {
    expect(parseMatrixLink('matrix:r/room:example.org')).toMatchObject({ ref: '#room:example.org' })
    expect(parseMatrixLink(' https://matrix.to/#/#extensions:gnome.org ')).toMatchObject({ ref: '#extensions:gnome.org' })
    expect(parseMatrixLink('#extensions:gnome.org')).toMatchObject({ kind: 'room', ref: '#extensions:gnome.org' })
    expect(parseMatrixLink('@ann:example.org')).toEqual({ kind: 'user', id: '@ann:example.org' })
    for (const bad of ['', 'hello', 'https://example.org/#/#a:b.org', '#a:b.org/x', 'room:example.org']) expect(parseMatrixLink(bad), bad).toBeNull()
  })
})

describe('parseMatrixUri', () => {
  it('reads a room alias, a room id, and an event in a room', () => {
    expect(parseMatrixUri('matrix:r/room:example.org')).toEqual({ kind: 'room', ref: '#room:example.org', event: undefined, via: [] })
    expect(parseMatrixUri('matrix:roomid/abc123:example.org?via=a.org&via=b.org')).toEqual({ kind: 'room', ref: '!abc123:example.org', event: undefined, via: ['a.org', 'b.org'] })
    expect(parseMatrixUri('matrix:roomid/abc:example.org/e/Xyz_-12')).toMatchObject({ ref: '!abc:example.org', event: '$Xyz_-12' })
  })
  it('reads a person, and the web+matrix form, and the // form', () => {
    expect(parseMatrixUri('matrix:u/ann:example.org')).toEqual({ kind: 'user', id: '@ann:example.org' })
    expect(parseMatrixUri('web+matrix:u/ann:example.org:8448')).toEqual({ kind: 'user', id: '@ann:example.org:8448' })
    expect(parseMatrixUri('matrix://example.org/r/room:example.org')).toMatchObject({ ref: '#room:example.org' })
    expect(parseMatrixUri('matrix:r/caf%C3%A9:example.org')).toMatchObject({ ref: '#café:example.org' })
  })
  it('refuses anything malformed, so a link can only open a screen', () => {
    for (const bad of ['', 'https://matrix.to/#/#a:b', 'matrix:x/a:b', 'matrix:r/noserver', 'matrix:r/a:b c', 'matrix:r/a:b/e', 'matrix:r/a:b/x/y', 'matrix:u/<script>:evil.org', 'matrix:u/ann:ex ample.org', 'matrix:r/a:b/e/%24bad%24', 'matrix:r/%E0%A4%A:b', 'matrix:u/a:b/extra']) expect(parseMatrixUri(bad), bad).toBeNull()
    expect(parseMatrixUri('matrix:r/' + 'a'.repeat(700) + ':b.org')).toBeNull()
  })
  it('drops a via that is not a server name', () => {
    expect(parseMatrixUri('matrix:r/a:b.org?via=ok.org&via=bad%20host&via=javascript:x')).toMatchObject({ via: ['ok.org'] })
  })
})
