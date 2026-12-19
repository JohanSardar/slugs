import { catalog } from '../catalog.ts'
import { relayCallback } from '../relay.ts'

const refuse = (error: string) =>
  Response.json({ error }, { status: 400, headers: { 'cache-control': 'no-store' } })

// Redeem a code or refresh token for a relayed client, adding its secret from the
// environment. Stores and logs nothing. The token endpoint comes from the catalog,
// never from the request, so a secret only reaches its own provider.
export async function POST(request: Request) {
  const input = new URLSearchParams(await request.text())
  const entry = catalog.find((e) => e.client?.relay && e.client.id === input.get('client_id'))
  const client = entry?.client
  const secret = entry && process.env['RELAY_SECRET_' + entry.id.toUpperCase().replace(/\W/g, '_')]
  if (!client?.relay || !secret) return refuse('invalid_client')
  const grant = input.get('grant_type')
  const fields =
    grant === 'authorization_code'
      ? ['code', 'code_verifier', 'redirect_uri']
      : grant === 'refresh_token'
        ? ['refresh_token']
        : undefined
  if (!grant || !fields) return refuse('unsupported_grant_type')
  if (fields.some((field) => !input.get(field))) return refuse('invalid_request')
  // Only codes issued to the relay's callback, and only with PKCE (RFC 7636 section 4.1).
  if (
    grant === 'authorization_code' &&
    (input.get('redirect_uri') !== relayCallback ||
      !/^[\w.~-]{43,128}$/.test(input.get('code_verifier')!))
  )
    return refuse('invalid_grant')
  const body = new URLSearchParams({ grant_type: grant })
  for (const field of [...fields, 'resource']) {
    const value = input.get(field)
    if (value) body.set(field, value)
  }
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    accept: 'application/json',
  }
  if (client.relay.auth === 'client_secret_basic')
    headers.authorization =
      'Basic ' + btoa(encodeURIComponent(client.id) + ':' + encodeURIComponent(secret))
  else {
    body.set('client_id', client.id)
    body.set('client_secret', secret)
  }
  const response = await fetch(client.relay.token, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: request.signal,
  })
  return new Response(response.body, {
    status: response.status,
    headers: {
      'content-type': response.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store',
    },
  })
}
