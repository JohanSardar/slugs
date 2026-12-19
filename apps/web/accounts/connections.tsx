import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton, Switch, TextField } from '@ghoul/ui'
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Folder,
  Monitor,
  Plus,
  RefreshCw,
} from 'lucide-react'
import type { Connection, InstanceState } from '../../../packages/contracts/index.ts'
import { catalog } from '../../../packages/connectors/catalog.ts'
import type { CatalogEntry } from '../../../packages/connectors/catalog-types.ts'
import { api, describe, post, RequestError, useApp } from '../client.ts'
import { usePlace } from '../workspaces/place.tsx'
import { rinkName } from '../profile/types.ts'
import { Disclosure } from '../ghoul/index.ts'
import { Problem, Remove, useRequest } from './common.tsx'
import { FolderAction, FolderDetails } from './folder.tsx'
import {
  Catalog,
  catalogEntry,
  matches,
  native,
  needsSetup,
  status,
  type Availability,
} from './catalog.tsx'
import { ChoiceMenu } from './choice.tsx'
import { AppMark } from './mark.tsx'
import { Plugins } from './plugins.tsx'
import { ReadResult } from './ReadResult.tsx'

const sources = {
  github: 'GitHub',
  google: 'Google',
  microsoft: 'Microsoft',
  slack: 'Slack',
  webdav: 'WebDAV',
  mcp: 'Custom server',
  machine: 'Machine',
}
type Machine = InstanceState['machines'][number]
type Account = Connection | Machine
type Custom = { kind: 'mcp' | 'webdav' | 'machine'; name?: string; url?: string }
type Provider = 'google' | 'microsoft'
type Page =
  | { entry: CatalogEntry }
  | { account: string; missing?: string[] }
  | { custom: Custom }
  | { provider: Provider }
type Props = { initialApp?: string; setupFor?: string; onConnected?: (account: Account) => void }
type Added = (id: string, requested?: string[]) => Promise<void>
type SignInRequest = { id: string; url: string; scopes: string[] }

function initialPage(id: string | undefined, accounts: Account[]): Page | undefined {
  if (!id) return
  if (accounts.some((a) => a.id === id)) return { account: id }
  if (id === 'google' || id === 'microsoft') return { provider: id }
  const entry = catalog.find((e) => e.id === id)
  if (entry) return { entry }
  if (id === 'mcp' || id === 'webdav' || id === 'machine') return { custom: { kind: id } }
}

export function Connections(props: Props) {
  return <Browser key={props.initialApp} {...props} />
}

function Browser({ initialApp, setupFor, onConnected }: Props) {
  const { state, refresh } = useApp()
  const accounts: Account[] = [...state.connections, ...state.machines]
  const [page, setPage] = useState(() => initialPage(initialApp, accounts))
  // Keep a visited gallery mounted to preserve search, category, focus and scroll.
  const [visited, setVisited] = useState(!page)
  const [plugins, setPlugins] = useState(false)
  const [available, setAvailable] = useState<Availability>()
  const [failure, setFailure] = useState('')
  const [reload, setReload] = useState(0)
  const { run, busy, error } = useRequest()
  const root = useRef<HTMLDivElement>(null)
  const last = useRef<{ trigger: Element | null; scroll: number }>(undefined)
  const open = useCallback((next: Page) => {
    const scroller = root.current?.closest('.rk-inspector-body')
    last.current = { trigger: document.activeElement, scroll: scroller?.scrollTop ?? 0 }
    setVisited(true)
    setPage(next)
  }, [])
  const show = useCallback((entry: CatalogEntry) => open({ entry }), [open])
  useLayoutEffect(() => {
    const scroller = root.current?.closest('.rk-inspector-body')
    if (page) {
      if (scroller) scroller.scrollTop = 0
      root.current?.querySelector<HTMLElement>('.oa-form button')?.focus({ preventScroll: true })
    } else if (last.current) {
      const { trigger, scroll } = last.current
      if (scroller) scroller.scrollTop = scroll
      if (trigger instanceof HTMLElement && trigger.isConnected && trigger !== document.body)
        trigger.focus({ preventScroll: true })
      else root.current?.querySelector('input')?.focus()
      last.current = undefined
    } else if (initialApp) root.current?.querySelector('input')?.focus()
  }, [page, initialApp])
  useEffect(() => {
    const controller = new AbortController()
    api<Availability>('connections/oauth', 'GET', undefined, controller.signal).then(
      (result) => {
        setAvailable(result)
        setFailure('')
      },
      (cause) => {
        if (!controller.signal.aborted) setFailure(describe(cause))
      },
    )
    return () => controller.abort()
  }, [reload])
  function retry() {
    setFailure('')
    setReload((n) => n + 1)
    void run(refresh)
  }
  async function added(id: string, requested: string[] = []) {
    const snapshot = await refresh()
    if (!snapshot) throw Error('Refresh Connections to check whether the account was saved.')
    const account =
      snapshot.connections.find((a) => a.id === id) ?? snapshot.machines.find((a) => a.id === id)
    if (!account) throw Error('The connection is no longer available.')
    setPlugins(false)
    const missing = native
      .filter(
        (app) =>
          requested.includes(app.id) && !('kind' in account && account.services?.includes(app.id)),
      )
      .map((app) => app.name)
    setPage({ account: id, missing })
    if (!onConnected || !root.current?.isConnected) return
    // Contextual setup can return to the gallery. Only resume the original
    // request when the saved account actually provides that app.
    const expected = initialPage(initialApp, accounts)
    if (initialApp && !expected) return
    const kind = 'kind' in account ? account.kind : 'machine'
    if (
      expected &&
      'entry' in expected &&
      (!('kind' in account) || !matches(account, expected.entry))
    )
      return
    if (expected && 'provider' in expected && kind !== expected.provider) return
    if (expected && 'account' in expected && account.id !== expected.account) return
    if (expected && 'custom' in expected && kind !== expected.custom.kind) return
    onConnected(account)
  }
  const account =
    page && 'account' in page ? accounts.find((a) => a.id === page.account) : undefined
  const entry = page && 'entry' in page ? page.entry : undefined
  const groups = [
    {
      title: 'Connected accounts',
      items: state.connections.filter((a) => a.kind !== 'webdav' && status(a) === 'Connected'),
    },
    {
      title: 'Needs attention',
      items: state.connections.filter((a) => a.kind !== 'webdav' && status(a) !== 'Connected'),
    },
    {
      title: 'Machines and folders',
      items: [...state.machines, ...state.connections.filter((a) => a.kind === 'webdav')],
    },
  ]
  return (
    <div
      className="oa oa-connections"
      ref={root}
      onKeyDown={(event) => {
        if (
          page &&
          !onConnected &&
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          !document.querySelector('dialog[open], :popover-open')
        ) {
          event.stopPropagation()
          event.preventDefault()
          setPage(undefined)
        }
      }}
    >
      {(!page || visited) && (
        <div hidden={!!page}>
          <div className="oa-stack">
            <div className="oa-line oa-actions">
              <div className="oa-line oa-filters" role="group" aria-label="Connections" data-glide>
                <Button
                  size="small"
                  variant="quiet"
                  aria-pressed={!plugins}
                  onClick={() => setPlugins(false)}
                >
                  Apps
                </Button>
                <Button
                  size="small"
                  variant="quiet"
                  aria-pressed={plugins}
                  onClick={() => setPlugins(true)}
                >
                  Plugins
                </Button>
              </div>
              <div className="oa-spacer" />
              {!plugins && (
                <>
                  <Button
                    size="small"
                    variant="quiet"
                    onClick={() => open({ custom: { kind: 'mcp' } })}
                  >
                    <Plus size={14} aria-hidden />
                    Custom connection
                  </Button>
                  <IconButton
                    label="Refresh"
                    title="Refresh"
                    variant="quiet"
                    size="small"
                    disabled={busy}
                    onClick={retry}
                  >
                    <RefreshCw size={14} aria-hidden />
                  </IconButton>
                  <FolderAction added={(id) => open({ account: id })} />
                </>
              )}
            </div>
            {plugins ? (
              <Plugins connect={({ name, url }) => open({ custom: { kind: 'mcp', name, url } })} />
            ) : (
              <>
                {groups.map(
                  ({ title, items }) =>
                    items.length > 0 && (
                      <section key={title} className="oa-stack" aria-label={title}>
                        <div className="oa-line">
                          <strong>{title}</strong>
                          <small>{items.length}</small>
                        </div>
                        <div className="oa-grid">
                          {items.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              className="oa-app"
                              onClick={() => open({ account: a.id })}
                            >
                              <AccountMark account={a} />
                              <span className="oa-grow">
                                <strong>{a.name}</strong>
                                <small>{summary(a) || 'Connected'}</small>
                              </span>
                              <ChevronRight size={15} aria-hidden />
                            </button>
                          ))}
                        </div>
                      </section>
                    ),
                )}
                <Catalog available={available} accounts={state.connections} open={show} />
              </>
            )}
          </div>
        </div>
      )}
      {error}
      {failure && (
        <div className="oa-line">
          <Problem>Couldn’t check sign-in availability. {failure}</Problem>
          <Button variant="quiet" onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {page && (
        <div className="oa-stack oa-form">
          {!onConnected && (
            <div>
              <Button size="small" variant="quiet" onClick={() => setPage(undefined)}>
                <ArrowLeft size={14} aria-hidden />
                Back
              </Button>
            </div>
          )}
          {'account' in page && account && !!page.missing?.length && (
            <Problem>
              Access wasn’t granted for {page.missing.join(', ')}. Reconnect to try again.
            </Problem>
          )}
          {'provider' in page ? (
            <Setup provider={page.provider} available={available} retry={retry} added={added} />
          ) : 'custom' in page && onConnected ? (
            page.custom.kind === 'machine' && window.rinkieDesktop?.shareFolder ? (
              <>
                <div className="oa-actions">
                  <FolderAction added={(id) => void run(() => added(id))} />
                </div>
                <Disclosure summary="Pair another machine">
                  <Setup custom={page.custom} added={added} />
                </Disclosure>
              </>
            ) : (
              <Setup custom={page.custom} added={added} />
            )
          ) : 'custom' in page ? (
            <CustomSetup initial={page.custom} added={added} />
          ) : entry ? (
            <AppDetail entry={entry} available={available} added={added} retry={retry} />
          ) : !account ? (
            <p role="status">This connection was removed.</p>
          ) : 'kind' in account && account.kind !== 'webdav' ? (
            <AccountDetail
              key={account.id}
              account={account}
              available={available}
              added={added}
              retry={retry}
            />
          ) : (
            <Storage account={account} added={added} setupFor={setupFor} />
          )}
        </div>
      )}
    </div>
  )
}

function summary(account: Account) {
  if (!('kind' in account))
    return !account.folder
      ? 'Machine'
      : !account.folder.active
        ? 'Stopped'
        : account.folder.online === false
          ? 'Mac offline'
          : 'Sharing until quit'
  const services = native.filter((e) => matches(account, e)).map((e) => e.name)
  const detail = services.join(', ') || catalogEntry(account.url)?.name || sources[account.kind]
  const title = [account.providerLabel, detail]
    .filter((label) => label && label !== account.name)
    .join(' · ')
  return status(account) === 'Connected'
    ? title
    : [title, status(account)].filter(Boolean).join(' · ')
}

function AccountMark({ account, app }: { account: Account; app?: CatalogEntry }) {
  if (!('kind' in account)) return account.folder ? <Folder size={22} /> : <Monitor size={22} />
  if (
    !app &&
    (account.kind === 'google' || account.kind === 'microsoft') &&
    (account.services?.length ?? 0) > 1
  )
    return <AppMark id={account.kind} />
  const entry = app ?? catalogEntry(account.url) ?? native.find((e) => matches(account, e))
  return <AppMark id={entry?.id ?? account.kind} category={entry?.category} />
}

type DetailProps = { available?: Availability; added: Added; retry: () => void }

function AppDetail({ entry, ...props }: { entry: CatalogEntry } & DetailProps) {
  const { state } = useApp()
  const linked = state.connections.filter((a) => matches(a, entry))
  const [adding, setAdding] = useState(false)
  return (
    <>
      <div className="oa-line oa-title">
        <AppMark {...entry} />
        <strong>{entry.name}</strong>
      </div>
      {(!entry.service ||
        linked.length > 0 ||
        native.filter((e) => e.service === entry.service).length === 1) && (
        <p>{entry.description}</p>
      )}
      {linked.map((account) => (
        <AccountDetail key={account.id} account={account} app={entry} {...props} />
      ))}
      {!linked.length || adding ? (
        <Setup entry={entry} {...props} />
      ) : (
        <div>
          <Button variant="quiet" size="small" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden />
            Add another account
          </Button>
        </div>
      )}
    </>
  )
}

function AccountDetail({
  account,
  app,
  ...props
}: { account: Connection; app?: CatalogEntry } & DetailProps) {
  const { refresh } = useApp()
  const [target, setTarget] = useState<Connection>()
  const path = 'connections/' + encodeURIComponent(account.id)
  const [details, setDetails] = useState(false)
  const subtitle = summary(account)
  return (
    <section className="oa-stack oa-account" aria-label={account.name}>
      <div className="oa-line">
        <AccountMark account={account} app={app} />
        <span className="oa-grow">
          <strong>{account.name}</strong>
          {subtitle && <small>{subtitle}</small>}
        </span>
        {status(account) === 'Connected' && (
          <small role="status">
            {account.services && account.services.length > 1
              ? account.services.length + ' ' + sources[account.kind] + ' apps connected'
              : 'Connected'}
          </small>
        )}
      </div>
      {account.error && (
        <div>
          <Problem>Rinkie couldn’t use this connection. Reconnect to try again.</Problem>
          <Disclosure summary="Error details">
            <p>{account.error}</p>
          </Disclosure>
        </div>
      )}
      {!account.error && status(account) === 'Check access' && (
        <p>Reconnect to check which apps this account can use.</p>
      )}
      {target ? (
        <Setup
          account={target}
          cancel={() => setTarget(undefined)}
          {...props}
          added={async (id, requested) => {
            await props.added(id, requested)
            setTarget(undefined)
          }}
        />
      ) : (
        <>
          <div className="oa-line oa-account-actions">
            <Button
              size="small"
              variant={account.error ? 'solid' : 'quiet'}
              onClick={() => setTarget(account)}
            >
              Reconnect
            </Button>
            <Remove
              label="Disconnect"
              warning={
                'Disconnect ' +
                account.name +
                ' for all Rinks?' +
                (account.services && account.services.length > 1 && subtitle
                  ? ' This disconnects ' + subtitle + '.'
                  : '')
              }
              remove={async () => {
                await api(path, 'DELETE')
                await refresh()
              }}
            />
          </div>
          <PersonalAccess account={account} path={path} />
          <AskFirst account={account} path={path} />
          <Disclosure
            summary="Actions"
            trailing={String(account.capabilities.length)}
            open={details}
            onOpenChange={setDetails}
          >
            {details && <Actions account={account} path={path} />}
          </Disclosure>
        </>
      )}
    </section>
  )
}

function PersonalAccess({ account, path }: { account: Connection; path: string }) {
  const { all, workspaces } = usePlace()
  const { refresh } = useApp()
  const { run, error, busy } = useRequest()
  const personal = workspaces.find((w) => w.personal)?.id ?? 'personal'
  const rinks = all.rinks.filter((r) => (r.workspace ?? 'personal') === personal && !r.shared_from)
  const value = account.personalAccess ?? ''
  const mixed = !account.error && rinks.some((r) => (account.grants[r.id] ?? '') !== value)
  return (
    <div>
      <div className="oa-line">
        <span className="oa-grow">
          {account.error ? 'Saved personal access' : 'Your personal Rinks'}
        </span>
        <ChoiceMenu
          label="Personal Rink access"
          disabled={busy}
          value={mixed ? 'mixed' : value}
          placeholder="Mixed access"
          options={[
            ['', 'No access'],
            ['read', readLabel(account)],
            ['write', 'Read and write'],
          ]}
          onChange={(next) =>
            void run(async () => {
              try {
                await api(path, 'PATCH', { version: account.version, personalAccess: next || null })
              } catch (cause) {
                if (cause instanceof RequestError && cause.status === 409) await refresh()
                throw cause
              }
              if (!(await refresh())) throw Error('Refresh to check your saved permissions.')
            })
          }
        />
      </div>
      {mixed && (
        <Disclosure summary="Current permissions">
          {rinks.map((r) => (
            <small key={r.id}>
              {rinkName(r, rinks)} ·{' '}
              {account.grants[r.id] === 'write'
                ? 'Read and write'
                : account.grants[r.id] === 'read'
                  ? 'Read only'
                  : 'No access'}
            </small>
          ))}
          <p>Changing access applies to all current and future personal Rinks.</p>
        </Disclosure>
      )}
      {error}
    </div>
  )
}

function CustomSetup({ initial, added }: { initial: Custom; added: Added }) {
  const [kind, setKind] = useState(initial.kind)
  return (
    <>
      <div className="oa-line">
        <strong className="oa-grow">Custom connection</strong>
        <ChoiceMenu
          label="Service"
          value={kind}
          options={[
            ['mcp', 'Custom server'],
            ['webdav', 'WebDAV folder'],
            ['machine', 'Machine'],
          ]}
          onChange={(v) => setKind(v as Custom['kind'])}
        />
      </div>
      <Setup key={kind} custom={initial.kind === kind ? initial : { kind }} added={added} />
    </>
  )
}

function Setup({
  provider,
  entry,
  account,
  available,
  added,
  custom,
  retry,
  cancel,
}: {
  provider?: Provider
  entry?: CatalogEntry
  account?: Connection
  available?: Availability
  added: Added
  custom?: Custom
  cancel?: () => void
  retry?: () => void
}) {
  const { state } = useApp()
  const kind = provider ?? account?.kind ?? custom?.kind ?? entry?.service ?? 'mcp'
  const listed = entry ?? (account?.kind === 'mcp' ? catalogEntry(account.url) : undefined)
  const related = native.filter((e) => e.service === kind)
  const [selected, select] = useState(
    account?.services?.length
      ? account.services
      : entry?.service
        ? [entry.id]
        : related.length === 1
          ? [related[0].id]
          : [],
  )
  const [signIn, setSignIn] = useState<SignInRequest>()
  const [review, setReview] = useState<{ password?: string }>()
  const { busy, error, run } = useRequest()
  const controller = useRef<AbortController>(undefined)
  const active = useRef<string>(undefined)
  useEffect(() => {
    function leave() {
      controller.current?.abort()
      if (active.current) abandon(active.current)
      active.current = undefined
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [])
  const machine = kind === 'machine'
  const webdav = kind === 'webdav'
  const publicApp = listed?.auth === 'none'
  const [draft, setDraft] = useState({ name: custom?.name, url: custom?.url, consent: false })
  const service = related.length
    ? sources[kind]
    : (listed?.name ?? account?.name ?? draft.name ?? sources[kind])
  async function renew(target: Connection, password?: string, confirmSameAccount = false) {
    const request = new AbortController()
    controller.current = request
    const result = await post<{ id: string } | { confirm: true }>(
      'connections/' + encodeURIComponent(target.id) + '/reconnect',
      { version: target.version, token: password, confirmSameAccount },
      request.signal,
    )
    if (request.signal.aborted) return
    if ('confirm' in result) setReview({ password })
    else await added(result.id)
  }
  if (review && account)
    return (
      <>
        <ConfirmAccount
          account={account}
          anonymous={account.kind === 'mcp'}
          busy={busy}
          confirm={() => run(() => renew(account, review.password, true))}
          cancel={() => setReview(undefined)}
        />
        {error}
      </>
    )
  if (signIn)
    return (
      <SignIn
        {...signIn}
        service={service}
        reconnecting={account}
        added={async (id) => {
          active.current = undefined
          await added(id, selected)
        }}
        close={(cancelled) => {
          active.current = undefined
          setSignIn(undefined)
          if (cancelled) cancel?.()
        }}
      />
    )
  if (
    account &&
    !busy &&
    state.connections.find((a) => a.id === account.id)?.version !== account.version
  )
    return (
      <>
        <Problem>This account changed. Review the latest permissions before reconnecting.</Problem>
        {cancel && (
          <Button variant="quiet" onClick={cancel}>
            Review account
          </Button>
        )}
      </>
    )
  if ((related.length || listed?.auth === 'registered') && !available)
    return <p role="status">Checking sign-in…</p>
  if (
    (listed && needsSetup(listed, available)) ||
    (related.length && !related.some((e) => !needsSetup(e, available)))
  )
    return (
      <div className="oa-stack">
        <p>
          Sign-in for {listed?.name ?? service} needs to be set up by the person who manages Rinkie.
        </p>
        <div>
          <Button size="small" variant="quiet" onClick={retry}>
            Check again
          </Button>
          {cancel && (
            <Button variant="quiet" onClick={cancel}>
              Cancel
            </Button>
          )}
        </div>
      </div>
    )
  const unavailable = selected.some((id) => !available?.services.includes(id))
  const label = account
    ? 'Reconnect'
    : selected.length > 1
      ? 'Connect ' + selected.length + ' apps'
      : 'Connect'
  return (
    <form
      className="oa-stack"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        void run(async () => {
          const name = String(data.get('name') ?? service).trim() || service
          const url = data.get('url')
          const token = String(data.get('password') ?? '')
          const request = new AbortController()
          controller.current = request
          if (machine || webdav) {
            if (account) return renew(account, token)
            const result = await post<{ id: string }>(
              machine ? 'machines' : 'connections',
              { name, url, token, ...(webdav ? { kind, username: data.get('username') } : {}) },
              request.signal,
            )
            if (!request.signal.aborted) await added(result.id)
            return
          }
          setDraft({
            name,
            url: typeof url === 'string' ? url : undefined,
            consent: data.has('consent'),
          })
          const target = account
            ? { account: account.id, version: account.version }
            : entry && !entry.service
              ? { catalog: entry.id, name }
              : kind === 'mcp'
                ? { kind, name, url }
                : { kind, name }
          const result = await post<SignInRequest | { connected: string } | { open: true }>(
            'connections/oauth',
            {
              ...target,
              ...(related.length ? { services: selected } : {}),
              ...(kind === 'google' && data.has('consent') ? { consent: true } : {}),
            },
            request.signal,
          )
          if ('open' in result) {
            if (!request.signal.aborted && account) setReview({})
          } else if ('connected' in result) {
            if (!request.signal.aborted) await added(result.connected)
          } else if (request.signal.aborted) abandon(result.id)
          else {
            active.current = result.id
            setSignIn(result)
          }
        })
      }}
    >
      <fieldset className="oa-stack" disabled={busy}>
        {webdav && account && <strong>Reconnect {account.name}</strong>}
        {custom && (
          <>
            <TextField
              label="Name"
              name="name"
              required
              pattern=".*\S.*"
              defaultValue={draft.name}
            />
            <TextField
              type="url"
              label={webdav ? 'WebDAV folder URL' : machine ? 'Machine URL' : 'Server URL'}
              name="url"
              defaultValue={draft.url}
              required
              placeholder="https://"
              autoComplete="off"
            />
            {webdav && (
              <TextField label="Username" name="username" autoComplete="username" required />
            )}
          </>
        )}
        {(machine || webdav) && (
          <TextField
            type="password"
            label={machine ? 'Pairing token' : 'App password'}
            name="password"
            required
            autoComplete="new-password"
          />
        )}
        {related.length > 1 && (
          <div>
            <strong>{sources[kind]} apps</strong>
            {related.map((app) => {
              const chosen = selected.includes(app.id)
              const disabled = needsSetup(app, available)
              return (
                <label className="oa-line oa-option" key={app.id}>
                  <AppMark {...app} />
                  <span className="oa-grow">
                    {app.name}
                    <small>{disabled ? 'Setup required' : app.description}</small>
                  </span>
                  <input
                    type="checkbox"
                    aria-label={app.name}
                    checked={chosen}
                    disabled={entry?.id === app.id || (disabled && !chosen)}
                    onChange={() =>
                      select(
                        chosen ? selected.filter((id) => id !== app.id) : [...selected, app.id],
                      )
                    }
                  />
                </label>
              )
            })}
          </div>
        )}
        {unavailable && (
          <p>Some selected apps need setup. Check with the person who manages Rinkie.</p>
        )}
        {account && kind === 'mcp' && !listed && (
          <Disclosure summary="Sign-in options">
            <Button variant="quiet" size="small" onClick={() => run(() => renew(account))}>
              Reconnect without sign-in
            </Button>
          </Disclosure>
        )}
        {((related.length > 0 && (!account || kind === 'google')) ||
          (entry?.auth && entry.auth !== 'none')) && (
          <Disclosure summary="Sign-in options">
            <div className="oa-stack oa-indent">
              {!account && (
                <TextField
                  label="Account name in Rinkie"
                  name="name"
                  defaultValue={draft.name ?? service}
                />
              )}
              {kind === 'google' && (
                <label className="oa-line">
                  <input type="checkbox" name="consent" defaultChecked={draft.consent} />
                  Ask Google to renew access
                </label>
              )}
            </div>
          </Disclosure>
        )}
        {!machine && !webdav && (
          <p>
            {publicApp
              ? account
                ? 'No sign-in needed.'
                : 'No sign-in needed. Your personal Rinks get read-only access.'
              : account
                ? kind === 'mcp' && !listed
                  ? 'If the server requests sign-in, choose the same account to keep its permissions.'
                  : 'Sign in to the same account to keep its permissions.'
                : 'Your personal Rinks get read-only access.'}
          </p>
        )}
        <div className="oa-line">
          <Button
            type="submit"
            disabled={busy || unavailable || (related.length > 0 && !selected.length)}
          >
            {busy ? 'Connecting…' : label}
          </Button>
          {cancel && (
            <Button variant="quiet" onClick={cancel}>
              Cancel
            </Button>
          )}
        </div>
      </fieldset>
      {error}
    </form>
  )
}
function ConfirmAccount({
  account,
  anonymous = false,
  busy,
  confirm,
  cancel,
}: {
  account: Connection
  anonymous?: boolean
  busy: boolean
  confirm: () => void
  cancel: () => void
}) {
  return (
    <div className="oa-stack">
      <strong>{account.name}</strong>
      {account.url && <small>{account.url}</small>}
      <p role="status">
        {anonymous
          ? 'This app works without signing in. Keep the existing permissions for this connection?'
          : (account.kind === 'mcp'
              ? 'This server didn’t identify the account.'
              : 'Rinkie could not verify the account identity.') +
            ' Confirm only if this is the same account. Otherwise, add a separate connection.'}
      </p>
      <div className="oa-line">
        <Button disabled={busy} onClick={confirm}>
          {busy ? 'Reconnecting…' : 'Confirm and keep access'}
        </Button>
        <Button autoFocus variant="quiet" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

function abandon(id: string) {
  void fetch('/api/connections/oauth/' + encodeURIComponent(id), {
    method: 'DELETE',
    keepalive: true,
  }).catch(() => {})
}

const purposes = new Map([
  ['User.Read', 'Read your Microsoft profile to identify the account'],
  ['Files.Read', 'Read your files'],
  ['Files.ReadWrite', 'Read and change your files'],
  ['Files.Read.All', 'Read all files you can access'],
  ['Files.ReadWrite.All', 'Read and change all files you can access'],
  ['Sites.Read.All', 'Read items in all site collections you can access'],
  ['Sites.ReadWrite.All', 'Read and change items in all site collections you can access'],
  ['offline_access', 'Keep access when you are signed out'],
  ['https://www.googleapis.com/auth/gmail.readonly', 'Read and search Gmail'],
  ['https://www.googleapis.com/auth/gmail.send', 'Send email'],
  ['https://www.googleapis.com/auth/calendar.events.readonly', 'Read calendar events'],
  ['https://www.googleapis.com/auth/calendar.events', 'Read and change calendar events'],
  ['https://www.googleapis.com/auth/drive.metadata.readonly', 'Read Drive file metadata'],
  ['https://www.googleapis.com/auth/drive.readonly', 'Read and download Drive files'],
  [
    'https://www.googleapis.com/auth/drive.file',
    'Read and change Drive files shared with this app',
  ],
  ['channels:read', 'List public channels'],
  ['channels:history', 'Read public channel history'],
  ['chat:write', 'Post messages'],
  ['public_repo', 'Read and write public repositories'],
  ['repo', 'Full access to public and private repositories'],
])

function SignIn({
  id,
  url,
  scopes,
  service,
  reconnecting,
  added,
  close,
}: {
  id: string
  url: string
  scopes: string[]
  service: string
  reconnecting?: Connection
  added: (id: string) => Promise<void>
  close: (cancelled: boolean) => void
}) {
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [review, setReview] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const cancel = useRef(false)
  const finish = useRef(added)
  useEffect(() => {
    finish.current = added
  })
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => link.current?.focus(), [])
  const path = 'connections/oauth/' + encodeURIComponent(id)
  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    async function check() {
      let result: { id?: string; confirm?: boolean }
      try {
        result = await post<typeof result>(path, {}, controller.signal)
      } catch (cause) {
        if (controller.signal.aborted || cancel.current) return
        // Keep waiting through a dropped connection.
        if (cause instanceof RequestError) setError(describe(cause))
        else {
          setOffline(true)
          timer = window.setTimeout(check, 1000)
        }
        return
      }
      if (controller.signal.aborted || cancel.current) return
      setOffline(false)
      if (result.id) await finish.current(result.id).catch((cause) => setError(describe(cause)))
      else if (result.confirm) setReview(true)
      else timer = window.setTimeout(check, 1000)
    }
    void check()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [path])
  async function cancelSignIn() {
    cancel.current = true
    setCancelling(true)
    try {
      const result = await api<{ id?: string }>(path, 'DELETE')
      if (result.id) await added(result.id)
      else close(true)
    } catch (cause) {
      if (cause instanceof RequestError && [401, 403, 404].includes(cause.status)) close(false)
      else {
        setError('Could not confirm cancellation. Check your connection and try again.')
        setCancelling(false)
      }
    }
  }
  if (review && reconnecting && !error)
    return (
      <ConfirmAccount
        account={reconnecting}
        busy={confirming || cancelling}
        cancel={cancelSignIn}
        confirm={async () => {
          setConfirming(true)
          try {
            const result = await post<{ id: string }>(path + '/confirm', {})
            await added(result.id)
          } catch (cause) {
            setError(describe(cause))
            setConfirming(false)
          }
        }}
      />
    )
  return (
    <div className="oa-stack">
      {reconnecting ? (
        <strong>Reconnect {reconnecting.name}</strong>
      ) : (
        <strong>{'Sign in with ' + service}</strong>
      )}
      {error ? (
        <Problem>{error}</Problem>
      ) : (
        <>
          {scopes.length > 0 && (
            <Disclosure summary="Requested permissions">
              {scopes.map((scope) => (
                <p key={scope}>{purposes.get(scope) ?? scope}</p>
              ))}
            </Disclosure>
          )}
          <p role="status">
            {offline
              ? 'Waiting for Rinkie to reconnect…'
              : reconnecting
                ? 'Sign in to the same account to keep its permissions.'
                : 'Return here after signing in. This page updates automatically.'}
          </p>
          <a
            ref={link}
            className="gh-button oa-signin"
            data-variant="solid"
            data-size="medium"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {'Open ' + service + ' sign-in'}
            <ArrowUpRight size={14} />
          </a>
        </>
      )}
      <div>
        <Button size="small" variant="quiet" disabled={cancelling} onClick={cancelSignIn}>
          {cancelling ? 'Cancelling…' : error && !cancel.current ? 'Try again' : 'Cancel sign-in'}
        </Button>
      </div>
    </div>
  )
}

function readLabel(account: Account) {
  return !('capabilities' in account) || account.capabilities.some((a) => a.readOnly)
    ? 'Read only'
    : 'Read only (no actions)'
}

function AskFirst({ account, path }: { account: Connection; path: string }) {
  const { refresh } = useApp()
  const { run, busy, message } = useRequest()
  const [unverified, setUnverified] = useState<Connection>()
  const hint = 'approval-' + account.id
  const help =
    unverified === account
      ? 'Refresh to check whether Ask first was saved.'
      : 'Require approval for writes in Auto or Full.'
  async function change(askFirst: boolean) {
    try {
      await api(path + '/approval', 'PATCH', {
        askFirst,
        approvalRevision: account.approvalRevision,
      })
    } catch (cause) {
      if (!(cause instanceof RequestError)) return setUnverified(account)
      if (cause.status === 409) await refresh()
      throw cause
    }
    if (!(await refresh())) setUnverified(account)
  }
  return (
    <div className="oa-approval">
      <Switch
        label="Ask first"
        checked={account.askFirst}
        aria-describedby={hint}
        aria-busy={busy}
        aria-disabled={busy}
        onChange={(event) => run(() => change(event.target.checked))}
      />
      <small id={hint} role="status">
        {busy ? 'Saving…' : message || help}
      </small>
    </div>
  )
}

function Actions({ account, path }: { account: Connection; path: string }) {
  const { refresh } = useApp()
  const { run, busy, error, message: failure } = useRequest()
  const [message, setMessage] = useState('')
  return (
    <div className="oa-stack oa-indent">
      {account.kind !== 'webdav' && account.url && <small>{account.url}</small>}
      <div>
        <Button
          size="small"
          variant="quiet"
          disabled={busy}
          onClick={() =>
            run(async () => {
              setMessage('')
              try {
                await post(path + '/refresh', {})
              } finally {
                await refresh()
              }
              setMessage('Actions refreshed.')
            })
          }
        >
          Refresh actions
        </Button>
      </div>
      {failure !== account.error && error}
      {message && <small role="status">{message}</small>}
      {!account.capabilities.length && <p>No actions found.</p>}
      {account.capabilities.map((action) => (
        <Action
          service={
            account.kind === 'mcp' ? (catalogEntry(account.url)?.id ?? account.name) : account.kind
          }
          key={action.name}
          path={path}
          action={action}
        />
      ))}
    </div>
  )
}
function Storage({
  account,
  added,
  setupFor,
}: {
  account: Account
  added: Added
  setupFor?: string
}) {
  const [target, setTarget] = useState<Connection>()
  const { state, refresh } = useApp()
  const machine = 'folder' in account && account.folder ? account : undefined
  const path = ('kind' in account ? 'connections/' : 'machines/') + encodeURIComponent(account.id)
  const { run, error, message, busy } = useRequest()

  const [edited, setEdited] = useState('')
  const problem = !('error' in account && message === account.error) && error
  async function grant(id: string, value: string) {
    const grants = { ...account.grants }
    if (value === 'read' || value === 'write') grants[id] = value
    else delete grants[id]

    try {
      await api(path, 'PATCH', { version: account.version, grants })
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 409) await refresh()
      throw cause
    }
    await refresh()
  }
  if (target)
    return (
      <div className="oa-stack oa-detail">
        <Setup
          account={target}
          cancel={() => setTarget(undefined)}
          added={async (id) => {
            await added(id)
            setTarget(undefined)
          }}
        />
      </div>
    )
  return (
    <div className="oa-stack oa-detail">
      {!setupFor && <strong>{account.name}</strong>}
      {'kind' in account && account.error && <Problem>{account.error}</Problem>}
      {account.url && <small>{account.url}</small>}
      {machine?.folder && <FolderDetails folder={machine.folder} />}
      <div className="oa-line">
        <strong className="oa-grow">
          {machine?.folder && !machine.folder.active ? 'Saved Rink access' : 'Rink access'}
        </strong>
        {'kind' in account && (
          <Button size="small" variant="quiet" disabled={busy} onClick={() => setTarget(account)}>
            Reconnect
          </Button>
        )}
      </div>
      {machine && (
        <p>
          Read only lets a Rink list, read and copy files here and in subfolders. Its model can see
          what it reads. Read and write also lets it create and overwrite files.
        </p>
      )}
      {!state.rinks.length && <p>Create a Rink to grant access.</p>}
      {state.rinks
        .filter((rink) => !setupFor || rink.id === setupFor)
        .map((rink) => (
          <Fragment key={rink.id}>
            <div className="oa-line">
              <span className="oa-grow">{rinkName(rink, state.rinks)}</span>
              <ChoiceMenu
                label={rinkName(rink, state.rinks) + ' access'}
                disabled={busy}
                value={account.grants[rink.id] ?? ''}
                options={[
                  ['', 'No access'],
                  ['read', readLabel(account)],
                  ['write', 'Read and write'],
                ]}
                onChange={(value) => {
                  setEdited(rink.id)
                  void run(() => grant(rink.id, value))
                }}
              />
            </div>
            {edited === rink.id && problem}
          </Fragment>
        ))}
      {!state.rinks.some((rink) => rink.id === edited) && problem}
      {!setupFor && 'kind' in account && (
        <>
          <AskFirst account={account} path={path} />
          <Actions account={account} path={path} />
        </>
      )}
      <div className={machine ? 'oa-line' : undefined}>
        {machine && <FolderAction machine={machine} />}
        {!setupFor && (
          <Remove
            label="Disconnect"
            warning={
              machine
                ? 'Disconnect ' +
                  account.name +
                  ' and remove its saved access for all Rinks? The files stay on the Mac.'
                : 'Disconnect ' + account.name + ' for all Rinks?'
            }
            remove={async () => {
              await api(path, 'DELETE')
              await refresh()
            }}
          />
        )}
      </div>
    </div>
  )
}

function actionTitle(name: string, service: string) {
  const words = name.replace(/[-_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  const prefix = service.replace(/[-_]+/g, ' ') + ' '
  const title = words.toLowerCase().startsWith(prefix.toLowerCase())
    ? words.slice(prefix.length)
    : words
  if (title === 'memory search') return 'Search memory'
  return title.charAt(0).toUpperCase() + title.slice(1)
}

function Action({
  path,
  action,
  service,
}: {
  service: string
  path: string
  action: Connection['capabilities'][number]
}) {
  const { run, error, busy } = useRequest()
  const [result, setResult] = useState<unknown>()
  const schema = 'inputSchema' in action ? action.inputSchema : undefined
  return (
    <Disclosure
      className="oa-action"
      summary={actionTitle(action.name, service)}
      trailing={action.readOnly ? 'Read only' : 'Requires write access'}
    >
      <div className="oa-stack oa-action-body">
        <Disclosure summary="Technical details">
          <code>{action.name}</code>
          <p>{action.description}</p>
          {schema != null && <pre>{JSON.stringify(schema, null, 2)}</pre>}
        </Disclosure>
        {action.readOnly && (
          <form
            className="oa-stack"
            onSubmit={(event) => {
              event.preventDefault()
              const raw = String(new FormData(event.currentTarget).get('args'))
              void run(async () => {
                setResult(undefined)
                let args: unknown
                try {
                  args = JSON.parse(raw)
                } catch {
                  throw Error('Enter valid JSON.')
                }
                if (!args || typeof args !== 'object' || Array.isArray(args))
                  throw Error('Enter a JSON object.')
                const response = await post<{ result: unknown }>(path + '/read', {
                  tool: action.name,
                  args,
                })
                setResult(response.result)
              })
            }}
          >
            <label>
              Arguments (JSON)
              <textarea name="args" defaultValue="{}" disabled={busy} spellCheck={false} />
            </label>
            <div>
              <Button type="submit" size="small" variant="quiet" disabled={busy}>
                {busy ? 'Reading…' : 'Run as owner'}
              </Button>
            </div>
            {error}
            {result !== undefined && (
              <div className="oa-stack" aria-live="polite">
                <ReadResult value={result} />
              </div>
            )}
          </form>
        )}
      </div>
    </Disclosure>
  )
}
