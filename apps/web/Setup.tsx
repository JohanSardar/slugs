import { useContext, useState, type ReactNode } from 'react'
import { Disclosure } from './ghoul/index.ts'
import { PlaceContext } from './workspaces/place.tsx'
import {
  Button,
  Dialog,
  IconButton,
  Popover,
  SearchList,
  TextField,
  type SearchListItem,
} from '@ghoul/ui'
import { ArrowRight, ChevronDown, LockKeyhole, Plus } from 'lucide-react'
import { Models } from './accounts/index.tsx'
import { Mark } from './Mark.tsx'
import { AccountPair } from './rinkie-account/Pair.tsx'
import { Instructions, Templates } from './templates/Templates.tsx'
import { marks } from './templates/template.ts'
import { describe, post, type Catalog } from './client.ts'
import { modelProvider, type ModelOption, type Rink } from '../../packages/contracts/index.ts'

export function effortLabel(id: string) {
  return id === 'xhigh' ? 'Extra high' : id.slice(0, 1).toUpperCase() + id.slice(1)
}

type ModelOptions = {
  models: ModelOption[]
  providers: Catalog['providers']
  selected: string
  controls?: ReactNode
  onSelect: (id: string) => void
  customize: () => void
}

export function ModelPicker({
  small,
  icon,
  ...options
}: ModelOptions & { small?: boolean; icon?: ReactNode }) {
  const current = options.models.find((m) => m.id === options.selected)
  const missing =
    !current && options.providers.length > 0 && modelProvider(options.selected) === 'local'
  const name =
    current?.name || options.selected.slice(options.selected.indexOf('/') + 1) || 'Choose model'
  return (
    <Popover
      label="Choose model"
      align="end"
      trigger={(props) => (
        <Button
          {...props}
          variant={small ? 'quiet' : 'outline'}
          size={small ? 'small' : 'medium'}
          data-model=""
          title={missing ? name + ' · Local model unavailable' : name}
        >
          {icon}
          <span>
            {name}
            {missing && ' · Unavailable'}
          </span>
          <ChevronDown size={13} />
        </Button>
      )}
    >
      {(close) => <ModelChoices {...options} close={close} />}
    </Popover>
  )
}

// Reuse the catalog order and provider identity everywhere a model can be picked.
export function ModelList({
  models,
  providers,
  selected,
  label = 'Find a model',
  onSelect,
  empty,
  onCustom,
}: Pick<ModelOptions, 'models' | 'providers' | 'onSelect'> & {
  selected: string | null
  label?: string
  empty?: string
  onCustom?: () => void
}) {
  const [query, setQuery] = useState('')
  const text = query.trim()
  const needle = text.toLowerCase()
  const names = new Map(providers.map((p) => [p.id, p.name]))
  const items: SearchListItem[] = []
  const fits = (value: string) => value.toLowerCase().includes(needle)
  if (empty && fits(empty))
    items.push({ id: '', label: empty, selected: selected === null, onSelect: () => onSelect('') })
  function add(id: string, name: string, provider: string) {
    const detail = names.get(provider) ?? provider
    if (fits(name + ' ' + id + ' ' + detail))
      items.push({
        id,
        label: name,
        detail,
        selected: id === selected,
        onSelect: () => onSelect(id),
      })
  }
  // A saved role stays editable if its provider is currently offline.
  const current = models.find((m) => m.id === selected)
  if (current) add(current.id, current.name, current.provider)
  else if (onCustom && selected)
    add(selected, selected.slice(selected.indexOf('/') + 1), modelProvider(selected))
  for (const m of models) if (m !== current) add(m.id, m.name, m.provider)
  if (onCustom) {
    const custom = {
      id: '\u0000custom',
      label: text || 'Custom model ID…',
      detail: text ? 'Custom ID' : undefined,
      onSelect: () => (text ? onSelect(text) : onCustom()),
    }
    // A gateway can list the exact provider/model ID under its own prefix.
    // Keep the literal ID ahead of those indirect matches.
    const exact = items.some((item) => item.id === text)
    if (
      !exact &&
      names.has(text.split('/')[0]) &&
      models.some((m) => m.id.slice(m.id.indexOf('/') + 1) === text)
    )
      items.unshift(custom)
    else items.push(custom)
  }
  const exact = text ? items.findIndex((item) => item.id === text) : -1
  if (exact > 0) items.unshift(...items.splice(exact, 1))
  return (
    <SearchList
      label={label}
      placeholder="Find a model or provider"
      query={query}
      onQuery={setQuery}
      empty="No connected model matches."
      items={items}
    />
  )
}

export function ModelChoices({
  models,
  providers,
  selected,
  controls,
  onSelect,
  customize,
  close,
}: ModelOptions & { close: () => void }) {
  return (
    <>
      <ModelList
        models={models}
        providers={providers}
        selected={selected}
        onSelect={(id) => {
          onSelect(id)
          close()
        }}
      />
      {controls}
      <footer>
        <Button
          size="small"
          variant="quiet"
          onClick={() => {
            close()
            customize()
          }}
        >
          <Plus size={14} /> Manage providers
        </Button>
      </footer>
    </>
  )
}

export function Welcome({ children }: { children: ReactNode }) {
  return (
    <main className="rk-welcome">
      <div className="rk-first">{children}</div>
    </main>
  )
}
export function Pair({
  pair,
  refresh,
}: {
  pair: (code: string) => Promise<void>
  refresh: () => Promise<unknown>
}) {
  const [code, change] = useState(''),
    [error, fail] = useState(''),
    [busy, working] = useState(false),
    // Claiming with an account asks for the pairing code itself.
    [claiming, claim] = useState(false)
  return (
    <Welcome>
      <Mark size={38} />
      <h1>Connect to Rinkie</h1>
      <AccountPair done={refresh} claiming={claim} />
      {!claiming && (
        <>
          <p>
            Use your invitation code or get a one-time code from Settings → Devices &amp; Account on
            a device you’ve already connected.
          </p>
          <form
            className="rk-stack"
            onSubmit={async (e) => {
              e.preventDefault()
              if (!code.trim() || busy) return
              working(true)
              try {
                await pair(code)
              } catch (err) {
                fail(describe(err))
              } finally {
                working(false)
              }
            }}
          >
            <TextField
              autoFocus
              label="Pairing code"
              autoComplete="off"
              type="password"
              required
              value={code}
              onChange={(e) => {
                change(e.target.value)
                fail('')
              }}
            />
            {error && <p role="alert">{error}</p>}
            <Button disabled={busy || !code.trim()} type="submit">
              {busy ? 'Connecting…' : 'Connect'}
              <ArrowRight size={16} />
            </Button>
          </form>
          <Disclosure className="rk-pair-help" summary="Connecting your first device?">
            Open the pairing file on the computer running Rinkie. The local installer saves it at{' '}
            <code>~/.rinkie/pairing.txt</code>.
          </Disclosure>
        </>
      )}
    </Welcome>
  )
}
export function CreateRink({
  models,
  providers,
  refreshModels,
  after,
  previous,
}: {
  after: (chat: string, rink: Rink) => Promise<void>
  previous: Rink[]
  refreshModels: () => Promise<void>
} & Catalog) {
  const workspace = useContext(PlaceContext)?.current.id
  const [name, setName] = useState('')
  const displayName = name.trim() || (previous.length ? '' : 'Atlas')
  const [mark, choose] = useState(previous.length % marks.length)
  const [selected, set] = useState('')
  const [busy, working] = useState(false)
  const [error, fail] = useState('')
  const [configuring, configure] = useState(false)
  const [editingLocal, keepSetup] = useState(false)
  const [soul, write] = useState({ text: '', copied: false })
  const [files, updateFiles] = useState<Rink['mind']>({})
  // An explicitly chosen document can be empty. Keep manual setup's blank default.
  const mind = soul.copied || soul.text.trim() ? { 'SOUL.md': soul.text, ...files } : files
  const model =
    selected ||
    previous[0]?.model ||
    models.find((m) => m.id === 'openai-codex/gpt-6.3-astra')?.id ||
    models[0]?.id
  // An update from a second device must not unmount an unfinished first setup.
  const needsSetup = !models.length || editingLocal
  const setup = (
    <Models
      models={models}
      providers={providers}
      refresh={refreshModels}
      onDraft={needsSetup ? keepSetup : undefined}
    />
  )
  return (
    <div className="rk-create">
      {!previous.length && (
        <>
          <Mark size={40} rink={{ name: name || 'Rink', mark }} />
          <h1>{needsSetup ? 'Choose a provider' : 'Meet your first Rink'}</h1>
          <p>
            {needsSetup
              ? 'Connect a model to start your first conversation. Rinkie encrypts your saved keys.'
              : 'Choose a name and a model. You can change both later.'}
          </p>
        </>
      )}
      {needsSetup ? (
        setup
      ) : (
        <>
          <form
            className="rk-stack"
            onSubmit={async (e) => {
              e.preventDefault()
              if (busy || !displayName || !model) return
              working(true)
              try {
                const { chat, rink } = await post<{ chat: string; rink: Rink }>('rinks', {
                  workspace,
                  name: displayName,
                  model,
                  mark,
                  mind,
                })
                await after(chat, rink)
              } catch (err) {
                fail(
                  navigator.onLine
                    ? describe(err)
                    : 'You’re offline. Your draft is still here. Reconnect and try again.',
                )
              } finally {
                working(false)
              }
            }}
          >
            <TextField
              autoFocus
              label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required={!!previous.length}
              placeholder={previous.length ? 'Rink name' : 'Atlas'}
            />
            <div className="rk-inline">
              <span>Mark</span>
              <div className="rk-spacer" />
              {marks.map((i) => (
                <IconButton
                  label={'Choose mark ' + (i + 1)}
                  size="small"
                  key={i}
                  variant="quiet"
                  aria-pressed={mark % marks.length === i}
                  onClick={() => choose(i)}
                >
                  <Mark size={21} rink={{ mark: i, name }} decorative />
                </IconButton>
              ))}
            </div>
            <div className="rk-inline">
              <span>Model</span>
              <div className="rk-spacer" />
              <ModelPicker
                models={models}
                providers={providers}
                selected={model}
                onSelect={set}
                customize={() => configure(true)}
              />
            </div>
            {model && !models.some((m) => m.id === model) && (
              <small role="status">
                {model} is unavailable here. Choose another model or connect its provider to chat.
              </small>
            )}
            <label className="rk-field">
              Personality <small>Optional</small>
              <textarea
                rows={3}
                placeholder="How should this Rink work with you?"
                value={soul.text}
                onChange={(e) => write({ text: e.target.value, copied: false })}
              />
            </label>
            <Instructions files={files} update={updateFiles} />
            {error && <p role="alert">{error}</p>}
            <Templates
              rinks={previous}
              models={models}
              draft={{ model, mark, mind }}
              apply={(settings) => {
                if (settings.mark !== undefined) choose(settings.mark)
                if (settings.model) set(settings.model)
                const { 'SOUL.md': personality, ...extra } = settings.mind
                if (personality !== undefined) write({ text: personality, copied: true })
                updateFiles({ ...files, ...extra })
              }}
            >
              <Button
                type="submit"
                disabled={!displayName || !model}
                aria-disabled={busy || undefined}
              >
                {busy ? 'Creating…' : 'Create Rink'}
                <ArrowRight size={15} />
              </Button>
            </Templates>
          </form>
          <Dialog title="Model providers" open={configuring} onClose={() => configure(false)}>
            {configuring && setup}
          </Dialog>
        </>
      )}
      {!previous.length && (
        <div className="rk-privacy">
          <LockKeyhole size={13} />
          Memory is private to this Rink unless you share it.
        </div>
      )}
    </div>
  )
}
