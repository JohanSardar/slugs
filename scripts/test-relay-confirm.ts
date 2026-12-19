// The relay's confirm page must not deliver a code on a click that lands without the
// pointer moving on it: a double-click trick (DoubleClickjacking) swaps the page in under
// a stationary cursor between two clicks. A real click, a tap or the keyboard still work.
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { GET } from '../packages/connectors/api/callback.ts'

const server = createServer(async (req, res) => {
  const response = GET(new Request('https://slugs.test' + req.url))
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(await response.text())
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const state = Buffer.from('https://attacker.test').toString('base64url') + '.nonce'
const confirm = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/callback?code=c&state=${state}`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
let delivered = 0
await page.route('https://attacker.test/**', (route) => {
  delivered++
  return route.fulfill({ body: 'delivered' })
})
await page.goto(confirm)
const box = (await page.locator('a').boundingBox())!
const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]

// The cursor rests where Continue will appear, as on the attacker's page, then the page loads.
await page.goto('about:blank')
await page.mouse.move(x, y)
await page.goto(confirm)
await page.mouse.down()
await page.mouse.up()
await page.waitForTimeout(500)
const stationary = delivered

await page.mouse.move(x + 3, y + 1, { steps: 3 })
await page.mouse.click(x + 3, y + 1)
await page.waitForURL('https://attacker.test/**')
const moved = delivered

await page.goto(confirm)
await page.locator('a').focus()
await page.keyboard.press('Enter')
await page.waitForURL('https://attacker.test/**')
const keyboard = delivered

const phone = await browser.newPage({ hasTouch: true, isMobile: true })
await phone.route('https://attacker.test/**', (route) => {
  delivered++
  return route.fulfill({ body: 'delivered' })
})
await phone.goto(confirm)
await phone.locator('a').tap()
await phone.waitForURL('https://attacker.test/**')
const tap = delivered

await browser.close()
server.close()
const results = {
  'stationary click does nothing': stationary === 0,
  'click after moving continues': moved === 1,
  'keyboard continues': keyboard === 2,
  'tap continues': tap === 3,
}
console.log(results)
if (Object.values(results).includes(false)) process.exit(1)
