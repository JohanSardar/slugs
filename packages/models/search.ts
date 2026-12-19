import type { Api, Model, SimpleStreamOptions } from '@earendil-works/pi-ai'

/** A search the provider ran on its own servers during a request. */
export type HostedSearch = { id: string; query: string }

// OpenAI searches the web itself and cites its sources. Newer models declare function tools in
// `additional_tools` input items, which cannot hold hosted tools, so the search goes in `tools`.
const providers = new Set(['openai', 'openai-codex'])

export function hostedSearch(
  model: Model<Api>,
  options: SimpleStreamOptions | undefined,
  searched: (search: HostedSearch) => Promise<void>,
): SimpleStreamOptions | undefined {
  if (!providers.has(model.provider)) return options
  return {
    ...options,
    onPayload: async (payload, m) => {
      const body = ((await options?.onPayload?.(payload, m)) ?? payload) as { tools?: unknown[] }
      return { ...body, tools: [...(body.tools ?? []), { type: 'web_search' }] }
    },
    onProviderStreamEvent: async (data, m) => {
      await options?.onProviderStreamEvent?.(data, m)
      const { type, item } = data as {
        type?: string
        item?: { type?: string; id?: string; action?: { query?: string; queries?: string[] } }
      }
      const query = item?.action?.query ?? item?.action?.queries?.join(' · ')
      if (type === 'response.output_item.done' && item?.type === 'web_search_call' && item.id && query)
        await searched({ id: item.id, query })
    },
  }
}
