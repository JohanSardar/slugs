import {
  getSupportedThinkingLevels,
  type Api,
  type AuthInteraction,
  type Model,
} from '@earendil-works/pi-ai'
import { localModels, operatorModel } from './local.ts'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { modelProvider, type ModelOption, type Provider } from '../contracts/index.ts'
import { openCredentials } from './credentials.ts'
import { isolateSdkHeaders } from './headers.ts'

// Pi must never infer a connection from the worker's environment or cloud profile.
const authContext = { env: async () => undefined, fileExists: async () => false }

export async function openModels(home: string) {
  const operator = operatorModel()
  const store = await openCredentials(home, operator?.baseUrl)
  const { credentials, deviceId } = store
  const local = localModels(store, operator)
  const models = builtinModels({ credentials, authContext })
  models.setProvider(local.provider)
  isolateSdkHeaders(models)

  function provider(id: string) {
    const entry = models.getProvider(id)
    if (!entry) throw Error('Unknown model provider')
    return entry
  }
  type Local = Awaited<ReturnType<typeof local.current>>
  async function options(snapshot?: Local): Promise<ModelOption[]> {
    const active = snapshot ?? (await local.current())
    const list = [...(await models.getAvailable())]
    if (active.model) list.push(active.model)
    return list.map((model) => ({
      id: model === active.model ? active.key! : model.provider + '/' + model.id,
      name: model.name,
      provider: model.provider,
      contextWindow: model.contextWindow,
      efforts: getSupportedThinkingLevels(model),
    }))
  }
  async function providers(snapshot?: Local): Promise<Provider[]> {
    const active = snapshot ?? (await local.current())
    return Promise.all(
      models.getProviders().map(async ({ id, name, auth }) => ({
        id,
        name,
        connected: id === 'local' ? !!active.model : !!(await models.checkAuth(id)),
        oauth: !!auth.oauth,
        local: id === 'local' ? active.info : undefined,
      })),
    )
  }
  return {
    models,
    options,
    providers,
    saveLocal: local.save,
    disconnectLocal: local.disconnect,
    async catalog() {
      const active = await local.current()
      return { models: await options(active), providers: await providers(active) }
    },
    async resolve(id: string): Promise<Model<Api>> {
      const slash = id.indexOf('/')
      if (slash < 1 || slash === id.length - 1) throw Error('Expected provider/model-id')
      if (modelProvider(id) === 'local') {
        const active = await local.current()
        if (active.key === id && active.model) return active.model
        throw Error('Local model unavailable')
      }
      const entry = provider(id.slice(0, slash))
      const model = (await models.getAvailable(entry.id)).find((m) => m.id === id.slice(slash + 1))
      if (!model) throw Error('Model unavailable. Check the model ID and provider connection.')
      return model
    },
    async setKey(id: string, key: string) {
      if (id === 'local' && !operator) throw Error('Use local model settings')
      const method = provider(id).auth.apiKey
      if (!method) throw Error('This provider requires sign-in')
      if (!key.trim()) throw Error('Enter an API key')
      const credential = { type: 'api_key' as const, key }
      if (
        !(await method.resolve({
          ctx: authContext,
          credential,
          signal: new AbortController().signal,
        }))
      ) {
        throw Error('This provider requires additional configuration')
      }
      await credentials.modify(id, async () => credential)
    },
    async disconnect(id: string) {
      if (id === 'local' && !operator) throw Error('Use local model settings')
      await models.logout(provider(id).id)
    },
    async login(id: string, interaction: AuthInteraction): Promise<void> {
      const entry = provider(id)
      if (!entry.auth.oauth) throw Error('This provider does not offer OAuth sign-in')
      try {
        await models.login(id, 'oauth', interaction, {
          agentName: 'Rinkie',
          getDeviceId: () => deviceId,
        })
      } catch {
        if (interaction.signal?.aborted) throw new DOMException('Sign-in cancelled', 'AbortError')
        // Provider errors can contain complete token responses or pasted codes.
        throw Error('Model provider sign-in failed. Try connecting again.')
      }
    },
  }
}
