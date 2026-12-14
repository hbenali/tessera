// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runAi } from './ai'

// A real HTTP server standing in for the model: the request goes through the real fetch.
let srv: Server, base = '', seen: { auth?: string; body?: { model: string; messages: { role: string; content: string }[] }; url?: string } = {}
beforeAll(async () => {
  srv = createServer((req, res) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => {
      seen = { auth: req.headers.authorization, url: req.url, body: JSON.parse(b) }
      if (req.url?.startsWith('/redir')) { res.statusCode = 307; res.setHeader('Location', `/v1/chat/completions`); res.end(); return }
      if (req.headers.authorization === 'Bearer bad') { res.statusCode = 401; res.end('{}'); return }
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: ' Bonjour <b>x</b> ' } }] }))
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`
})
afterAll(() => { srv.close() })

describe('runAi against a real HTTP server', () => {
  it('translates, sending the key as a header and the text fenced', async () => {
    const out = await runAi({ url: base, key: 'k1', model: 'm' }, { kind: 'translate', to: 'French' }, 'hello')
    expect(out).toBe('Bonjour <b>x</b>') // returned as plain text: the UI renders it as text, never as HTML
    expect(seen.url).toBe('/v1/chat/completions')
    expect(seen.auth).toBe('Bearer k1')
    expect(seen.body?.model).toBe('m')
    expect(seen.body?.messages[1].content).toBe('<<<TEXT\nhello\nTEXT>>>')
  })
  it('reports a refused key without echoing it', async () => {
    await expect(runAi({ url: base, key: 'bad', model: 'm' }, { kind: 'rewrite', style: 'fix' }, 'a')).rejects.toThrow(/^The assistant refused the key$/)
  })
  it('does not follow a redirect, which would carry the text somewhere else', async () => {
    seen = {}
    await expect(runAi({ url: base.replace('/v1', '/redir'), key: 'k1', model: 'm' }, { kind: 'compose' }, 'secret text')).rejects.toThrow('Could not reach the assistant')
  })
  it('reports an unreachable server', async () => {
    await expect(runAi({ url: 'http://127.0.0.1:1/v1', key: '', model: 'm' }, { kind: 'compose' }, 'a')).rejects.toThrow('Could not reach the assistant')
  })
})
