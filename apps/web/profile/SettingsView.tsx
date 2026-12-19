import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { Button, IconButton, Popover, Switch } from '@ghoul/ui'
import { ArrowDown, ArrowUp, ChevronRight, Plus, X } from 'lucide-react'
import {
  modelProvider,
  type Mode,
  type ModelOption,
  type Rink,
} from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { effortLabel, ModelList } from '../Setup.tsx'
import { marks } from '../templates/template.ts'
import { Mark } from '../Mark.tsx'
import { Select, type SelectOption } from '../ghoul/index.ts'
import { ModelMark, modelName } from '../settings/ModelMark.tsx'
import { SettingGroup, SettingRow } from '../settings/Rows.tsx'
import { PickerButton } from '../settings/SearchPicker.tsx'
import { latestProfile, profileEditor, saveFailure, saveProfile } from './editor.ts'
import { ProfileNotice } from './Feedback.tsx'
import { CapabilitiesView } from './CapabilitiesView.tsx'
import { ContextView } from './ContextView.tsx'
import { MemoryView } from './MemoryView.tsx'
import { NewFile } from './NewFile.tsx'
import { PanelPage } from './PanelPage.tsx'
import { UsageView } from './UsageView.tsx'
import { leaveFrom, LinkRow, useReturn } from './Rows.tsx'
import { fileAbout, fileTitle, useMind } from './mind.ts'
import { markNames, rinkName } from './types.ts'

const modes: SelectOption<Mode>[] = [
  {
    value: 'ask',
    label: 'Ask',
    description: 'Requests approval before consequential actions.',
  },
  { value: 'auto', label: 'Auto', description: 'Uses judgment about when to ask.' },
  {
    value: 'full',
    label: 'Full access',
    description: 'Acts independently within granted permissions.',
  },
]

/** Pages behind the Settings tab, with the words each one is opened by. */
const pages = {
  memory: 'Memory',
  models: 'More models',
  sharing: 'Memory sharing',
  contacts: 'Contacts',
  capabilities: 'What it can do now',
  usage: 'Usage',
  context: 'Current context',
} as const
type Page = keyof typeof pages

function setup(rink: Rink) {
  return {
    name: rink.name.trim(),
    mark: rink.mark,
    group_description: rink.group_description,
    mode: rink.mode,
    model: rink.model.trim(),
    effort: rink.effort || null,
    helper_model: rink.helper_model?.trim() || null,
    check_model: rink.check_model?.trim() || null,
    fallbacks: rink.fallbacks,
    auto_models: rink.auto_models,
    shares: rink.shares,
    contacts: rink.contacts,
  }
}
const sameSetup = (a: Rink, b: Rink) => JSON.stringify(setup(a)) === JSON.stringify(setup(b))
const useSetup = profileEditor<{ draft: Rink }>(({ draft, base }) => !sameSetup(draft, base))
// Whether Advanced is open, so returning from one of its pages shows it again.
const advanced = new Set<string>()

export function SettingsView({ rink, page: name }: { rink: Rink; page?: string }) {
  const app = useApp()
  const { state, update, read, isDirty } = useSetup(app, rink, () => ({ draft: rink }))
  const { base, draft, saving, error, conflict } = state
  const page = name && Object.hasOwn(pages, name) ? (name as Page) : undefined
  const go = (view: string) => app.open('rink', rink.id + '/' + view)

  // Model activity and edits in other windows can update the same snapshot.
  useEffect(() => {
    if (saving || base.revision >= rink.revision) return
    if (!isDirty) update({ base: rink, draft: rink, error: null, conflict: false })
    else if (sameSetup(base, rink)) update({ base: rink })
  }, [rink, base, isDirty, saving, update])

  function edit(changes: Partial<Rink>) {
    update({ draft: { ...read().draft, ...changes }, ...(conflict ? {} : { error: null }) })
  }
  const discard = (latest = rink) =>
    update({ base: latest, draft: latest, error: null, conflict: false })
  async function reload() {
    const current = await latestProfile(app, rink.id)
    if (!current) update({ error: 'Couldn’t reload. Your changes are still here.' })
    else if (read().draft === draft) discard(current)
  }
  async function save() {
    const changes = setup(draft)
    if (!changes.name) return update({ error: 'Enter a name.' })
    if (!changes.model) return update({ error: 'Choose a model.' })
    update({ saving: true, error: null, conflict: false })
    try {
      const saved = await saveProfile(app, base, changes, (current) => sameSetup(draft, current))
      const latest = read().draft
      update({ base: saved, draft: latest === draft ? saved : latest, saving: false })
      app.toast(`Saved ${changes.name}’s settings.`)
    } catch (cause) {
      update(saveFailure(cause))
    }
  }

  const flush = page === 'memory' || page === 'context'
  return (
    <div
      className="rk-pr-body"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          if (isDirty && !saving) void save()
        }
      }}
    >
      <PanelPage
        title={page ? pages[page] : 'Settings'}
        back={page && 'Settings'}
        onBack={() => go('settings')}
        flush={flush}
      >
        {!page && <Home rink={rink} draft={draft} edit={edit} />}
        {page === 'models' && <MoreModels draft={draft} edit={edit} />}
        {page === 'sharing' && <Sharing rink={rink} draft={draft} edit={edit} />}
        {page === 'contacts' && <Contacts rink={rink} draft={draft} edit={edit} />}
        {page === 'capabilities' && <CapabilitiesView rink={rink} />}
        {page === 'usage' && (
          <div className="rk-rink-settings">
            <UsageView rink={rink} />
          </div>
        )}
        {page === 'memory' && <MemoryView rink={rink} />}
        {page === 'context' && <ContextView rink={rink} />}
      </PanelPage>
      {error && (
        <ProfileNotice message={error}>
          {conflict && (
            <Button variant="quiet" size="small" onClick={() => void reload()}>
              Reload latest
            </Button>
          )}
        </ProfileNotice>
      )}
      {(isDirty || saving) && (
        <footer className="rk-page-save">
          <span>Unsaved changes</span>
          <Button variant="quiet" size="small" disabled={saving} onClick={() => discard()}>
            Discard
          </Button>
          <Button size="small" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </footer>
      )}
    </div>
  )
}

type Editing = { draft: Rink; edit: (changes: Partial<Rink>) => void }

function Home({ rink, draft, edit }: Editing & { rink: Rink }) {
  const app = useApp()
  const id = useId()
  const mind = useMind(app, rink)
  const list = useReturn(rink.id)
  const [more, setMore] = useState(advanced.has(rink.id))
  const [adding, add] = useState(false)
  const model = app.models.find((m) => m.id === draft.model)
  const efforts = model
    ? [...new Set([...model.efforts, ...(draft.effort ? [draft.effort] : [])])]
    : [...new Set(['low', 'medium', 'high', ...(draft.effort ? [draft.effort] : [])])]
  const memories = app.state.memories.filter((m) => m.rink === rink.id).length
  const peers = app.state.rinks.length - 1
  const some = (n: number) => (n ? n + (n === 1 ? ' Rink' : ' Rinks') : 'None')
  const open = (row: string, view: string) => () => {
    leaveFrom(rink.id, row)
    app.open('rink', rink.id + '/' + view)
  }
  return (
    <div className="rk-rink-settings" ref={list}>
      <SettingGroup title="Profile">
        <SettingRow title={<label htmlFor={id + '-name'}>Name</label>}>
          <input
            id={id + '-name'}
            className="rk-text"
            value={draft.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </SettingRow>
        <SettingRow title="Mark">
          <div className="rk-profile-marks" role="group" aria-label="Choose a mark">
            {marks.map((mark) => (
              <IconButton
                key={mark}
                label={markNames[mark]}
                title={markNames[mark]}
                size="small"
                variant="quiet"
                aria-pressed={draft.mark % marks.length === mark}
                onClick={() => edit({ mark })}
              >
                <Mark size={20} rink={{ name: draft.name, mark }} decorative />
              </IconButton>
            ))}
          </div>
        </SettingRow>
        <div className="rk-setting" data-stack>
          <div className="rk-setting-text">
            <strong>
              <label htmlFor={id + '-about'}>Role in groups</label>
            </strong>
            <small id={id + '-about-hint'}>Helps decide who replies.</small>
          </div>
          <textarea
            id={id + '-about'}
            className="rk-text"
            rows={2}
            placeholder="What should this Rink handle?"
            aria-describedby={id + '-about-hint'}
            value={draft.group_description}
            onChange={(e) => edit({ group_description: e.target.value })}
          />
        </div>
      </SettingGroup>

      <SettingGroup title="Model and permissions">
        <SettingRow title="Model">
          <ModelPicker
            label="Model"
            value={draft.model}
            onChange={(next) => {
              if (!next) return
              const chosen = app.models.find((m) => m.id === next)
              const keep = !chosen || !draft.effort || chosen.efforts.includes(draft.effort)
              edit({ model: next, ...(keep ? {} : { effort: null }) })
            }}
          />
        </SettingRow>
        {efforts.length > 0 && (
          <SettingRow title="Reasoning">
            <Select
              size="small"
              label="Reasoning"
              value={draft.effort ?? ''}
              onChange={(effort) => edit({ effort: effort || null })}
              options={[
                { value: '', label: 'Model default' },
                ...efforts.map((level) => ({ value: level, label: effortLabel(level) })),
              ]}
            />
          </SettingRow>
        )}
        <SettingRow
          title="Permissions"
          description={modes.find((m) => m.value === draft.mode)?.description}
        >
          <Select
            size="small"
            label="Permissions"
            value={draft.mode}
            options={modes}
            onChange={(mode) => edit({ mode })}
          />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Instructions and memory">
        {mind.documents.map((file) => (
          <LinkRow
            key={file}
            id={file}
            title={fileTitle(file)}
            description={fileAbout(file)}
            value={
              Object.hasOwn(mind.state.drafts, file)
                ? 'Unsaved'
                : !mind.saved[file]?.trim() && 'Empty'
            }
            onOpen={open(file, 'file/' + encodeURIComponent(file))}
          />
        ))}
        <LinkRow
          id="memory"
          title="Memory"
          description="Facts saved from conversations"
          value={memories || 'None'}
          onOpen={open('memory', 'settings/memory')}
        />
      </SettingGroup>

      <section className="rk-setting-group">
        <button
          type="button"
          className="rk-routine-disclosure"
          aria-expanded={more}
          aria-controls={id + '-more'}
          onClick={() => {
            if (more) advanced.delete(rink.id)
            else advanced.add(rink.id)
            setMore(!more)
          }}
        >
          <ChevronRight size={14} aria-hidden /> Advanced
        </button>
        {more && (
          <div className="rk-setting-list" id={id + '-more'}>
            <LinkRow
              id="models"
              title={pages.models}
              description="Helpers, reviews, automatic choice and fallbacks"
              onOpen={open('models', 'settings/models')}
            />
            {peers > 0 && (
              <LinkRow
                id="sharing"
                title={pages.sharing}
                description="Who can read all its memories"
                value={some(draft.shares.length)}
                onOpen={open('sharing', 'settings/sharing')}
              />
            )}
            {peers > 0 && (
              <LinkRow
                id="contacts"
                title={pages.contacts}
                description="Rinks it can send work to"
                value={some(draft.contacts.length)}
                onOpen={open('contacts', 'settings/contacts')}
              />
            )}
            <LinkRow
              id="capabilities"
              title={pages.capabilities}
              description="Its accounts, tools and Computers"
              onOpen={open('capabilities', 'settings/capabilities')}
            />
            <LinkRow
              id="context"
              title={pages.context}
              description="What the model reads before it answers"
              onOpen={open('context', 'settings/context')}
            />
            <LinkRow
              id="usage"
              title={pages.usage}
              description="Model calls, tokens and cost"
              onOpen={open('usage', 'settings/usage')}
            />
            <LinkRow
              id="history"
              title="Change history"
              description="Compare and restore earlier versions"
              onOpen={open('history', 'history')}
            />
            <button type="button" className="rk-setting rk-setting-link" onClick={() => add(true)}>
              <span className="rk-setting-text">
                <strong>New file</strong>
                <small>Add an instruction file</small>
              </span>
              <Plus size={14} aria-hidden />
            </button>
          </div>
        )}
      </section>
      {adding && <NewFile rink={rink} close={() => add(false)} />}
    </div>
  )
}

function ModelPicker({
  label,
  value,
  empty,
  onChange,
}: {
  label: string
  value: string | null
  /** Offered first, for a role that can follow the main model. */
  empty?: string
  onChange: (next: string | null) => void
}) {
  const { models, providers } = useApp()
  const text = value ? modelName(value, models) : (empty ?? 'Choose a model')
  const provider = value ? providers.find((p) => p.id === modelProvider(value)) : undefined
  const missing = value && !models.some((m) => m.id === value)
  return (
    <>
      <Popover
        label={label}
        align="end"
        trigger={(props) => (
          <PickerButton
            popover={props}
            icon={value && <ModelMark id={value} />}
            label={label + ', ' + text}
            title={value ?? undefined}
          >
            {text}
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
            onSelect={(next) => {
              onChange(next || null)
              close()
            }}
          />
        )}
      </Popover>
      {missing && providers.length > 0 && (
        <small className="rk-setting-missing">
          {provider?.connected === false ? provider.name + ' is not connected' : 'Unavailable now'}
        </small>
      )}
    </>
  )
}

function AddModel({
  label,
  models,
  onAdd,
}: {
  label: string
  models: ModelOption[]
  onAdd: (id: string) => void
}) {
  const { providers } = useApp()
  if (!models.length) return null
  return (
    <Popover
      label={label}
      align="end"
      trigger={(props) => (
        <Button {...props} aria-label={label} variant="quiet" size="small">
          <Plus size={14} aria-hidden /> Add
        </Button>
      )}
    >
      {(close) => (
        <ModelList
          label={label}
          models={models}
          providers={providers}
          selected={null}
          onSelect={(id) => {
            close()
            if (id) onAdd(id)
          }}
        />
      )}
    </Popover>
  )
}

function ModelRow({ id, children }: { id: string; children: ReactNode }) {
  const { models } = useApp()
  return (
    <li>
      <ModelMark id={id} />
      <span title={id}>{modelName(id, models)}</span>
      {children}
    </li>
  )
}

function MoreModels({ draft, edit }: Editing) {
  const { models } = useApp()
  const { fallbacks, auto_models: auto } = draft
  const remaining = useMemo(
    () => ({
      fallbacks: models.filter((m) => m.id !== draft.model && !fallbacks.includes(m.id)),
      auto: models.filter((m) => !auto.includes(m.id)),
    }),
    [models, draft.model, fallbacks, auto],
  )
  function move(index: number, delta: -1 | 1) {
    const next = [...fallbacks]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item)
    edit({ fallbacks: next })
  }
  return (
    <div className="rk-rink-settings">
      <div className="rk-setting-list">
        <SettingRow title="Helper model" description="Runs delegated background tasks.">
          <ModelPicker
            label="Helper model"
            value={draft.helper_model}
            empty="Same as main"
            onChange={(id) => edit({ helper_model: id })}
          />
        </SettingRow>
        <SettingRow title="Review model" description="Runs independent verification checks.">
          <ModelPicker
            label="Review model"
            value={draft.check_model}
            empty="Same as main"
            onChange={(id) => edit({ check_model: id })}
          />
        </SettingRow>
      </div>
      <SettingGroup
        title="Automatic choice"
        description="The main model picks one of these for each request unless you choose a model."
        action={
          <AddModel
            label="Add a model to choose from"
            models={remaining.auto}
            onAdd={(id) => edit({ auto_models: [...auto, id] })}
          />
        }
      >
        {auto.length ? (
          <ul className="rk-model-rows">
            {auto.map((id) => (
              <ModelRow key={id} id={id}>
                <IconButton
                  label={'Remove ' + modelName(id, models)}
                  variant="quiet"
                  size="small"
                  onClick={() => edit({ auto_models: auto.filter((x) => x !== id) })}
                >
                  <X size={14} aria-hidden />
                </IconButton>
              </ModelRow>
            ))}
          </ul>
        ) : (
          <p className="rk-setting-empty">Off. Every request uses the main model.</p>
        )}
      </SettingGroup>
      <SettingGroup
        title="Fallbacks"
        description="Tried in order if the main model is unavailable."
        action={
          <AddModel
            label="Add a fallback"
            models={remaining.fallbacks}
            onAdd={(id) => edit({ fallbacks: [...fallbacks, id] })}
          />
        }
      >
        {fallbacks.length ? (
          <ol className="rk-model-rows">
            {fallbacks.map((id, i) => (
              <ModelRow key={id} id={id}>
                <IconButton
                  label={'Move ' + modelName(id, models) + ' up'}
                  variant="quiet"
                  size="small"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={14} aria-hidden />
                </IconButton>
                <IconButton
                  label={'Move ' + modelName(id, models) + ' down'}
                  variant="quiet"
                  size="small"
                  disabled={i === fallbacks.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={14} aria-hidden />
                </IconButton>
                <IconButton
                  label={'Remove ' + modelName(id, models)}
                  variant="quiet"
                  size="small"
                  onClick={() => edit({ fallbacks: fallbacks.filter((x) => x !== id) })}
                >
                  <X size={14} aria-hidden />
                </IconButton>
              </ModelRow>
            ))}
          </ol>
        ) : (
          <p className="rk-setting-empty">None yet.</p>
        )}
      </SettingGroup>
    </div>
  )
}

/** Every other Rink with one switch. */
function Peers({
  rink,
  chosen,
  label,
  detail,
  onChange,
}: {
  rink: Rink
  chosen: string[]
  label: (name: string) => string
  detail?: (peer: Rink) => string | undefined
  onChange: (next: string[]) => void
}) {
  const { state } = useApp()
  return (
    <div className="rk-setting-list">
      {state.rinks
        .filter((r) => r.id !== rink.id)
        .map((peer) => (
          <div key={peer.id} className="rk-setting">
            <Mark rink={peer} size={18} decorative />
            <div className="rk-setting-text">
              <strong>{rinkName(peer, state.rinks)}</strong>
              {detail?.(peer) && <small>{detail(peer)}</small>}
            </div>
            <Switch
              label=""
              aria-label={label(rinkName(peer, state.rinks))}
              checked={chosen.includes(peer.id)}
              onChange={(e) =>
                onChange(
                  e.target.checked ? [...chosen, peer.id] : chosen.filter((id) => id !== peer.id),
                )
              }
            />
          </div>
        ))}
    </div>
  )
}

function Sharing({ rink, draft, edit }: Editing & { rink: Rink }) {
  const { state } = useApp()
  const inbound = state.rinks.filter(
    (r) =>
      r.id !== rink.id &&
      (r.shares.includes(rink.id) ||
        state.memories.some((m) => m.rink === r.id && m.readers.includes(rink.id))),
  )
  return (
    <div className="rk-rink-settings">
      <p className="rk-pr-hint">
        Shares all of {rink.name}’s current and future memories. Chats and credentials stay
        separate. Turning one off keeps memories you shared individually.
      </p>
      <Peers
        rink={rink}
        chosen={draft.shares}
        label={(name) => `Share all ${rink.name} memories with ${name}`}
        detail={(peer) => {
          const count = state.memories.filter(
            (m) => m.rink === rink.id && m.readers.includes(peer.id),
          ).length
          return count ? count + ' shared individually' : undefined
        }}
        onChange={(shares) => edit({ shares })}
      />
      {inbound.length > 0 && (
        <p className="rk-pr-hint">
          {rink.name} can also read memories from{' '}
          {new Intl.ListFormat(undefined, { type: 'conjunction' }).format(
            inbound.map((r) => rinkName(r, state.rinks)),
          )}
          .
        </p>
      )}
    </div>
  )
}

function Contacts({ rink, draft, edit }: Editing & { rink: Rink }) {
  return (
    <div className="rk-rink-settings">
      <p className="rk-pr-hint">
        {rink.name} and its Helpers can send requests to these Rinks from private chats. Each one
        receives the brief in its main chat and can return a result. Files and memory keep their own
        permissions.
      </p>
      <Peers
        rink={rink}
        chosen={draft.contacts}
        label={(name) => `Allow ${rink.name} to contact ${name}`}
        onChange={(contacts) => edit({ contacts })}
      />
    </div>
  )
}
