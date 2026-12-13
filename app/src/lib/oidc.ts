// Sign-in through the homeserver's OpenID Connect provider (Matrix "native OAuth 2.0": MSC2964/2965/2967, the Matrix
// Authentication Service). Authorization code with PKCE, a public client registered on the fly, refresh tokens.
// SDK-free so the sign-in page stays light; once signed in, the SDK refreshes and revokes the tokens by itself.
// Everything the provider and the homeserver say is untrusted input: endpoints must be https (or loopback http).

export interface OidcMeta {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint: string
  revocation_endpoint: string
  account_management_uri?: string
  /** Prompt values the provider supports ("create" starts the sign-up page). */
  prompts: string[]
}

export interface OidcTokens {
  accessToken: string
  refreshToken?: string
  /** When the access token stops working (ms since epoch), if the provider said. */
  expiresAt?: number
}

interface Pending {
  baseUrl: string
  meta: OidcMeta
  clientId: string
  redirectUri: string
  verifier: string
  deviceId: string
}

const PENDING_PREFIX = 'tessera.oidc.pending.'
const CLIENTS_KEY = 'tessera.oidc.clients'

const isLoopback = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]'

/** An https URL (http only for this machine, for development), or undefined. No credentials, no fragment. */
export function safeUrl(v: unknown, max = 2048): string | undefined {
  if (typeof v !== 'string' || v.length > max) return undefined
  try {
    const u = new URL(v)
    if (u.username || u.password || u.hash) return undefined
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) return undefined
    return u.href
  } catch {
    return undefined
  }
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50) : [])

/** Read the homeserver's `auth_metadata` answer. Undefined unless it describes a provider Tessera can sign in with. */
export function parseAuthMetadata(json: unknown): OidcMeta | undefined {
  const j = json as Record<string, unknown> | null
  if (!j || typeof j !== 'object') return undefined
  const issuer = safeUrl(j.issuer)
  const authorization_endpoint = safeUrl(j.authorization_endpoint)
  const token_endpoint = safeUrl(j.token_endpoint)
  const registration_endpoint = safeUrl(j.registration_endpoint)
  const revocation_endpoint = safeUrl(j.revocation_endpoint)
  if (!issuer || !authorization_endpoint || !token_endpoint || !registration_endpoint || !revocation_endpoint) return undefined
  // Everything the flow depends on must be offered: the code grant with PKCE S256, refresh tokens, the query response mode.
  if (!strs(j.response_types_supported).includes('code')) return undefined
  if (!strs(j.response_modes_supported).includes('query')) return undefined
  if (!strs(j.code_challenge_methods_supported).includes('S256')) return undefined
  const grants = strs(j.grant_types_supported)
  if (!grants.includes('authorization_code') || !grants.includes('refresh_token')) return undefined
  return { issuer, authorization_endpoint, token_endpoint, registration_endpoint, revocation_endpoint, account_management_uri: safeUrl(j.account_management_uri), prompts: strs(j.prompt_values_supported) }
}

/** Does this homeserver delegate sign-in to a provider? Undefined when not (or when it cannot be reached). */
export async function fetchAuthMetadata(baseUrl: string): Promise<OidcMeta | undefined> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/_matrix/client/v1/auth_metadata`, { signal: AbortSignal.timeout(8000) })
    return res.ok ? parseAuthMetadata(await res.json()) : undefined
  } catch {
    return undefined
  }
}

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const random = (bytes: number) => b64url(crypto.getRandomValues(new Uint8Array(bytes)))
/** Letters and digits only: a device id ends up in an OAuth scope, so it must not need escaping. */
const deviceIdentifier = () => random(12).replace(/[^A-Za-z0-9]/g, 'x').slice(0, 10).toUpperCase()

export async function challengeFor(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

/** What this app tells the provider about itself. client_uri is the app's own address; every other URI shares its host. */
export function clientMetadata(origin: string, redirectUri: string) {
  return {
    client_name: 'Tessera',
    client_uri: origin + '/',
    logo_uri: origin + '/icon-512.png',
    redirect_uris: [redirectUri],
    application_type: 'web',
    response_types: ['code'],
    grant_types: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_method: 'none',
  }
}

const readClients = (): Record<string, string> => {
  try {
    const v = JSON.parse(localStorage.getItem(CLIENTS_KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

/** The client id this browser registered with a provider for this address (registered once, then remembered). */
async function clientIdFor(meta: OidcMeta, redirectUri: string): Promise<string> {
  // keyed on where the registration went too: a homeserver naming a known issuer cannot make us send its client id elsewhere
  const key = `${meta.issuer} ${meta.registration_endpoint} ${redirectUri}`
  const known = readClients()[key]
  if (typeof known === 'string' && known) return known
  const res = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(clientMetadata(location.origin, redirectUri)),
    signal: AbortSignal.timeout(10000),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok || typeof j.client_id !== 'string' || !j.client_id) throw new Error('The sign-in provider did not accept this app')
  try { localStorage.setItem(CLIENTS_KEY, JSON.stringify({ ...readClients(), [key]: j.client_id })) } catch { /* registered again next time */ }
  return j.client_id
}

/** The page the provider sends people back to: this one, with no hash (the app's routes live there). */
export const redirectUri = () => location.origin + location.pathname

export function authorizationUrl(p: { meta: OidcMeta; clientId: string; redirectUri: string; state: string; challenge: string; deviceId: string; prompt?: string }): string {
  const u = new URL(p.meta.authorization_endpoint)
  u.searchParams.set('client_id', p.clientId)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('response_mode', 'query')
  u.searchParams.set('redirect_uri', p.redirectUri)
  u.searchParams.set('scope', `openid urn:matrix:client:api:* urn:matrix:client:device:${p.deviceId}`)
  u.searchParams.set('state', p.state)
  u.searchParams.set('code_challenge', p.challenge)
  u.searchParams.set('code_challenge_method', 'S256')
  if (p.prompt) u.searchParams.set('prompt', p.prompt)
  return u.href
}

/** Go to the provider's sign-in (or, with `create`, sign-up) page. It sends us back with ?code=&state=. */
export async function beginOidc(baseUrl: string, meta: OidcMeta, create = false): Promise<void> {
  const uri = redirectUri()
  const clientId = await clientIdFor(meta, uri)
  const verifier = random(48)
  const state = random(24)
  const deviceId = deviceIdentifier()
  const pending: Pending = { baseUrl, meta, clientId, redirectUri: uri, verifier, deviceId }
  sessionStorage.setItem(PENDING_PREFIX + state, JSON.stringify(pending))
  location.href = authorizationUrl({ meta, clientId, redirectUri: uri, state, challenge: await challengeFor(verifier), deviceId, prompt: create && meta.prompts.includes('create') ? 'create' : undefined })
}

export type Callback = { code: string; pending: Pending } | { error: string }

/** The provider's way back, if this URL is one: the code with the state we made, or the error it gave. Null otherwise. */
export function readCallback(href: string, storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): Callback | null {
  const url = new URL(href)
  const state = url.searchParams.get('state')
  if (!state || state.length > 200) return null
  const raw = storage.getItem(PENDING_PREFIX + state)
  if (!raw) return null // not ours: a stranger's link cannot finish a sign-in it did not start
  storage.removeItem(PENDING_PREFIX + state)
  const error = url.searchParams.get('error')
  // RFC 9207: a provider that says who answered must be the one we asked
  const iss = url.searchParams.get('iss')
  if (iss) { try { if (new URL(JSON.parse(raw).meta.issuer).href !== new URL(iss).href) return { error: 'The sign-in answer came from another provider' } } catch { return { error: 'The sign-in could not be finished' } } }
  if (error) return { error: url.searchParams.get('error_description')?.slice(0, 300) || error.slice(0, 100) }
  const code = url.searchParams.get('code')
  if (!code || code.length > 4096) return { error: 'The sign-in provider sent no code' }
  try {
    const p = JSON.parse(raw) as Pending
    const ok = p && typeof p.verifier === 'string' && typeof p.clientId === 'string' && typeof p.redirectUri === 'string' && typeof p.deviceId === 'string' && typeof p.baseUrl === 'string' && safeUrl(p.meta?.token_endpoint)
    return ok ? { code, pending: p } : { error: 'The sign-in could not be finished' }
  } catch {
    return { error: 'The sign-in could not be finished' }
  }
}

/** Read a token answer. Anything that is not a bearer access token is refused. */
export function readTokens(json: unknown, now = Date.now()): OidcTokens {
  const j = json as Record<string, unknown> | null
  if (!j || typeof j.access_token !== 'string' || !j.access_token || j.access_token.length > 4096) throw new Error('The sign-in provider sent no access token')
  if (typeof j.token_type === 'string' && j.token_type.toLowerCase() !== 'bearer') throw new Error('The sign-in provider sent an unsupported token')
  const refreshToken = typeof j.refresh_token === 'string' && j.refresh_token && j.refresh_token.length <= 4096 ? j.refresh_token : undefined
  const expiresAt = typeof j.expires_in === 'number' && j.expires_in > 0 ? now + j.expires_in * 1000 : undefined
  return { accessToken: j.access_token, refreshToken, expiresAt }
}

async function tokenRequest(meta: Pick<OidcMeta, 'token_endpoint'>, form: Record<string, string>): Promise<OidcTokens> {
  const res = await fetch(meta.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(15000),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(typeof j.error_description === 'string' ? j.error_description.slice(0, 300) : 'The sign-in failed'), { status: res.status, code: j.error })
  return readTokens(j)
}

export const exchangeCode = (c: { code: string; pending: Pending }) =>
  tokenRequest(c.pending.meta, { grant_type: 'authorization_code', code: c.code, redirect_uri: c.pending.redirectUri, client_id: c.pending.clientId, code_verifier: c.pending.verifier })

/**
 * Refresh without the SDK, for an account that is not the open one (the open account's client refreshes its own).
 * The provider rotates refresh tokens: the caller must save the new one, and only one party may use a given token.
 */
export async function refreshAccount(a: { tokenEndpoint?: string; clientId: string; refreshToken: string }): Promise<OidcTokens> {
  // The endpoint seen at sign-in, never one the homeserver names now: the refresh token is for the provider alone.
  const endpoint = safeUrl(a.tokenEndpoint)
  if (!endpoint) throw new Error('This session has no sign-in provider on record')
  return tokenRequest({ token_endpoint: endpoint }, { grant_type: 'refresh_token', refresh_token: a.refreshToken, client_id: a.clientId })
}

/** Who the new access token belongs to: the user and the device the provider made for it. */
export async function whoami(baseUrl: string, accessToken: string): Promise<{ userId: string; deviceId: string }> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/_matrix/client/v3/account/whoami`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) })
  const j = await res.json().catch(() => ({}))
  if (!res.ok || typeof j.user_id !== 'string' || typeof j.device_id !== 'string') throw new Error('The homeserver did not accept the new session')
  return { userId: j.user_id, deviceId: j.device_id }
}

/** A link to the provider's own page for an action (its account page, session list, password change). Undefined if none. */
export function accountUrl(meta: Pick<OidcMeta, 'account_management_uri'> | undefined, action?: string): string | undefined {
  if (!meta?.account_management_uri) return undefined
  const u = new URL(meta.account_management_uri)
  if (action) u.searchParams.set('action', action)
  return u.href
}
