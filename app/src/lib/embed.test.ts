import { expect, it } from 'vitest'
import { embedderOrigin, parseOrigins, participants, shouldPost } from './embed'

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
  expect(participants('room', true, me, [me, '@jane:chat.example'])).toEqual({ kind: 'dm', partners: ['@jane:chat.example'] })
  expect(participants('room', true, me, ['@jane:chat.example'])).toEqual({ kind: 'dm', partners: ['@jane:chat.example'] })
})

it('a server name with a port is still a person', () => {
  expect(participants('room', true, me, ['@jane:chat.example:8448'])).toEqual({ kind: 'dm', partners: ['@jane:chat.example:8448'] })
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
