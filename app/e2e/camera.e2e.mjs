import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { app, launch, seed, signIn } from './lib.mjs'

// The camera button, with Chrome's fake camera: take a photo, retake, use it, and it lands in the attachment tray.
describe('camera button', () => {
  let server, browser, page
  before(async () => {
    server = await app()
    browser = await launch(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
    const data = await seed()
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    // Remember every camera stream the page opens, to check each one is stopped afterwards.
    await ctx.addInitScript(() => {
      window.__streams = []
      const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s }
    })
    page = await ctx.newPage()
    await signIn(page, server.url, data.alice)
    await page.getByRole('navigation', { name: 'Rooms' }).getByRole('button', { name: /e2e room/ }).first().click()
    await page.locator('article').filter({ hasText: 'thanks' }).last().waitFor()
  })
  after(async () => { await browser?.close(); server?.stop() })

  it('takes a photo and attaches it, ready to send', async () => {
    await page.getByRole('button', { name: 'Take a photo' }).click()
    const dlg = page.getByRole('dialog', { name: 'Take a photo' })
    await dlg.locator('video').waitFor()
    await page.waitForFunction(() => document.querySelector('[role=dialog] video')?.videoWidth > 0)
    await dlg.getByRole('button', { name: 'Take photo' }).click()
    await dlg.getByRole('img', { name: 'The photo you took' }).waitFor()
    await dlg.getByRole('button', { name: 'Retake' }).click()
    await dlg.locator('video').waitFor()
    await page.waitForFunction(() => document.querySelector('[role=dialog] video')?.videoWidth > 0)
    await dlg.getByRole('button', { name: 'Take photo' }).click()
    await dlg.getByRole('button', { name: 'Use photo' }).click()
    await dlg.waitFor({ state: 'detached' })
    // the tray fills a moment later: the size limit is asked of the server first
    await page.locator('main li b').filter({ hasText: /^photo-\d{8}-\d{6}\.jpg$/ }).waitFor()
    await page.locator('main li img[src^="blob:"]').waitFor()
  })
  it('the camera is released when the dialog closes', async () => {
    await page.getByRole('button', { name: 'Take a photo' }).click()
    await page.getByRole('dialog', { name: 'Take a photo' }).locator('video').waitFor()
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[role=dialog] video'))
    const live = await page.evaluate(() => window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length)
    assert.equal(live, 0, 'no camera track is left running')
    assert.ok(await page.evaluate(() => window.__streams.length) >= 2, 'the streams were recorded')
  })
})
