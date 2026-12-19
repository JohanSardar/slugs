// Shared plumbing for real-world adapters: provider settings, signed webhooks
// and HTTP calls that never echo credentials or secret values into errors.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { NotSent, Problem } from '../db/index.ts'

/** A provider setting the operator supplies. Missing settings stay visible as setup steps. */
export function setting(name: string, purpose: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new NotSent('Set ' + name + ' to ' + purpose + '. Nothing was sent.', 503)
  return value
}

const loopback = (host: string) =>
  host === 'localhost' || host === '[::1]' || (isIP(host) === 4 && host.startsWith('127.'))

/** Credentials travel over TLS, except to a loopback address on this machine. */
export function secureUrl(raw: string, label: string): URL {
  const url = new URL(raw)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url.hostname)))
    throw new NotSent(label + ' must use https. Nothing was sent.', 400)
  return url
}

export function same(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** `sha256=<hex>` over the raw body. Used by Meta (X-Hub-Signature-256) and Rinkie's own hooks. */
export function hubSignature(secret: string, body: Buffer, header: string | undefined) {
  if (!header?.startsWith('sha256=')) return false
  return same(header, 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'))
}

export class ProviderError extends Problem {}

/** Calls a provider. Failures never include the request, headers or credentials. */
export async function call(
  label: string,
  url: URL,
  init: { method: string; headers: Record<string, string>; body?: string },
  signal?: AbortSignal,
): Promise<{ status: number; json: unknown }> {
  let response: Response
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal })
  } catch {
    signal?.throwIfAborted()
    // The request may have reached the provider. Only a refused connection is known unsent,
    // and fetch does not distinguish it, so report the outcome as unknown.
    throw new ProviderError(
      label + ' did not answer. Check its status before repeating this.',
      503,
      true,
    )
  }
  const text = await response.text()
  let json: unknown
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = {}
  }
  if (!response.ok) {
    const detail = providerMessage(json)
    throw new ProviderError(
      label + ' answered HTTP ' + response.status + (detail ? ', ' + detail : '') + '.',
      response.status >= 500 ? 502 : 400,
      response.status >= 500,
    )
  }
  return { status: response.status, json }
}

function providerMessage(json: unknown): string | undefined {
  const value = json as { message?: unknown; error?: unknown; detail?: unknown }
  const pick = (v: unknown): string | undefined =>
    typeof v === 'string'
      ? v
      : v && typeof v === 'object' && 'message' in v && typeof v.message === 'string'
        ? v.message
        : undefined
  return pick(value?.error) ?? pick(value?.message) ?? pick(value?.detail)
}
