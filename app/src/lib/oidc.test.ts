import { describe, expect, it } from 'vitest'
import { afterEach, vi } from 'vitest'
import { accountUrl, authorizationUrl, challengeFor, clientMetadata, parseAuthMetadata, readCallback, readTokens, refreshAccount, safeUrl } from './oidc'

const good = {
  issuer: 'https://auth.example.org/',
  authorization_endpoint: 'https://auth.example.org/authorize',
  token_endpoint: 'https://auth.example.org/oauth2/token',
  registration_endpoint: 'https://auth.example.org/oauth2/registration',
  revocation_endpoint: 'https://auth.example.org/oauth2/revoke',
  account_management_uri: 'https://auth.example.org/account/',
  response_types_supported: ['code'],
  response_modes_supported: ['query', 'fragment'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  prompt_values_supported: ['create'],
}

describe('safeUrl', () => {
  it('takes https, and http only on this machine', () => {
    expect(safeUrl('https://a.org/x')).toBe('https://a.org/x')
    expect(safeUrl('http://localhost:8080/x')).toBe('http://localhost:8080/x')
    expect(safeUrl('http://a.org/x')).toBeUndefined()
  })
  it('refuses credentials, fragments, other schemes and non-strings', () => {
    for (const v of ['https://u:p@a.org/', 'https://a.org/#x', 'javascript:alert(1)', 'data:text/html,x', 'not a url', 7, null, 'https://a.org/' + 'x'.repeat(3000)]) expect(safeUrl(v)).toBeUndefined()
  })
})

describe('parseAuthMetadata', () => {
  it('accepts a provider with everything the flow needs', () => {
    const m = parseAuthMetadata(good)!
    expect(m.token_endpoint).toBe(good.token_endpoint)
    expect(m.prompts).toEqual(['create'])
    expect(m.account_management_uri).toBe(good.account_management_uri)
  })
  it.each([
    ['no S256', { code_challenge_methods_supported: ['plain'] }],
    ['no refresh grant', { grant_types_supported: ['authorization_code'] }],
    ['no code grant', { grant_types_supported: ['refresh_token'] }],
    ['no query response mode', { response_modes_supported: ['fragment'] }],
    ['no registration endpoint', { registration_endpoint: undefined }],
    ['a plain-http token endpoint', { token_endpoint: 'http://auth.example.org/token' }],
    ['a script as the authorization endpoint', { authorization_endpoint: 'javascript:alert(1)' }],
  ])('refuses %s', (_n, patch) => expect(parseAuthMetadata({ ...good, ...patch })).toBeUndefined())
  it('refuses what is not an object', () => {
    for (const v of [null, undefined, 'x', 3, []]) expect(parseAuthMetadata(v)).toBeUndefined()
  })
  it('drops an account page that is not a safe address, and keeps the rest', () => {
    expect(parseAuthMetadata({ ...good, account_management_uri: 'javascript:x' })?.account_management_uri).toBeUndefined()
  })
})

describe('PKCE', () => {
  it('derives the challenge the way RFC 7636 says', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })
})

describe('authorizationUrl', () => {
  const meta = parseAuthMetadata(good)!
  const u = new URL(authorizationUrl({ meta, clientId: 'cid', redirectUri: 'https://t.example/', state: 'st', challenge: 'ch', deviceId: 'ABCDEF1234' }))
  it('asks for a code with PKCE, in the query, for this device', () => {
    expect(u.origin + u.pathname).toBe('https://auth.example.org/authorize')
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: 'cid', response_type: 'code', response_mode: 'query', redirect_uri: 'https://t.example/',
      scope: 'openid urn:matrix:client:api:* urn:matrix:client:device:ABCDEF1234', state: 'st', code_challenge: 'ch', code_challenge_method: 'S256',
    })
  })
  it('adds the prompt only when asked', () => {
    expect(new URL(authorizationUrl({ meta, clientId: 'c', redirectUri: 'https://t.example/', state: 's', challenge: 'h', deviceId: 'D', prompt: 'create' })).searchParams.get('prompt')).toBe('create')
    expect(u.searchParams.has('prompt')).toBe(false)
  })
})

describe('clientMetadata', () => {
  it('is a public web client that refreshes, with URIs on its own host', () => {
    const m = clientMetadata('https://t.example', 'https://t.example/')
    expect(m).toMatchObject({ application_type: 'web', token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], redirect_uris: ['https://t.example/'] })
    for (const k of ['client_uri', 'logo_uri'] as const) expect(new URL(m[k]).host).toBe('t.example')
  })
})

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k), has: (k: string) => m.has(k) }
}
const pending = JSON.stringify({ baseUrl: 'https://hs.example', meta: parseAuthMetadata(good), clientId: 'cid', redirectUri: 'https://t.example/', verifier: 'v', deviceId: 'D' })

describe('readCallback', () => {
  it('is not a callback without a state we made (a stranger cannot finish a sign-in)', () => {
    const s = store()
    expect(readCallback('https://t.example/?code=c&state=forged', s)).toBeNull()
    expect(readCallback('https://t.example/?code=c', s)).toBeNull()
    expect(readCallback('https://t.example/#/room/!a', s)).toBeNull()
  })
  it('hands back the code with what was saved, and uses the state up', () => {
    const s = store({ 'tessera.oidc.pending.st': pending })
    const r = readCallback('https://t.example/?code=abc&state=st', s)
    expect(r).toMatchObject({ code: 'abc', pending: { clientId: 'cid', verifier: 'v' } })
    expect(s.has('tessera.oidc.pending.st')).toBe(false)
    expect(readCallback('https://t.example/?code=abc&state=st', s)).toBeNull() // replayed
  })
  it('reports the provider\'s error, and still uses the state up', () => {
    const s = store({ 'tessera.oidc.pending.st': pending })
    expect(readCallback('https://t.example/?error=access_denied&error_description=No+thanks&state=st', s)).toEqual({ error: 'No thanks' })
    expect(s.has('tessera.oidc.pending.st')).toBe(false)
  })
  it('refuses an answer that says another provider made it (RFC 9207), and uses the state up', () => {
    const s = store({ 'tessera.oidc.pending.st': pending })
    expect(readCallback('https://t.example/?code=c&state=st&iss=https%3A%2F%2Fevil.example%2F', s)).toEqual({ error: 'The sign-in answer came from another provider' })
    expect(s.has('tessera.oidc.pending.st')).toBe(false)
    expect(readCallback('https://t.example/?code=c&state=st&iss=https%3A%2F%2Fauth.example.org%2F', store({ 'tessera.oidc.pending.st': pending }))).toMatchObject({ code: 'c' })
  })
  it('refuses a missing code and a damaged or unsafe saved record', () => {
    expect(readCallback('https://t.example/?state=st', store({ 'tessera.oidc.pending.st': pending }))).toMatchObject({ error: expect.any(String) })
    expect(readCallback('https://t.example/?code=c&state=st', store({ 'tessera.oidc.pending.st': '{nope' }))).toMatchObject({ error: expect.any(String) })
    expect(readCallback('https://t.example/?code=c&state=st', store({ 'tessera.oidc.pending.st': JSON.stringify({ verifier: 'v' }) }))).toMatchObject({ error: expect.any(String) })
  })
})

describe('readTokens', () => {
  it('reads the tokens and when the access token ends', () => {
    expect(readTokens({ access_token: 'a', refresh_token: 'r', token_type: 'Bearer', expires_in: 300 }, 1000)).toEqual({ accessToken: 'a', refreshToken: 'r', expiresAt: 301000 })
    expect(readTokens({ access_token: 'a', token_type: 'bearer' })).toEqual({ accessToken: 'a', refreshToken: undefined, expiresAt: undefined })
  })
  it('refuses a missing, oversized or non-bearer token', () => {
    for (const v of [null, {}, { access_token: '' }, { access_token: 5 }, { access_token: 'x'.repeat(5000) }, { access_token: 'a', token_type: 'mac' }]) expect(() => readTokens(v)).toThrow()
  })
})

describe('accountUrl', () => {
  it('links to the provider\'s account page, with the action if asked', () => {
    expect(accountUrl({ account_management_uri: 'https://auth.example.org/account/' })).toBe('https://auth.example.org/account/')
    expect(accountUrl({ account_management_uri: 'https://auth.example.org/account/' }, 'org.matrix.sessions_list')).toBe('https://auth.example.org/account/?action=org.matrix.sessions_list')
    expect(accountUrl({})).toBeUndefined()
    expect(accountUrl(undefined)).toBeUndefined()
  })
})

describe('refreshAccount', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('posts the refresh token to the endpoint saved at sign-in only', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'a2', refresh_token: 'r2', token_type: 'Bearer', expires_in: 60 })))
    vi.stubGlobal('fetch', fetchMock)
    const t = await refreshAccount({ tokenEndpoint: 'https://auth.example.org/oauth2/token', clientId: 'cid', refreshToken: 'r1' })
    expect(t).toMatchObject({ accessToken: 'a2', refreshToken: 'r2' })
    expect(fetchMock).toHaveBeenCalledTimes(1) // no homeserver lookup that could name another endpoint
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe('https://auth.example.org/oauth2/token')
  })
  it('refuses without a safe saved endpoint, before sending anything', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    for (const tokenEndpoint of [undefined, 'http://evil.example/token', 'javascript:x']) await expect(refreshAccount({ tokenEndpoint, clientId: 'c', refreshToken: 'r' })).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
