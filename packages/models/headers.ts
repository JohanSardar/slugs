import type {
  Api,
  Model,
  MutableModels,
  ProviderHeaders,
  ProviderRequestOptions,
} from '@earendil-works/pi-ai'

// Both SDKs merge process-wide headers *after* choosing auth, even on other
// providers' endpoints. Override those defaults without mutating process.env.
function isolate<T extends ProviderRequestOptions>(model: Model<Api>, options?: T): T | undefined {
  const anthropic = model.api === 'anthropic-messages'
  if (
    !options ||
    (!anthropic &&
      model.api !== 'openai-completions' &&
      model.api !== 'openai-responses' &&
      model.api !== 'azure-openai-responses')
  )
    return options
  const custom = anthropic
    ? process.env.ANTHROPIC_CUSTOM_HEADERS
    : process.env.OPENAI_CUSTOM_HEADERS
  if (!custom && (anthropic || !(process.env.OPENAI_ORG_ID || process.env.OPENAI_PROJECT_ID)))
    return options
  const headers: ProviderHeaders = {}
  if (!anthropic) {
    if (process.env.OPENAI_ORG_ID) headers['OpenAI-Organization'] = null
    if (process.env.OPENAI_PROJECT_ID) headers['OpenAI-Project'] = null
  }
  // Match Pi's transport when a custom header would overwrite the SDK's auth.
  const key = options.apiKey
  let field = 'authorization'
  if (model.api === 'azure-openai-responses') field = 'api-key'
  else if (anthropic && model.provider !== 'github-copilot' && !key?.includes('sk-ant-oat'))
    field = 'x-api-key'
  for (const line of custom?.split('\n') ?? []) {
    const colon = line.indexOf(':')
    if (colon < 1) continue
    const name = line.slice(0, colon).trim()
    headers[name] =
      key && name.toLowerCase() === field
        ? field === 'authorization'
          ? 'Bearer ' + key
          : key
        : null
  }
  return { ...options, headers: { ...headers, ...options.headers } }
}

export function isolateSdkHeaders(models: MutableModels) {
  for (const provider of models.getProviders()) {
    models.setProvider({
      ...provider,
      stream: (model, context, options) => provider.stream(model, context, isolate(model, options)),
      streamSimple: (model, context, options) =>
        provider.streamSimple(model, context, isolate(model, options)),
    })
  }
}
