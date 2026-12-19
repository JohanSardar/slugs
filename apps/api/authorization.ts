import type { App } from './models.ts'
import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { type DB, Problem, id, requireValue } from '../../packages/db/index.ts'
import {
  connectorFailure,
  linkAccount,
  reconnectTarget,
  prepareRenewal,
  saveRenewal,
} from '../../packages/tools/connections.ts'
import { ConnectorError } from '../../packages/connectors/http.ts'
import {
  clientMetadata,
  exchangeMcp,
  mcpSignIn,
  OAuthRejected,
  type McpClient,
  type Tokens,
} from '../../packages/connectors/mcp-oauth.ts'
import { catalog } from '../../packages/connectors/catalog.ts'

type Pending = {
  device: string
  name: string
  url: string
  client: McpClient
  // The code flow waits for the callback to record a code for this state.
  // The device flow polls the service until the person approves.
  flow:
    | { state: string; verifier: string; redirect: string; code?: string }
    | { grant: Promise<Tokens>; settled?: boolean }
  controller: AbortController
  denied?: boolean
  target?: Awaited<ReturnType<typeof reconnectTarget>>
  finishing?: Promise<string>
}
const page = (message: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Slugs</title><p style="font:16px/1.5 system-ui;margin:3rem auto;max-width:28rem;padding:0 1rem">${message}</p>`

// The callback is a top-level navigation from the provider, often in another browser,
// so it carries no SameSite=Strict cookie. It only records the code for the matching
// state. The device that started sign-in exchanges it through an authenticated request.
export function authorizationRoutes(app: App, db: DB, addressOf: (host?: string) => string) {
  const pending = new Map<string, Pending>()
  function owned(key: string, device: string) {
    const p = requireValue(pending.get(key), 'This sign-in is no longer active. Start again.')
    if (p.device !== device) throw new Problem('This sign-in belongs to another device.', 403)
    return p
  }
  // Client ID Metadata Document for authorization servers that identify clients by URL.
  app.get('/oauth/client.json', (c) => c.json(clientMetadata(addressOf(c.req.header('host')))))
  app.post('/api/connections/oauth', async (c) => {
    const input = z
      .union([
        z.strictObject({ account: z.string(), version: z.int() }),
        z.strictObject({ catalog: z.string(), name: z.string().trim().min(1).optional() }),
        z.strictObject({ name: z.string().trim().min(1), url: z.url() }),
      ])
      .parse(await c.req.json())
    const listed = 'catalog' in input ? catalog.find((e) => e.id === input.catalog) : undefined
    if ('catalog' in input && !listed) throw new Problem('This app is not in the catalog.', 404)
    const target =
      'account' in input ? await reconnectTarget(db, input.account, input.version) : undefined
    const { name, url } =
      target ??
      (listed
        ? { name: ('name' in input && input.name) || listed.name, url: listed.url }
        : (input as { name: string; url: string }))
    const u = new URL(url)
    if (u.username || u.password || u.search || u.hash)
      throw new Problem('Enter the MCP server URL without credentials, a query or a fragment.')
    // The Origin was checked against the Instance addresses. Register this exact URI.
    const redirect = new URL(
      '/oauth/callback',
      c.req.header('origin') ?? addressOf(c.req.header('host')),
    ).href
    const key = id()
    const controller = new AbortController()
    const state = randomBytes(32).toString('base64url')
    const signal = AbortSignal.any([controller.signal, c.req.raw.signal])
    const entry = catalog.find((e) => e.url === url)
    const signIn = await mcpSignIn(url, redirect, {
      service: name,
      state,
      answers: (host) => !!addressOf(host),
      shipped: entry?.client,
      scopes: entry?.scopes,
      signal,
    }).catch(connectorFailure)
    if (signIn.open) {
      // A server that answers without sign-in. Reconnecting one refreshes its actions.
      if (target) {
        if (target.encrypted)
          throw new Problem(
            'This server no longer offers sign-in. Add a separate connection to use it without an account.',
          )
        const renewal = await prepareRenewal(target, {}, signal)
        return c.json({ connected: await saveRenewal(db, renewal, c.get('device'), signal) })
      }
      return c.json({ connected: await linkAccount(db, { name, url }, signal, c.get('device')) })
    }
    const p: Pending = {
      device: c.get('device'),
      name,
      url,
      client: signIn.client,
      target,
      flow:
        'poll' in signIn
          ? { grant: signIn.poll(controller.signal) }
          : { state: signIn.state, verifier: signIn.verifier, redirect: signIn.redirect },
      controller,
    }
    const { flow } = p
    if ('grant' in flow)
      void flow.grant
        .catch((error) => {
          if (error instanceof OAuthRejected) p.denied = true
        })
        .finally(() => (flow.settled = true))
    pending.set(key, p)
    return c.json({ id: key, url: signIn.url, ...('code' in signIn && { code: signIn.code }) })
  })
  app.get('/oauth/callback', async (c) => {
    c.header('Cache-Control', 'no-store')
    const state = c.req.query('state')
    const entry =
      state && [...pending].find(([, p]) => 'state' in p.flow && p.flow.state === state)
    if (!entry)
      return c.html(
        page('This sign-in link expired or was already used. Start again in Slugs.'),
        400,
      )
    const [key, p] = entry
    if (
      !(await db.first('select id from devices where id=$1 and revoked is null', [p.device])) ||
      !pending.has(key)
    ) {
      p.controller.abort()
      pending.delete(key)
      return c.html(page('This sign-in is no longer active. Start again in Slugs.'), 400)
    }
    if ('state' in p.flow && p.flow.code === undefined && !p.denied) {
      const code = c.req.query('code')
      // A code from another authorization server is a mix-up attack (RFC 9207): that
      // server's code and this sign-in's verifier must not go to this one's token endpoint.
      const iss = c.req.query('iss')
      const issuer = (url: string) => url.replace(/\/$/, '')
      if (code && !c.req.query('error') && (!iss || issuer(iss) === issuer(p.client.issuer)))
        p.flow.code = code
      else p.denied = true
    }
    return c.html(
      page(
        p.denied
          ? 'Sign-in was cancelled. You can close this tab and return to Slugs.'
          : 'Return to Slugs to finish connecting. You can close this tab.',
      ),
    )
  })
  app.post('/api/connections/oauth/:id', async (c) => {
    const key = c.req.param('id')
    const p = owned(key, c.get('device'))
    if (p.denied) {
      pending.delete(key)
      throw new Problem(
        p.target
          ? 'Sign-in was cancelled or denied. Your saved connection is unchanged.'
          : 'Sign-in was cancelled or not allowed. No account was connected.',
      )
    }
    const { flow } = p
    if ('grant' in flow ? !flow.settled : flow.code === undefined)
      return c.json({ waiting: true })
    // Only the poll that starts the exchange owns its request signal.
    const signal = AbortSignal.any([p.controller.signal, c.req.raw.signal])
    const finishing = (p.finishing ??= (
      'grant' in flow
        ? flow.grant
        : exchangeMcp(p.client, flow.code!, flow.verifier, flow.redirect, signal)
    ).then(
      async (oauth) => {
        const credentials = { oauth, client: p.client }
        if (!p.target)
          return linkAccount(db, { name: p.name, url: p.url, ...credentials }, signal, p.device)
        const renewal = await prepareRenewal(p.target, credentials, signal)
        return saveRenewal(db, renewal, p.device, signal)
      },
      (error) => {
        if (error instanceof ConnectorError) return connectorFailure(error)
        throw new Problem(
          error instanceof OAuthRejected
            ? 'The service rejected the sign-in. Check the app settings and try again.'
            : 'Could not reach the sign-in service. Try again.',
        )
      },
    ))
    try {
      return c.json({ id: await finishing })
    } catch (error) {
      if (signal.aborted) throw new Problem('Sign-in was cancelled.')
      throw error
    } finally {
      if (p.finishing === finishing) pending.delete(key)
    }
  })
  app.delete('/api/connections/oauth/:id', async (c) => {
    const key = c.req.param('id')
    const p = owned(key, c.get('device'))
    pending.delete(key)
    p.controller.abort()
    // A commit already in progress can win the race. Report the actual account.
    const id = await p.finishing?.catch(() => undefined)
    if (id) return c.json({ id })
    return c.json({ ok: true })
  })
}
