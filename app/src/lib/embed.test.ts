import { expect, it } from 'vitest'
import { MAX_GROUP, cleanTitle, embedderOrigin, parseOrigins, participants, shouldPost } from './embed'

const HOST = 'https://host.example'
const ALLOWED = [HOST]

const me = '@me:chat.example'

it('names the embedder from the ancestor origin, else from the referrer', () => {
  expect(embedderOrigin(HOST, '')).toBe(HOST)
  expect(embedderOrigin(undefined, `${HOST}/`)).toBe(HOST)
  expect(embedderOrigin(undefined, `${HOST}/portal/x?y=1`)).toBe(HOST)
  expect(embedderOrigin(undefined, 'not a url')).toBe('')
  expect(embedderOrigin(undefined, '')).toBe('')
  // the ancestor wins: a spoofable referrer is only a fallback for browsers without ancestorOrigins
  expect(embedderOrigin('https://evil.example', `${HOST}/`)).toBe('https://evil.example')
})

it('posts only to an exact allowed origin, and never from the top window', () => {
  expect(shouldPost(true, HOST, ALLOWED)).toBe(true)
  expect(shouldPost(false, HOST, ALLOWED)).toBe(false)
  for (const o of ['', 'https://evil.example', `${HOST}.evil.example`, 'http://host.example', `${HOST}:8443`, 'null', 'https://sub.host.example']) expect(shouldPost(true, o, ALLOWED), o).toBe(false)
  expect(shouldPost(true, HOST, [])).toBe(false) // nothing allowed (the default build): nothing is ever sent
})

it('reads the allowed origins from a setting, keeping only http(s) origins', () => {
  expect(parseOrigins(undefined)).toEqual([])
  expect(parseOrigins('')).toEqual([])
  expect(parseOrigins(' https://a.example , http://localhost:8080/path?x=1 ')).toEqual(['https://a.example', 'http://localhost:8080'])
  expect(parseOrigins('javascript:alert(1),*,https://*.a.example,not a url,ftp://a.example')).toEqual([])
})

it('a direct chat with one other person gives that person and nothing else', () => {
  expect(participants('room', true, me, [me, '@jane:chat.example'])).toEqual({ kind: 'dm', partners: ['@jane:chat.example'], room: 'room' })
  expect(participants('room', true, me, ['@jane:chat.example'])).toEqual({ kind: 'dm', partners: ['@jane:chat.example'], room: 'room' })
})

it('a server name with a port is still a person', () => {
  expect(participants('room', true, me, ['@jane:chat.example:8448'])).toEqual({ kind: 'dm', partners: ['@jane:chat.example:8448'], room: 'room' })
})

it('a direct chat that is not one-to-one is a group, and sends no ids', () => {
  expect(participants('room', true, me, [me])).toEqual({ kind: 'group', partners: [] }) // the other person left
  expect(participants('room', true, me, [me, '@a:s', '@b:s'])).toEqual({ kind: 'group', partners: [] })
  expect(participants('room', true, me, [])).toEqual({ kind: 'group', partners: [] })
})

it('a room that is not a direct chat is a group, whoever is in it', () => {
  expect(participants('room', false, me, [me, '@a:s'])).toEqual({ kind: 'group', partners: [] })
})

it('no room open is none', () => {
  expect(participants(null, false, me, [])).toEqual({ kind: 'none', partners: [] })
  expect(participants(null, true, me, [me, '@a:s'])).toEqual({ kind: 'none', partners: [] })
})

it('a malformed partner id is not sent', () => {
  expect(participants('room', true, me, ['not an id'])).toEqual({ kind: 'group', partners: [] })
  expect(participants('room', true, me, ['@a:s'.padEnd(600, 'x')])).toEqual({ kind: 'group', partners: [] })
})

const G = (joined: string[], title = 'Team') => ({ joined, title })

it('a group gives its room, its name and its other joined members', () => {
  expect(participants('!r:s', false, me, [me, '@a:s', '@b:s'], G([me, '@a:s', '@b:s'], 'Project X'))).toEqual({ kind: 'group', partners: ['@a:s', '@b:s'], room: '!r:s', title: 'Project X' })
})

it('a group names only joined members, never twice, never itself, never a malformed id', () => {
  const r = participants('!r:s', false, me, [], G([me, '@a:s', '@a:s', 'not an id', '@b:s']))
  expect(r.partners).toEqual(['@a:s', '@b:s'])
})

it('a group with nobody else, too many people or an odd room id names nobody', () => {
  expect(participants('!r:s', false, me, [], G([me]))).toEqual({ kind: 'group', partners: [] })
  const many = Array.from({ length: MAX_GROUP + 1 }, (_, i) => `@u${i}:s`)
  expect(participants('!r:s', false, me, [], G(many))).toEqual({ kind: 'group', partners: [] })
  expect(participants('!r:s', false, me, [], G(many.slice(0, MAX_GROUP))).partners).toHaveLength(MAX_GROUP)
  expect(participants('a room', false, me, [], G(['@a:s']))).toEqual({ kind: 'group', partners: [] })
  expect(participants('!r'.padEnd(300, 'x'), false, me, [], G(['@a:s']))).toEqual({ kind: 'group', partners: [] })
})

it('a direct chat reports its room but never a name', () => {
  expect(participants('!r:s', true, me, [me, '@a:s'], G(['@a:s'], 'Jane'))).toEqual({ kind: 'dm', partners: ['@a:s'], room: '!r:s' })
  expect(participants('a room', true, me, [me, '@a:s'])).toEqual({ kind: 'group', partners: [] }) // an odd room id: nobody is named
})

it('a room name is cleaned for a call title', () => {
  expect(cleanTitle('  Project\u0000 X \n\t Team  ')).toBe('Project X Team')
  expect(cleanTitle('x'.repeat(300))).toHaveLength(100)
  expect(cleanTitle(undefined)).toBe('')
  expect(cleanTitle('a'.repeat(99) + ' b')).toBe('a'.repeat(99)) // cut at a space: no trailing space
  expect(cleanTitle('CEO\u202e urgent\u200b!')).toBe('CEO urgent!') // bidi and zero-width characters out
  expect(participants('!r:s', false, me, [], G(['@a:s'], '\u0007\u0007'))).toMatchObject({ title: 'Tessera' })
})
