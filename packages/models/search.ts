import type { Api, Model, ProviderRequestOptions } from '@earendil-works/pi-ai'

// OpenAI's Responses APIs search the web themselves and cite their sources. When a request offers
// web_search, those models get the hosted search in its place; other models keep the tool.
const hosted = new Set<Api>(['openai-responses', 'openai-codex-responses', 'azure-openai-responses'])
type Tool = { type?: string; name?: string }
type Body = { tools?: Tool[]; input?: { type?: string; tools?: Tool[] }[] }
const isSearch = (t: Tool) => t.type === 'function' && t.name === 'web_search'

export function hostedSearch<T extends ProviderRequestOptions>(
  model: Model<Api>,
  options?: T,
): T | undefined {
  if (!hosted.has(model.api)) return options
  const prior = options?.onPayload
  return {
    ...options,
    onPayload: async (payload: unknown, m: Model<Api>) => {
      const body = ((await prior?.(payload, m)) ?? payload) as Body
      // Newer models get their tools in an `additional_tools` input item instead of `tools`.
      const lists = [body.tools, ...(body.input ?? []).map((i) => i.tools)]
      if (!lists.some((l) => l?.some(isSearch))) return body
      return {
        ...body,
        input: body.input?.map((i) =>
          i.type === 'additional_tools' && i.tools
            ? { ...i, tools: i.tools.filter((t) => !isSearch(t)) }
            : i,
        ),
        tools: [...(body.tools ?? []).filter((t) => !isSearch(t)), { type: 'web_search' }],
      }
    },
  } as T
}
