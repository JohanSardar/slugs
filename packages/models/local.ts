import { validateHeaderValue } from 'node:http'
import { isIP } from 'node:net'
import { createProvider, type Model, type ProviderStreams } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { z } from 'zod'
import { digest, Problem } from '../db/index.ts'
import { send, isPublic } from '../connectors/http.ts'
import type { LocalModel } from '../contracts/index.ts'
import type { openCredentials } from './credentials.ts'

function address(raw: string) {
  const url = URL.parse(raw)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    throw new Problem('Enter an HTTP or HTTPS base URL without credentials, query or fragment.')
  return url.href.replace(/\/+$/, '')
}

export function operatorModel() {
  const raw = process.env.RINKIE_LOCAL_BASE_URL?.trim()
  const id = process.env.RINKIE_LOCAL_MODEL?.trim()
  if (!raw && !id) return
  if (!raw || !id) throw Error('Set both RINKIE_LOCAL_BASE_URL and RINKIE_LOCAL_MODEL')
  const contextWindow = Number(process.env.RINKIE_LOCAL_CONTEXT_WINDOW ?? 0)
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 0)
    throw Error('Invalid RINKIE_LOCAL_CONTEXT_WINDOW')
  return { baseUrl: address(raw), id, contextWindow, local: true, allowed: true }
}

export const localInput = z.strictObject({
  revision: z.string().min(1),
  address: z.string().optional(),
  model: z
    .string()
    .trim()
    .min(1)
    .refine((value) => !value.includes('\0'))
    .optional(),
  key: z.string().optional(),
})

type Store = Awaited<ReturnType<typeof openCredentials>>
export function localModels(store: Store, operator: ReturnType<typeof operatorModel>) {
  const loopback =
    !process.env.RINKIE_ORIGIN &&
    ['127.0.0.1', '::1', 'localhost'].includes(process.env.RINKIE_HOST || '127.0.0.1')
  function endpoint(raw: string) {
    const baseUrl = address(raw)
    const url = new URL(baseUrl)
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const local = loopback && ['localhost', '127.0.0.1', '::1'].includes(host)
    const allowed =
      local ||
      (url.protocol === 'https:' && host !== 'localhost' && (!isIP(host) || isPublic(host)))
    return { baseUrl, local: local ? ('loopback' as const) : false, allowed }
  }

  async function current() {
    const { credential, revision, override } = await store.local()
    const saved = credential?.env
    const settings =
      operator ||
      (saved?.address && saved.model
        ? { ...endpoint(saved.address), id: saved.model, contextWindow: 0 }
        : undefined)
    const info: LocalModel = {
      revision,
      loopback,
      override,
      restricted: settings?.allowed === false && !saved?.disconnected,
      managed: !!operator,
      hasKey: !!credential?.key,
      address: operator ? new URL(operator.baseUrl).origin : settings?.baseUrl,
      model: settings?.id,
    }
    if (!credential || !settings?.allowed || saved?.disconnected) return { info }
    const { baseUrl, id, contextWindow } = settings
    const model: Model<'openai-completions'> = {
      id,
      name: id,
      api: 'openai-completions',
      provider: 'local',
      baseUrl,
      input: ['text'],
      reasoning: false,
      contextWindow,
      maxTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { supportsStore: false, maxTokensField: 'max_tokens' },
    }
    // Keep operator IDs intact. A saved chat must never silently follow an edit
    // to another server that happens to offer the same upstream model ID.
    const key = (operator ? 'local' : 'local@' + digest(baseUrl)) + '/' + id
    return {
      info,
      model,
      key,
      secret: credential.key,
      local: settings.local,
    }
  }

  const api = openAICompletionsApi()
  const stream: ProviderStreams['stream'] = (model, context, options) =>
    api.stream(model, context, {
      ...options,
      async fetch(input, init) {
        const active = await current()
        const target = model.baseUrl + '/chat/completions'
        if (
          active.model?.baseUrl !== model.baseUrl ||
          active.model.id !== model.id ||
          String(input) !== target ||
          init?.method !== 'POST'
        )
          throw Error('Local model changed')
        // Rebuild the request so neither SDK defaults nor ambient credentials
        // cross this boundary. The socket never follows a redirect.
        const { body, signal } = init
        return send(
          new URL(target),
          active.secret,
          {
            body,
            signal,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          },
          active.local,
          (end) => store.dispatch(active.info.revision, end, signal ?? undefined),
        )
      },
    })
  const provider = createProvider({
    id: 'local',
    name: 'Local model',
    models: [],
    auth: {
      apiKey: {
        name: 'Local API key',
        async resolve({ credential }) {
          if (credential && !credential.env?.disconnected) return { auth: { apiKey: 'unused' } }
        },
      },
    },
    // Use the server's output limit, even when no context window is known.
    api: { stream, streamSimple: stream },
  })
  async function save(input: z.infer<typeof localInput>) {
    const { revision, key, model } = input
    if (key) {
      try {
        validateHeaderValue('Authorization', key)
        if (!key.trim()) throw Error()
      } catch {
        throw new Problem('Check your API key.')
      }
    }
    if (operator) {
      if (input.address !== undefined || model !== undefined)
        throw new Problem('This model is set on the Instance.', 409)
      return store.saveLocal(revision, key ? { type: 'api_key', key } : 'restore')
    }
    if (!input.address || !model) throw new Problem('Enter the base URL and model ID.')
    const { baseUrl, allowed } = endpoint(input.address)
    if (!allowed)
      throw new Problem(
        'Use public HTTPS or set RINKIE_LOCAL_BASE_URL and RINKIE_LOCAL_MODEL on the Instance for this private server.',
      )
    const active = await current()
    await store.saveLocal(revision, {
      type: 'api_key',
      key: key || (active.model?.baseUrl === baseUrl ? active.secret : undefined),
      env: { address: baseUrl, model },
    })
  }
  return {
    provider,
    current,
    save,
    async disconnect(revision: string) {
      const { credential } = await store.local()
      await store.saveLocal(
        revision,
        operator || !credential?.env
          ? null
          : {
              type: 'api_key',
              env: { ...credential.env, disconnected: '1' },
            },
      )
    },
  }
}
