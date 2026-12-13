// Sign-in through a real Matrix Authentication Service. Needs a homeserver delegating to one (see README, "OIDC test"):
// OIDC_USER / OIDC_PASSWORD name an account on it, SYNAPSE_URL points at the homeserver, and the provider's
// access_token_ttl is 60 seconds so the renewal can be seen. Skipped when OIDC_USER is not set.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { SYNAPSE, app, launch } from './lib.mjs'

const user = process.env.OIDC_USER
const password = process.env.OIDC_PASSWORD

describe('sign-in through the homeserver provider (OIDC)', { skip: !user && 'OIDC_USER is not set' }, () => {
  let server, browser, page
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('tessera.session') ?? 'null'))
  before(async () => {
    server = await app()
    browser = await launch()
    page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  })
  after(async () => {
    await browser?.close()
    server?.stop()
  })

  it('goes to the provider, comes back signed in, and keeps the address clean', async () => {
    await page.goto(server.url)
    await page.getByLabel('Homeserver').fill(SYNAPSE)
    await page.getByText('signs you in on its own page').waitFor()
    assert.equal(await page.getByLabel('Password').count(), 0) // no password form: the provider asks for it
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.locator('input[name=username]').fill(user)
    await page.locator('input[name=password]').fill(password)
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(/\/consent\//)
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('navigation', { name: 'Rooms' }).waitFor({ timeout: 30_000 })
    const url = new URL(page.url())
    assert.equal(url.search, '') // no code or state left behind
    const s = await saved()
    assert.match(s.userId, new RegExp(`^@${user}:`))
    assert.ok(s.accessToken && s.refreshToken && s.clientId, 'the session keeps its refresh token and client id')
  })

  it('renews the short-lived access token by itself and keeps working', async () => {
    const before = await saved()
    // a minute is the shortest lifetime the provider allows: wait it out, then do something that needs the server
    await page.waitForTimeout(75_000)
    await page.reload()
    await page.getByRole('navigation', { name: 'Rooms' }).waitFor({ timeout: 30_000 })
    await page.waitForFunction((old) => JSON.parse(localStorage.getItem('tessera.session')).accessToken !== old, before.accessToken, { timeout: 60_000 })
    const after = await saved()
    assert.notEqual(after.refreshToken, before.refreshToken, 'refresh tokens rotate')
    const who = await fetch(`${SYNAPSE}/_matrix/client/v3/account/whoami`, { headers: { Authorization: `Bearer ${after.accessToken}` } })
    assert.ok(who.ok, 'the saved access token works')
    const accounts = await page.evaluate(() => JSON.parse(localStorage.getItem('tessera.accounts')))
    assert.equal(accounts[0].accessToken, after.accessToken, 'the account list holds the same renewed token')
  })

  it('points sessions and account management at the provider', async () => {
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('tab', { name: 'Account' }).click()
    const link = page.getByRole('link', { name: 'Manage your account' })
    await link.waitFor()
    assert.match(await link.getAttribute('href'), /^https?:\/\/localhost:8080\/account/)
    assert.equal(await page.getByText('Change password').count(), 0)
    await page.getByRole('tab', { name: 'Sessions' }).click()
    await page.getByRole('link', { name: 'Manage sessions' }).waitFor()
    assert.equal(await page.getByRole('button', { name: /^Sign out/ }).count(), 0)
  })

  it('signs out, revoking the token at the provider', async () => {
    const token = (await saved()).accessToken
    await page.getByRole('tab', { name: 'Account' }).click()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click() // the first press only arms it
    await page.getByRole('button', { name: /press again to sign out/i }).click()
    await page.getByLabel('Homeserver').waitFor({ timeout: 30_000 })
    const who = await fetch(`${SYNAPSE}/_matrix/client/v3/account/whoami`, { headers: { Authorization: `Bearer ${token}` } })
    assert.equal(who.status, 401, 'the old token no longer works')
  })
})
