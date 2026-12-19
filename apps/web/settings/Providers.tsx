import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Dialog, Popover, SearchList, TextField } from '@ghoul/ui'
import { ChevronRight, LogIn, Plus, RefreshCw } from 'lucide-react'
import {
  modelProvider,
  type ModelOption,
  type Provider,
  type Slug,
} from '../../../packages/contracts/index.ts'
import { api, post, RequestError, useApp } from '../client.ts'
import { LocalSetup, SignIn } from '../accounts/models.tsx'
import { Remove, useRequest } from '../accounts/common.tsx'
import { SearchField } from '../SearchField.tsx'
import { ModelList } from '../Setup.tsx'
import { slugName } from '../profile/types.ts'
import { Mark } from '../Mark.tsx'
import { saveFailure, saveProfile } from '../profile/editor.ts'
import { Select } from '../ghoul/index.ts'
import { SettingGroup, SettingRow } from './Rows.tsx'
import { ModelMark, modelName, ProviderMark } from './ModelMark.tsx'
import { PickerButton } from './SearchPicker.tsx'

type Kind = 'subscription' | 'key' | 'local'
const kinds: Record<Kind, string> = {
  subscription: 'Sign in or API key',
  key: 'API key',
  local: 'OpenAI-compatible server',
}
const kindOf = (p: Provider): Kind => (p.local ? 'local' : p.oauth ? 'subscription' : 'key')
const providerName = (p: Provider) => (p.local ? 'Local model' : p.name)

export function Providers() {
  const { models, providers, refreshModels } = useApp()
  const [connecting, connect] = useState<string>()
  const [status, setStatus] = useState('')
  const request = useRequest()
  const connected = providers.filter((p) => p.connected || p.local?.restricted)
  const target = providers.find((p) => p.id === connecting)
  return (
    <>
      <ModelRoles />
      <SettingGroup
        title="Connected providers"
        description="Slugs encrypts your keys and sign-in details."
        action={
          <div className="rk-setting-control">
            <button
              type="button"
              className="rk-setting-command"
              disabled={request.busy}
              onClick={() => request.run(refreshModels)}
            >
              <RefreshCw size={13} aria-hidden /> Refresh
            </button>
            <AddConnection
              providers={providers.filter((p) => !connected.includes(p))}
              onChoose={(id) => {
                setStatus('')
                connect(id)
              }}
            />
          </div>
        }
      >
        {!connected.length && (
          <p className="rk-setting-empty">
            {providers.length
              ? 'No connections yet. Add a subscription, an API key or a local model.'
              : 'No providers available. Refresh to try again.'}
          </p>
        )}
        {connected.map((p) => (
          <Connection
            key={p.local?.revision ?? p.id}
            provider={p}
            models={models.filter((m) => m.provider === p.id)}
            manage={() => connect(p.id)}
          />
        ))}
        {(status || request.message) && (
          <div className="rk-setting-note">
            {status && <p role="status">{status}</p>}
            {request.error}
          </div>
        )}
      </SettingGroup>
      <Dialog
        title={target ? (target.connected ? 'Manage ' : 'Connect ') + providerName(target) : ''}
        open={!!target}
        onClose={() => connect(undefined)}
      >
        {target && (
          <Connect
            cancel={() => connect(undefined)}
            key={target.id}
            provider={target}
            done={(message) => {
              setStatus(message)
              connect(undefined)
            }}
          />
        )}
      </Dialog>
    </>
  )
}

function AddConnection({
  providers,
  onChoose,
}: {
  providers: Provider[]
  onChoose: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  if (!providers.length) return null
  return (
    <Popover
      label="Add a connection"
      align="end"
      trigger={(props) => (
        <button {...props} type="button" className="rk-setting-command">
          <Plus size={14} aria-hidden /> Add
        </button>
      )}
    >
      {(close) => (
        <SearchList
          label="Add a connection"
          placeholder="Find a provider"
          query={query}
          onQuery={setQuery}
          empty={`No provider matches “${query.trim()}”.`}
          items={(['subscription', 'key', 'local'] as const).flatMap((kind) =>
            providers
              .filter((p) => kindOf(p) === kind)
              .filter((p) => (providerName(p) + ' ' + p.id).toLowerCase().includes(needle))
              .map((p) => ({
                id: p.id,
                label: providerName(p),
                detail: p.id === 'openai-codex' ? 'Sign in' : kinds[kind],
                icon: <ProviderMark id={p.local ? 'local' : p.id} size={16} />,
                onSelect: () => {
                  setQuery('')
                  close()
                  onChoose(p.id)
                },
              })),
          )}
        />
      )}
    </Popover>
  )
}

const contextSize = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
})

function Connection({
  provider: p,
  models,
  manage,
}: {
  provider: Provider
  models: ModelOption[]
  manage: () => void
}) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const matches = needle
    ? models.filter((m) => (m.name + ' ' + m.id).toLowerCase().includes(needle))
    : models
  const [open, setOpen] = useState(false)
  const detail = p.local
    ? p.local.restricted
      ? 'Finish setup on the computer running Slugs'
      : 'Local · ' + p.local.address
    : models.length === 1
      ? '1 model'
      : models.length + ' models'
  return (
    <div className="rk-connection" data-open={open || undefined}>
      <div className="rk-setting">
        <ProviderMark id={p.local ? 'local' : p.id} />
        <div className="rk-setting-text">
          <strong>{p.local ? p.local.model || 'Local model' : p.name}</strong>
          <small>{detail}</small>
        </div>
        <div className="rk-setting-control">
          {models.length > 0 && !p.local?.restricted && (
            <button
              type="button"
              className="rk-setting-command"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              Models
              <ChevronRight size={13} aria-hidden className="rk-disclosure" />
            </button>
          )}
          <button type="button" className="rk-setting-command" onClick={manage}>
            Manage
          </button>
        </div>
      </div>
      <div className="rk-collapse" data-open={open || undefined} inert={!open}>
        <div>
          <div className="rk-model-search">
            <SearchField label="Search models" value={query} onChange={setQuery} />
            {!matches.length && <p role="status">No models match your search.</p>}
          </div>
          <ul className="rk-model-list" aria-label={p.name + ' models'}>
            {matches.map((m) => (
              <li key={m.id} title={[m.id, ...m.efforts].join(' · ')}>
                <span>{m.name}</span>
                <small>
                  {[
                    m.contextWindow ? contextSize.format(m.contextWindow) + ' token context' : '',
                    m.efforts.length ? 'Reasoning' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

function Disconnect({ p, removed }: { p: Provider; removed: (message: string) => void }) {
  const { refreshModels } = useApp()
  return (
    <Remove
      label="Disconnect"
      warning={
        p.local
          ? 'Disconnect this model and remove its saved key? Slugs using it may lose access.'
          : 'Remove saved credentials for ' +
            p.name +
            '? Slugs using this provider may lose access.'
      }
      remove={async () => {
        await api(
          'models/' + encodeURIComponent(p.id),
          'DELETE',
          p.local ? { revision: p.local.revision } : undefined,
        )
        removed(
          p.local
            ? 'Local model disconnected.'
            : 'Saved credentials removed. Slugs may still have access through its server settings.',
        )
        await refreshModels()
      }}
    />
  )
}

/** Sign in, save a key, or configure the local server for one provider. */
function Connect({
  provider,
  done,
  cancel,
}: {
  cancel: () => void
  provider: Provider
  done: (message: string) => void
}) {
  const { refreshModels } = useApp()
  const request = useRequest()
  const [login, setLogin] = useState('')
  const [status, setStatus] = useState('')
  const active = useRef<string | null>(null)
  const path = 'models/' + encodeURIComponent(provider.id)
  useEffect(() => {
    active.current = null
    return () => {
      if (active.current) void api(active.current, 'DELETE').catch(() => {})
      active.current = 'closed'
    }
  }, [])
  async function signIn() {
    setStatus('')
    const { id } = await post<{ id: string }>(path + '/login', {})
    const url = 'login/' + encodeURIComponent(id)
    if (active.current === 'closed') {
      await api(url, 'DELETE')
      return
    }
    active.current = url
    setLogin(url)
  }
  async function finish(state: 'active' | 'ready' | 'failed') {
    if (active.current !== login) return
    try {
      await api(login, 'DELETE')
    } catch (cause) {
      if (!(cause instanceof RequestError && cause.status === 404)) throw cause
    }
    active.current = null
    setLogin('')
    if (state === 'failed') setStatus('Sign-in failed. Try again.')
    if (state === 'ready') {
      await request.run(refreshModels)
      done('Signed in to ' + provider.name + '.')
    }
  }
  const disconnect = (provider.connected || provider.local?.restricted) && (
    <fieldset disabled={request.busy} className="rk-disconnect">
      <Disconnect p={provider} removed={done} />
    </fieldset>
  )
  if (provider.local)
    return (
      <div className="oa rk-connect">
        <LocalSetup
          cancel={cancel}
          disconnect={disconnect}
          settings={provider.local}
          connected={provider.connected}
          request={request}
          clear={() => setStatus('')}
          saved={async () => {
            await refreshModels()
            done('Local model saved. Sending a message checks access.')
          }}
        />
        {request.error}
      </div>
    )
  if (login)
    return (
      <div className="oa rk-connect">
        <SignIn path={login} finish={finish} />
      </div>
    )
  return (
    <div className="oa rk-connect">
      {provider.oauth && (
        <SettingRow
          title={'Sign in with ' + provider.name}
          description="Use your existing account or plan. Slugs opens the provider’s sign-in page."
        >
          <Button size="small" disabled={request.busy} onClick={() => request.run(signIn)}>
            <LogIn size={14} aria-hidden />
            Sign in
          </Button>
        </SettingRow>
      )}
      {/* Pi 1.10 exposes only OAuth for Codex. The provider wire format has no apiKey flag. */}
      {provider.id === 'openai-codex' ? (
        <div className="rk-connect-footer">
          {disconnect}
          <Button size="small" variant="quiet" disabled={request.busy} onClick={cancel}>
            Cancel
          </Button>
        </div>
      ) : (
        <form
          className="oa-stack"
          onSubmit={(event) => {
            event.preventDefault()
            const form = event.currentTarget
            const key = new FormData(form).get('key')
            void request.run(async () => {
              setStatus('')
              await post(path + '/key', { key })
              form.reset()
              await refreshModels()
              done('API key saved for ' + provider.name + '.')
            })
          }}
        >
          <TextField
            type="password"
            label={provider.connected ? 'Replace credentials with an API key' : 'API key'}
            name="key"
            autoComplete="new-password"
            pattern=".*\S.*"
            disabled={request.busy}
            required
            autoFocus={!provider.oauth}
          />
          <div className="rk-connect-footer">
            {disconnect}
            <Button size="small" variant="quiet" disabled={request.busy} onClick={cancel}>
              Cancel
            </Button>
            <Button
              disabled={request.busy}
              type="submit"
              variant={provider.oauth ? 'quiet' : 'solid'}
              size="small"
            >
              {request.busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      )}
      {status && <p role="status">{status}</p>}
      {request.error}
    </div>
  )
}

type Role = 'model' | 'helper_model'

/** Each Slug's models, saved as soon as a choice is made. */
function ModelRoles() {
  const app = useApp()
  const slugs = app.state.slugs
  const [chosen, choose] = useState<string>()
  const slug = slugs.find((r) => r.id === chosen) ?? slugs[0]
  if (!slug) return null
  return (
    <SettingGroup
      title="Default models"
      description={
        slugs.length > 1
          ? 'Models each Slug uses. Conversations can still switch models.'
          : 'Models ' + slug.name + ' uses. Conversations can still switch models.'
      }
      action={
        slugs.length > 1 && (
          <Select
            size="small"
            label="Slug"
            value={slug.id}
            options={slugs.map((r) => ({
              value: r.id,
              label: slugName(r, slugs),
              icon: <Mark size={16} slug={r} decorative />,
            }))}
            onChange={choose}
          />
        )
      }
    >
      <Roles key={slug.id + ':' + slug.revision} slug={slug} />
    </SettingGroup>
  )
}

function Roles({ slug }: { slug: Slug }) {
  const app = useApp()
  const [saving, setSaving] = useState<Role | 'fallbacks'>()
  const [error, setError] = useState('')
  async function save(field: Role | 'fallbacks', change: Partial<Slug>) {
    setSaving(field)
    setError('')
    try {
      await saveProfile(app, slug, change)
      app.toast('Saved ' + slugName(slug, app.state.slugs) + '’s models.')
    } catch (cause) {
      const failure = saveFailure(cause)
      setError(
        failure.conflict
          ? slugName(slug, app.state.slugs) +
              ' changed elsewhere. Your choice wasn’t saved; try again.'
          : failure.error,
      )
    } finally {
      setSaving(undefined)
    }
  }
  const fallbackOptions = useMemo(
    () => app.models.filter((m) => m.id !== slug.model && !slug.fallbacks.includes(m.id)),
    [app.models, slug.model, slug.fallbacks],
  )
  return (
    <>
      <SettingRow title="Default model" description="Answers in new conversations.">
        <ModelPicker
          label="Default model"
          value={slug.model}
          busy={saving === 'model'}
          onChange={(id) => id && id !== slug.model && save('model', { model: id })}
        >
          <Missing value={slug.model} />
        </ModelPicker>
      </SettingRow>
      <SettingRow title="Helper model" description="Runs delegated background tasks.">
        <ModelPicker
          label="Helper model"
          value={slug.helper_model}
          empty="Same as default"
          busy={saving === 'helper_model'}
          onChange={(id) => id !== slug.helper_model && save('helper_model', { helper_model: id })}
        >
          <Missing value={slug.helper_model} />
        </ModelPicker>
      </SettingRow>
      <SettingRow
        title="Fallbacks"
        description={
          slug.fallbacks.length
            ? 'Tried in order: ' + slug.fallbacks.map((id) => modelName(id, app.models)).join(', ')
            : 'Tried in order if the default is unavailable. None yet.'
        }
      >
        {fallbackOptions.length > 0 && (
          <Popover
            label="Add fallback"
            align="end"
            trigger={(props) => (
              <button
                {...props}
                type="button"
                className="rk-setting-command"
                disabled={saving === 'fallbacks'}
              >
                <Plus size={13} aria-hidden />
                Add
              </button>
            )}
          >
            {(close) => (
              <ModelList
                label="Add fallback"
                models={fallbackOptions}
                providers={app.providers}
                selected={null}
                onSelect={(id) => {
                  close()
                  if (id) void save('fallbacks', { fallbacks: [...slug.fallbacks, id] })
                }}
              />
            )}
          </Popover>
        )}
        {slug.fallbacks.length > 0 && (
          <button
            type="button"
            className="rk-setting-command"
            onClick={() => app.open('slug', slug.id + '/settings/models')}
          >
            Reorder
          </button>
        )}
      </SettingRow>
      {error && (
        <p role="alert" className="rk-setting-error">
          {error}
        </p>
      )}
    </>
  )
}

/** A settings row's model choice, from the connected providers' models. */
export function ModelPicker({
  label,
  value,
  empty,
  busy,
  onChange,
  children,
}: {
  label: string
  value: string | null
  /** Offered first, for a role that can follow the main model. */
  empty?: string
  busy?: boolean
  onChange: (id: string | null) => void
  /** Shown in the button after the model's name. */
  children?: ReactNode
}) {
  const { models, providers } = useApp()
  const text = value ? modelName(value, models) : (empty ?? 'Choose a model')
  return (
    <Popover
      label={label}
      align="end"
      trigger={(props) => (
        <PickerButton
          popover={props}
          icon={value && <ModelMark id={value} />}
          label={label + ', ' + text + (busy ? ', saving' : '')}
          busy={busy}
          title={value ?? undefined}
        >
          {text}
          {children}
        </PickerButton>
      )}
    >
      {(close) => (
        <ModelList
          label={label}
          models={models}
          providers={providers}
          selected={value}
          empty={empty}
          onSelect={(id) => {
            close()
            onChange(id || null)
          }}
        />
      )}
    </Popover>
  )
}

/** Why a saved model isn't on offer: its provider is disconnected, or it's gone. */
export function missingModel(value: string | null, models: ModelOption[], providers: Provider[]) {
  if (!value || models.some((m) => m.id === value)) return
  const provider = providers.find((p) => p.id === modelProvider(value))
  return { disconnected: provider?.connected === false ? provider.name : undefined }
}

function Missing({ value }: { value: string | null }) {
  const { models, providers } = useApp()
  const missing = missingModel(value, models, providers)
  return (
    missing && (
      <small className="rk-picker-note">
        {missing.disconnected ? ' · ' + missing.disconnected + ' not connected' : ' · Unavailable'}
      </small>
    )
  )
}
