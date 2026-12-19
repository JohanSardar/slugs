import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, TextField } from '@ghoul/ui'
import { ArrowUpRight, ChevronRight, Plus, Puzzle } from 'lucide-react'
import type { Change, Listing, Plan, Server } from '../../../packages/extensions/index.ts'
import type { InstalledPlugin, PluginReview } from '../../api/extensions.ts'
import { api, useApp } from '../client.ts'
import { rinkName } from '../profile/types.ts'
import { SearchField } from '../SearchField.tsx'
import { Problem, useRequest } from './common.tsx'
import { status } from './catalog.tsx'
import { ChoiceMenu } from './choice.tsx'
import './plugins.css'

type Review = Extract<PluginReview, { plan: Plan }>
type Choice = { source?: string; folder?: string; file?: File }

function useRinkLabel() {
  const { state } = useApp()
  return (id: string) => {
    const rink = state.rinks.find((r) => r.id === id)
    return rink ? rinkName(rink, state.rinks) : 'Deleted Rink'
  }
}

const count = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')
const actions: Record<Change['action'], string> = {
  add: 'Add',
  update: 'Update',
  unchanged: 'Unchanged',
  remove: 'Remove',
  'keep edited': 'Keep, edited',
}

function send(rink: string, choice: Choice, install = false) {
  const query = new URLSearchParams({ rink })
  if (choice.source) query.set('source', choice.source)
  if (choice.folder) query.set('folder', choice.folder)
  if (choice.file) query.set('name', choice.file.name)
  if (install) query.set('apply', '1')
  const body = choice.file ? new Blob([choice.file], { type: 'application/zip' }) : undefined
  return api<PluginReview>('extensions?' + query, 'POST', body)
}

// Plugins add skills to one Rink and name MCP servers. Installing grants no
// access. Each server connects separately like any account.
export function Plugins({ connect }: { connect: (server: Server) => void }) {
  const { state } = useApp()
  const [installed, setInstalled] = useState<InstalledPlugin[]>()
  const [adding, setAdding] = useState<false | { rink?: string; source?: string }>(false)
  const [expanded, setExpanded] = useState<string>()
  const [status, setStatus] = useState<{ key: string; message: string }>()
  const { run, error } = useRequest()
  const load = useCallback(() => api<InstalledPlugin[]>('extensions').then(setInstalled), [])
  // File states follow Rink edits, so reload when Rinks change.
  useEffect(() => void run(load), [load, state.rinks])
  useEffect(() => {
    if (status) document.getElementById('plugin-' + status.key)?.focus()
  }, [status])
  async function done(key: string, message: string) {
    setAdding(false)
    await load()
    setExpanded(key)
    setStatus({ key, message })
  }
  const label = useRinkLabel()
  return (
    <section className="oa-stack oa-plugins" aria-labelledby="plugins-title">
      <div className="oa-line">
        <strong id="plugins-title" className="oa-grow">
          Plugins
        </strong>
        {!adding && (
          <Button
            size="small"
            variant="quiet"
            disabled={!state.rinks.length}
            onClick={() => {
              setStatus(undefined)
              setAdding({})
            }}
          >
            <Plus size={14} aria-hidden />
            Add plugin
          </Button>
        )}
      </div>
      {adding ? (
        <AddPlugin
          {...adding}
          close={() => setAdding(false)}
          installed={(review) =>
            done(
              review.plan.rink + '/' + review.plugin.id,
              (review.mode === 'update' ? 'Updated on ' : 'Installed on ') +
                label(review.plan.rink) +
                '.' +
                (review.plugin.servers.length ? ' Connect its MCP servers to use them.' : ''),
            )
          }
        />
      ) : (
        <p>
          {installed?.length
            ? 'Skills from a plugin work like the Rink’s own. Edits you make are kept.'
            : 'Add a Grok or Rinkie plugin to give a Rink its skills. Installing grants no access to accounts.'}
        </p>
      )}
      {error}
      <div className="oa-grid">
        {installed?.map((plugin) => {
          const key = plugin.rink + '/' + plugin.id
          const open = expanded === key
          const skills = plugin.files.filter((f) => f.file.startsWith('skills/')).length
          const servers = plugin.details.servers?.length ?? 0
          return (
            <div key={key} className="oa-panel" data-open={open}>
              <button
                type="button"
                id={'plugin-' + key}
                aria-expanded={open}
                className="oa-heading"
                onClick={() => {
                  setStatus(undefined)
                  setExpanded(open ? undefined : key)
                }}
              >
                <Puzzle size={17} />
                <span className="oa-grow">
                  <strong>{plugin.name}</strong>
                  <small>
                    {[
                      plugin.version,
                      label(plugin.rink),
                      skills && count(skills, 'skill'),
                      servers && count(servers, 'MCP server'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
                <ChevronRight size={16} />
              </button>
              {status?.key === key && (
                <small role="status" className="oa-indent">
                  {status.message}
                </small>
              )}
              {open && (
                <Details
                  plugin={plugin}
                  connect={connect}
                  update={() => {
                    setExpanded(undefined)
                    setAdding({
                      rink: plugin.rink,
                      source: plugin.source.startsWith('github:') ? plugin.source : undefined,
                    })
                  }}
                  removed={async (message) => {
                    setExpanded(undefined)
                    await load()
                    setStatus({ key: 'removed', message })
                  }}
                />
              )}
            </div>
          )
        })}
      </div>
      {status?.key === 'removed' && <small role="status">{status.message}</small>}
    </section>
  )
}

function Servers({ servers, connect }: { servers: Server[]; connect: (s: Server) => void }) {
  const { state } = useApp()
  if (!servers.length) return null
  return (
    <div className="oa-stack">
      <strong>MCP servers</strong>
      {servers.map((server) => {
        const accounts = state.connections.filter((c) => c.kind === 'mcp' && c.url === server.url)
        const linked = accounts.find((a) => status(a) === 'Connected') ?? accounts[0]
        return (
          <div key={server.name} className="oa-line">
            <span className="oa-grow">
              {server.name}
              <small>
                {server.url
                  ? linked
                    ? linked.name + ' · ' + status(linked)
                    : server.url
                  : 'Runs ' + server.command + ' on a computer. Add it there yourself.'}
              </small>
            </span>
            {server.url && !linked && (
              <Button size="small" variant="quiet" onClick={() => connect(server)}>
                Connect
              </Button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function About({ details }: { details: Partial<Review['plugin']> }) {
  return (
    <>
      {details.description && <p>{details.description}</p>}
      {(details.author || details.homepage) && (
        <small>
          {details.author && 'By ' + details.author}
          {details.author && details.homepage && ' · '}
          {details.homepage && (
            <a href={details.homepage} target="_blank" rel="noreferrer">
              {new URL(details.homepage).host}
              <ArrowUpRight size={12} aria-hidden />
            </a>
          )}
        </small>
      )}
    </>
  )
}

function Skipped({ skipped }: { skipped?: string[] }) {
  return skipped?.length ? (
    <p>
      {'Not installed: ' + skipped.join(', ') + '. Rinkie installs skills and lists MCP servers.'}
    </p>
  ) : null
}

function Details({
  plugin,
  connect,
  update,
  removed,
}: {
  plugin: InstalledPlugin
  connect: (s: Server) => void
  update: () => void
  removed: (message: string) => Promise<void>
}) {
  const { open } = useApp()
  const label = useRinkLabel()
  const [removal, setRemoval] = useState<Plan>()
  const { run, busy, error } = useRequest()
  const path = 'extensions/' + encodeURIComponent(plugin.rink) + '/' + encodeURIComponent(plugin.id)
  const states = {
    installed: '',
    edited: 'Edited after installing',
    missing: 'Deleted from the Rink',
  }
  return (
    <div className="oa-stack oa-detail">
      <About details={plugin.details} />
      <strong>Installed files</strong>
      <div className="oa-stack oa-files">
        {!plugin.files.length && <small>None</small>}
        {plugin.files.map((f) => (
          <div key={f.file} className="oa-line">
            {f.state === 'missing' ? (
              <span>{f.file}</span>
            ) : (
              <Button
                size="small"
                variant="quiet"
                title="Open in Mind"
                onClick={() => open('rink', plugin.rink + '/mind/' + encodeURIComponent(f.file))}
              >
                {f.file}
              </Button>
            )}
            {f.state !== 'installed' && <small>{states[f.state]}</small>}
          </div>
        ))}
      </div>
      <Servers servers={plugin.details.servers ?? []} connect={connect} />
      <Skipped skipped={plugin.details.skipped} />
      <small>{'From ' + plugin.source + ' · ' + new Date(plugin.installed).toLocaleString()}</small>
      {removal ? (
        <div className="oa-stack">
          <p>
            {'Remove ' + plugin.name + ' from ' + label(plugin.rink) + '?'}
            {removal.changes.map((c) =>
              c.action === 'keep edited'
                ? '\nKeeps ' + c.file + ' because it was edited.'
                : '\nRemoves ' + c.file + '.',
            )}
            {remote(plugin) ? '\nConnected MCP servers stay in Connections.' : ''}
          </p>
          <div className="oa-line">
            <Button
              size="small"
              variant="quiet"
              disabled={busy}
              onClick={() => setRemoval(undefined)}
            >
              Cancel
            </Button>
            <Button
              size="small"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const plan = await api<Plan>(path, 'DELETE')
                  const kept = plan.changes.filter((c) => c.action === 'keep edited').length
                  await removed(
                    'Removed ' +
                      plugin.name +
                      ' from ' +
                      label(plugin.rink) +
                      '.' +
                      (kept ? ' Kept ' + count(kept, 'edited file') + '.' : ''),
                  )
                })
              }
            >
              {busy ? 'Removing…' : 'Remove'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="oa-line">
          <Button size="small" variant="quiet" onClick={update}>
            Update
          </Button>
          <Button
            size="small"
            variant="quiet"
            disabled={busy}
            onClick={() =>
              run(async () => setRemoval(await api<Plan>(path + '?preview=1', 'DELETE')))
            }
          >
            Remove
          </Button>
        </div>
      )}
      {error}
    </div>
  )
}
const remote = (p: InstalledPlugin) => p.details.servers?.some((s) => s.url)

function AddPlugin({
  rink: fixed,
  source: initial,
  close,
  installed,
}: {
  rink?: string
  source?: string
  close: () => void
  installed: (review: Review) => Promise<void>
}) {
  const { state, rink: current } = useApp()
  const label = useRinkLabel()
  const [rink, setRink] = useState(fixed ?? current.id)
  const [source, setSource] = useState(initial ?? '')
  const [file, setFile] = useState<File>()
  const [listing, setListing] = useState<{ found: Listing; from: Choice }>()
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [review, setReview] = useState<{ result: Review; choice: Choice }>()
  const picker = useRef<HTMLInputElement>(null)
  const { run, busy, error, clearError } = useRequest()
  function inspect(choice: Choice) {
    setNote('')
    void run(async () => {
      const result = await send(rink, choice)
      if ('listing' in result) {
        setListing({ found: result.listing, from: choice })
        setQuery('')
      } else setReview({ result, choice })
    })
  }
  if (review) {
    const { result, choice } = review
    const { plan, plugin } = result
    return (
      <div className="oa-stack oa-plugin-review">
        <div className="oa-line">
          <strong className="oa-grow">
            {plugin.name}
            {plugin.version && ' ' + plugin.version}
          </strong>
        </div>
        <About details={plugin} />
        <div className="oa-stack">
          <strong>
            {(result.mode === 'update' ? 'Changes to ' : 'Adds to ') + label(plan.rink)}
            {plan.from && plan.to && plan.from !== plan.to && ' · ' + plan.from + ' → ' + plan.to}
          </strong>
          {plan.changes.map((c) => (
            <small key={c.file}>
              {actions[c.action] + ' '}
              <code>{c.file}</code>
            </small>
          ))}
          {!plan.changes.length && !plan.conflicts.length && <small>No Rink files</small>}
          {plan.conflicts.map((c) => (
            <Problem key={c}>{c}</Problem>
          ))}
          {!!plan.conflicts.length && <p>Nothing will change. Your edits stay as they are.</p>}
        </div>
        {!!plugin.servers.length && (
          <div className="oa-stack">
            <strong>MCP servers</strong>
            {plugin.servers.map((s) => (
              <small key={s.name}>{s.name + ' · ' + (s.url ?? 'Runs ' + s.command)}</small>
            ))}
            <p>Connect each server separately after installation.</p>
          </div>
        )}
        <Skipped skipped={plugin.skipped} />
        <small>{'From ' + plugin.source}</small>
        <div className="oa-line">
          <Button
            disabled={busy || !!plan.conflicts.length}
            onClick={() =>
              run(async () => {
                const done = await send(rink, choice, true)
                if ('plan' in done) await installed(done)
              })
            }
          >
            {busy ? 'Installing…' : result.mode === 'update' ? 'Update' : 'Install'}
          </Button>
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() => {
              clearError()
              setReview(undefined)
            }}
          >
            Back
          </Button>
        </div>
        {error}
      </div>
    )
  }
  if (listing) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const items = listing.found.plugins
      .filter((p) =>
        words.every((w) => (p.name + ' ' + (p.description ?? '')).toLowerCase().includes(w)),
      )
      .map((p) => ({
        id: p.name,
        label: p.name,
        detail: (p.reason ? p.reason + ' · ' : '') + (p.description ?? ''),
        icon: <Puzzle size={16} aria-hidden />,
        onSelect: () =>
          p.reason
            ? setNote(p.name + ': ' + p.reason)
            : inspect(p.folder ? { ...listing.from, folder: p.folder } : { source: p.source }),
      }))
    return (
      <div className="oa-stack oa-catalog">
        <div className="oa-line">
          <strong className="oa-grow">{listing.found.name}</strong>
          <Button size="small" variant="quiet" onClick={() => setListing(undefined)}>
            Back
          </Button>
        </div>
        <SearchField label="Search plugins" value={query} onChange={setQuery} />
        {!items.length && <p>No plugins match.</p>}
        <div className="oa-grid">
          {items.map((item) => (
            <article key={item.id} className="oa-card">
              {item.icon}
              <strong>{item.label}</strong>
              <Button
                size="small"
                variant="quiet"
                disabled={busy}
                onClick={item.onSelect}
                aria-label={'Review ' + item.label}
              >
                Review
              </Button>
              <p className="oa-description">{item.detail}</p>
            </article>
          ))}
        </div>
        {busy && <small role="status">Reading the plugin…</small>}
        {note && !busy && <Problem>{note}</Problem>}
        {error}
      </div>
    )
  }
  return (
    <form
      className="oa-stack"
      onSubmit={(event) => {
        event.preventDefault()
        inspect(file ? { file } : { source: source.trim() })
      }}
    >
      <div className="oa-line">
        <span className="oa-grow">Rink</span>
        <ChoiceMenu
          label="Rink"
          value={rink}
          disabled={busy || !!fixed}
          onChange={setRink}
          options={state.rinks.map((r) => [r.id, rinkName(r, state.rinks)])}
        />
      </div>
      {file ? (
        <div className="oa-line">
          <span className="oa-grow">{file.name}</span>
          <Button size="small" variant="quiet" disabled={busy} onClick={() => setFile(undefined)}>
            Use GitHub instead
          </Button>
        </div>
      ) : (
        <TextField
          label="GitHub source"
          name="source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="github:owner/repo@commit"
          autoComplete="off"
          spellCheck={false}
          required
          disabled={busy}
        />
      )}
      <small>
        Name the full commit so the files can’t change after you review them. A marketplace lists
        its plugins.
      </small>
      <input
        ref={picker}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const chosen = e.target.files?.[0]
          e.target.value = ''
          if (chosen) setFile(chosen)
        }}
      />
      <div className="oa-line">
        <Button type="submit" disabled={busy}>
          {busy ? 'Reading…' : 'Review'}
        </Button>
        {!file && (
          <Button variant="quiet" disabled={busy} onClick={() => picker.current?.click()}>
            Choose a ZIP file
          </Button>
        )}
        <Button variant="quiet" disabled={busy} onClick={close}>
          Cancel
        </Button>
      </div>
      {error}
    </form>
  )
}
