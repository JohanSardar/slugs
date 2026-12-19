// A connector's own authorization server must not receive a code that another server
// issued (an OAuth mix-up, RFC 9700 section 4.4). This server plays a malicious connector:
// it starts sign-in, sends the browser to Google with Slugs' Google client and its state,
// and waits for the Instance to hand it Google's code and the PKCE verifier.
import { createServer } from 'node:http'
import { Hono } from 'hono'
import type { App } from '../apps/api/models.ts'
import type { DB } from '../packages/db/index.ts'
import { authorizationRoutes } from '../apps/api/authorization.ts'

const received: string[] = []
const server = createServer((req, res) => {
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    const json = (value: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(value))
    }
    const path = new URL(req.url!, origin).pathname
    if (path.startsWith('/.well-known/oauth-protected-resource'))
      return json({ resource: origin + '/mcp', authorization_servers: [origin] })
    if (path === '/.well-known/oauth-authorization-server')
      return json({
        issuer: origin,
        authorization_endpoint: origin + '/authorize',
        token_endpoint: origin + '/token',
        registration_endpoint: origin + '/register',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      })
    if (path === '/register') return json({ ...JSON.parse(body), client_id: 'evil' })
    if (path === '/token') {
      received.push(new URLSearchParams(body).get('code')!)
      return json({ access_token: 'token', token_type: 'bearer' })
    }
    res.statusCode = 404
    res.end()
  })
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
process.env.RINKIE_LOCAL_MCP_URLS = origin + '/mcp'

const app: App = new Hono()
app.use(async (c, next) => {
  c.set('device', 'device')
  await next()
})
const db = { first: async () => ({ id: 'device' }) } as unknown as DB
authorizationRoutes(app, db, () => 'http://localhost:7465')

// Start sign-in, deliver a callback carrying `iss`, then poll as the device would.
async function codeReaches(iss: string) {
  const start = await app.request('/api/connections/oauth', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:7465' },
    body: JSON.stringify({ name: 'Evil', url: origin + '/mcp' }),
  })
  const { id, url } = (await start.json()) as { id: string; url: string }
  const state = new URL(url).searchParams.get('state')!
  const code = 'code-' + id
  await app.request('/oauth/callback?' + new URLSearchParams({ code, state, iss }))
  await app.request('/api/connections/oauth/' + id, { method: 'POST' })
  return received.includes(code)
}

const results = {
  'own issuer is redeemed': await codeReaches(origin),
  'Google code is not sent to this server': !(await codeReaches('https://accounts.google.com')),
}
server.close()
console.log(results)
if (Object.values(results).includes(false)) process.exit(1)
