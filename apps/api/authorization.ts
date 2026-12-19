import type { App } from './models.ts'
import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { type DB, Problem, id, requireValue } from '../../packages/db/index.ts'
import {
  authorization,
  configured,
  configuredServices,
  exchange,
  OAuthRejected,
  type OAuthProvider,
} from '../../packages/connectors/oauth.ts'
import {
  connectorFailure,
  linkAccount,
  reconnectTarget,
  prepareRenewal,
  saveRenewal,
  type Renewal,
} from '../../packages/tools/connections.ts'
import { ConnectorError } from '../../packages/connectors/http.ts'
import {
  clientMetadata,
  exchangeMcp,
  mcpSignIn,
  operatorClient,
  type McpClient,
} from '../../packages/connectors/mcp-oauth.ts'
import { catalog } from '../../packages/connectors/catalog.ts'

type Pending = {
  device: string
  provider: OAuthProvider | 'mcp'
  name: string
  url?: string
  client?: McpClient
  state: string
  request?: { services: string[]; scopes: string[] }
  verifier?: string
  redirect: string
  controller: AbortController
  code?: string
  denied?: boolean
  target?: Renewal['target']
  review?: Renewal
  finishing?: Promise<string | undefined>
}
const page = (message: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Rinkie</title><p style="font:16px/1.5 system-ui;margin:3rem auto;max-width:28rem;padding:0 1rem">${message}</p>`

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
  app.get('/api/connections/oauth', (c) =>
    c.json({
      providers: configured(),
      services: configuredServices(),
      registered: catalog
        .filter((e) => e.auth === 'registered' && operatorClient(e.id))
        .map((e) => e.id),
    }),
  )
  // Client ID Metadata Document for authorization servers that identify clients by URL.
  app.get('/oauth/client.json', (c) => c.json(clientMetadata(addressOf(c.req.header('host')))))
  app.post('/api/connections/oauth', async (c) => {
    const services = z.array(z.string()).min(1).optional()
    const input = z
      .union([
        z.strictObject({
          kind: z.enum(['google', 'github', 'slack', 'microsoft']),
          name: z.string().trim().min(1),
          consent: z.boolean().optional(),
          services,
        }),
        z.strictObject({
          account: z.string(),
          version: z.int(),
          services,
          consent: z.boolean().optional(),
        }),
        z.strictObject({
          catalog: z.string(),
          name: z.string().trim().min(1).optional(),
          services,
        }),
        z.strictObject({ kind: z.literal('mcp'), name: z.string().trim().min(1), url: z.url() }),
      ])
      .parse(await c.req.json())
    const listed = 'catalog' in input ? catalog.find((e) => e.id === input.catalog) : undefined
    if ('catalog' in input && !listed) throw new Problem('This app is not in the catalog.', 404)
    const label = 'catalog' in input ? input.name : undefined
    const account =
      'account' in input
        ? await reconnectTarget(db, input.account, input.version)
        : listed
          ? listed.service
            ? { kind: listed.service, name: label ?? listed.name }
            : { kind: 'mcp' as const, name: label ?? listed.name, url: listed.url }
          : (input as { kind: OAuthProvider | 'mcp'; name: string; url?: string })
    const { kind, name } = account
    const requested = 'services' in input ? input.services : undefined
    const target = 'id' in account ? account : undefined
    if (kind === 'webdav') throw new Problem('Reconnect WebDAV with an app password.')
    // The Origin was checked against the Instance addresses. Register this exact URI.
    const redirect = new URL(
      '/oauth/callback',
      c.req.header('origin') ?? addressOf(c.req.header('host')),
    ).href
    const key = id()
    const controller = new AbortController()
    const state = randomBytes(32).toString('base64url')
    if (kind === 'mcp') {
      if (requested) throw new Problem('Choose related apps only for a native connection.')
      const server = account.url ?? ''
      const u = new URL(server)
      if (u.username || u.password || u.search || u.hash)
        throw new Problem('Enter the MCP server URL without credentials, a query or a fragment.')
      const entry = listed ?? catalog.find((e) => e.url === server)
      const signal = AbortSignal.any([controller.signal, c.req.raw.signal])
      const signIn = await mcpSignIn(server, redirect, {
        service: name,
        state,
        catalog: entry?.id,
        approvedOnly: entry?.auth === 'registered',
        answers: (host) => !!addressOf(host),
        signal,
      }).catch(connectorFailure)
      if (signIn.open) {
        // A custom server can also accept anonymous clients. Reuse the saved
        // destination and the same explicit confirmation as a public listing.
        if (target) {
          if (target.encrypted)
            throw new Problem(
              'This server no longer offers sign-in. Add a separate connection to use it without an account.',
            )
          return c.json({ open: true })
        }
        const connected = await linkAccount(
          db,
          { kind, name, url: server },
          signal,
          c.get('device'),
        )
        return c.json({ connected })
      }
      pending.set(key, {
        device: c.get('device'),
        provider: 'mcp',
        name,
        url: server,
        client: signIn.client,
        target,
        state,
        verifier: signIn.verifier,
        redirect: signIn.redirect,
        controller,
      })
      return c.json({ id: key, url: signIn.url, scopes: signIn.scopes })
    }
    if (!configured().includes(kind))
      throw new Problem('Sign-in is not set up for this service on this Instance.')
    if (listed && requested && !requested.includes(listed.id))
      throw new Problem('Include the app you chose to connect.')
    const selected = requested ?? (listed ? [listed.id] : (target?.services ?? undefined))
    const consent = 'consent' in input && input.consent
    let signIn
    try {
      signIn = authorization(kind, redirect, consent, selected)
    } catch (error) {
      return connectorFailure(error)
    }
    pending.set(key, {
      device: c.get('device'),
      provider: kind,
      request: { services: signIn.services, scopes: signIn.scopes },
      name,
      target,
      state: signIn.state,
      verifier: signIn.verifier,
      redirect,
      controller,
    })
    return c.json({ id: key, url: signIn.url, scopes: signIn.scopes })
  })
  app.get('/oauth/callback', async (c) => {
    c.header('Cache-Control', 'no-store')
    const state = c.req.query('state')
    const entry = state && [...pending].find(([, p]) => p.state === state)
    if (!entry)
      return c.html(
        page('This sign-in link expired or was already used. Start again in Rinkie.'),
        400,
      )
    const [key, p] = entry
    if (
      !(await db.first('select id from devices where id=$1 and revoked is null', [p.device])) ||
      !pending.has(key)
    ) {
      p.controller.abort()
      pending.delete(key)
      return c.html(page('This sign-in is no longer active. Start again in Rinkie.'), 400)
    }
    if (p.code === undefined && !p.denied) {
      const code = c.req.query('code')
      if (code && !c.req.query('error')) p.code = code
      else p.denied = true
    }
    return c.html(
      page(
        p.denied
          ? 'Sign-in was cancelled. You can close this tab and return to Rinkie.'
          : 'Return to Rinkie to finish connecting. You can close this tab.',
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
    if (p.code === undefined) return c.json({ waiting: true })
    // Only the poll that starts the exchange owns its request signal.
    const signal = AbortSignal.any([p.controller.signal, c.req.raw.signal])
    const tokens =
      p.provider === 'mcp'
        ? () => exchangeMcp(p.client!, p.code!, p.verifier!, p.redirect, signal)
        : () =>
            exchange(
              p.provider as OAuthProvider,
              p.code!,
              p.redirect,
              p.verifier,
              signal,
              p.request,
            )
    const finishing = (p.finishing ??= tokens().then(
      async (oauth) => {
        if (!p.target)
          return linkAccount(
            db,
            { kind: p.provider, name: p.name, url: p.url, oauth, client: p.client },
            signal,
            p.device,
          )
        // Partial consent can add a subset of new apps, but must not silently
        // remove an existing app the owner selected to keep.
        const previous = p.target.services
        if (
          previous?.some((id) => p.request?.services.includes(id) && !oauth.services?.includes(id))
        )
          throw new Problem(
            'The provider did not renew all existing apps. Your saved connection is unchanged.',
            403,
          )
        const renewal = await prepareRenewal(p.target, { oauth, client: p.client }, signal)
        if (!renewal.confirm) return saveRenewal(db, renewal, p.device, signal)
        // Keep only the sealed candidate on the initiating device's pending
        // sign-in. Do not exchange the code again while the owner reviews.
        signal.throwIfAborted()
        p.review = renewal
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
      const id = await finishing
      return id ? c.json({ id }) : c.json({ confirm: true })
    } catch (error) {
      if (signal.aborted) throw new Problem('Sign-in was cancelled.')
      throw error
    } finally {
      if (p.finishing === finishing && !p.review) pending.delete(key)
    }
  })
  app.post('/api/connections/oauth/:id/confirm', async (c) => {
    const key = c.req.param('id')
    const p = owned(key, c.get('device'))
    const review = requireValue(p.review, 'There is no sign-in to confirm.', 409)
    p.review = undefined
    const signal = AbortSignal.any([p.controller.signal, c.req.raw.signal])
    p.finishing = saveRenewal(db, review, p.device, signal)
    try {
      return c.json({ id: await p.finishing })
    } catch (error) {
      if (signal.aborted) throw new Problem('Sign-in was cancelled.')
      throw error
    } finally {
      pending.delete(key)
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
