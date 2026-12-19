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
import { rinkName } from '../profile/types.ts'
import { Disclosure } from '../ghoul/index.ts'
import { Problem, Remove, useRequest } from './common.tsx'
import { FolderAction, FolderDetails } from './folder.tsx'
import { Catalog, catalogEntry, matches, status } from './catalog.tsx'
import { ChoiceMenu } from './choice.tsx'
import { AppMark } from './mark.tsx'
import { ReadResult } from './ReadResult.tsx'

type Machine = InstanceState['machines'][number]
type Account = Connection | Machine
type Custom = { kind: 'mcp' | 'machine'; name?: string; url?: string }
type Page = { entry: CatalogEntry } | { account: string } | { custom: Custom }
type Props = { initialApp?: string; setupFor?: string; onConnected?: (account: Account) => void }
type Added = (id: string) => Promise<void>
type SignInRequest = { id: string; url: string }

function initialPage(id: string | undefined, accounts: Account[]): Page | undefined {
  if (!id) return
  if (accounts.some((a) => a.id === id)) return { account: id }
  const entry = catalog.find((e) => e.id === id)
  if (entry) return { entry }
  if (id === 'mcp' || id === 'machine') return { custom: { kind: id } }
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
  function retry() {
    void run(refresh)
  }
  async function added(id: string) {
    const snapshot = await refresh()
    if (!snapshot) throw Error('Refresh Connections to check whether the account was saved.')
    const account =
      snapshot.connections.find((a) => a.id === id) ?? snapshot.machines.find((a) => a.id === id)
    if (!account) throw Error('The connection is no longer available.')
    setPage({ account: id })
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
      items: state.connections.filter((a) => status(a) === 'Connected'),
    },
    {
      title: 'Needs attention',
      items: state.connections.filter((a) => status(a) !== 'Connected'),
    },
    {
      title: 'Machines and folders',
      items: state.machines,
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
            </div>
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
            <Catalog accounts={state.connections} open={show} />
          </div>
        </div>
      )}
      {error}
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
          {'custom' in page && onConnected ? (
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
            <AppDetail entry={entry} added={added} />
          ) : !account ? (
            <p role="status">This connection was removed.</p>
          ) : 'kind' in account ? (
            <AccountDetail key={account.id} account={account} added={added} />
          ) : (
            <Storage account={account} setupFor={setupFor} />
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
  const detail = catalogEntry(account.url)?.name ?? 'Custom server'
  const title = detail === account.name ? '' : detail
  return status(account) === 'Connected'
    ? title
    : [title, status(account)].filter(Boolean).join(' · ')
}

function AccountMark({ account, app }: { account: Account; app?: CatalogEntry }) {
  if (!('kind' in account)) return account.folder ? <Folder size={22} /> : <Monitor size={22} />
  const entry = app ?? catalogEntry(account.url)
  return <AppMark id={entry?.id ?? account.kind} category={entry?.category} />
}

type DetailProps = { added: Added }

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
      <p>{entry.description}</p>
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
        {status(account) === 'Connected' && <small role="status">Connected</small>}
      </div>
      {account.kind === 'retired' ? (
        <Problem>{account.error}</Problem>
      ) : (
        account.error && (
          <div>
            <Problem>Rinkie couldn’t use this connection. Reconnect to try again.</Problem>
            <Disclosure summary="Error details">
              <p>{account.error}</p>
            </Disclosure>
          </div>
        )
      )}
      {target ? (
        <Setup
          account={target}
          cancel={() => setTarget(undefined)}
          {...props}
          added={async (id) => {
            await props.added(id)
            setTarget(undefined)
          }}
        />
      ) : (
        <>
          <div className="oa-line oa-account-actions">
            {account.kind === 'mcp' && (
              <Button
                size="small"
                variant={account.error ? 'solid' : 'quiet'}
                onClick={() => setTarget(account)}
              >
                Reconnect
              </Button>
            )}
            <Remove
              label="Disconnect"
              warning={'Disconnect ' + account.name + ' for all Rinks?'}
              remove={async () => {
                await api(path, 'DELETE')
                await refresh()
              }}
            />
          </div>
          {account.kind === 'mcp' && (
            <>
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
        </>
      )}
    </section>
  )
}

function PersonalAccess({ account, path }: { account: Connection; path: string }) {
  const { refresh, state } = useApp()
  const { run, error, busy } = useRequest()
  const rinks = state.rinks.filter((r) => r.personal_access)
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
  entry,
  account,
  added,
  custom,
  cancel,
}: {
  entry?: CatalogEntry
  account?: Connection
  added: Added
  custom?: Custom
  cancel?: () => void
}) {
  const machine = custom?.kind === 'machine'
  const listed = entry ?? catalogEntry(account?.url ?? null)
  const [signIn, setSignIn] = useState<SignInRequest>()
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
  const [draft, setDraft] = useState({ name: custom?.name, url: custom?.url })
  const service = listed?.name ?? account?.name ?? draft.name ?? 'the server'
  if (signIn)
    return (
      <SignIn
        {...signIn}
        service={service}
        reconnecting={account}
        added={async (id) => {
          active.current = undefined
          await added(id)
        }}
        close={(cancelled) => {
          active.current = undefined
          setSignIn(undefined)
          if (cancelled) cancel?.()
        }}
      />
    )
  return (
    <form
      className="oa-stack"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        void run(async () => {
          const name = String(data.get('name') ?? service).trim() || service
          const url = data.get('url')
          const request = new AbortController()
          controller.current = request
          if (machine) {
            const result = await post<{ id: string }>(
              'machines',
              { name, url, token: String(data.get('password') ?? '') },
              request.signal,
            )
            if (!request.signal.aborted) await added(result.id)
            return
          }
          setDraft({ name, url: typeof url === 'string' ? url : undefined })
          const target = account
            ? { account: account.id, version: account.version }
            : entry
              ? { catalog: entry.id, name }
              : { name, url }
          const result = await post<SignInRequest | { connected: string }>(
            'connections/oauth',
            target,
            request.signal,
          )
          if ('connected' in result) {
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
              label={machine ? 'Machine URL' : 'Server URL'}
              name="url"
              defaultValue={draft.url}
              required
              placeholder="https://"
              autoComplete="off"
            />
          </>
        )}
        {machine && (
          <TextField
            type="password"
            label="Pairing token"
            name="password"
            required
            autoComplete="new-password"
          />
        )}
        {entry && !account && entry.auth !== 'none' && (
          <Disclosure summary="Sign-in options">
            <div className="oa-stack oa-indent">
              <TextField
                label="Account name in Rinkie"
                name="name"
                defaultValue={draft.name ?? service}
              />
            </div>
          </Disclosure>
        )}
        {!machine && (
          <p>
            {listed?.auth === 'none'
              ? account
                ? 'No sign-in needed.'
                : 'No sign-in needed. Your personal Rinks get read-only access.'
              : account
                ? 'Sign in to the same account to keep its permissions.'
                : 'Your personal Rinks get read-only access.'}
          </p>
        )}
        <div className="oa-line">
          <Button type="submit" disabled={busy}>
            {busy ? 'Connecting…' : account ? 'Reconnect' : 'Connect'}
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

function abandon(id: string) {
  void fetch('/api/connections/oauth/' + encodeURIComponent(id), {
    method: 'DELETE',
    keepalive: true,
  }).catch(() => {})
}

function SignIn({
  id,
  url,
  service,
  reconnecting,
  added,
  close,
}: {
  id: string
  url: string
  service: string
  reconnecting?: Connection
  added: (id: string) => Promise<void>
  close: (cancelled: boolean) => void
}) {
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [cancelling, setCancelling] = useState(false)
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
      let result: { id?: string }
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

function readLabel(account: Connection) {
  return account.capabilities.some((a) => a.readOnly) ? 'Read only' : 'Read only (no actions)'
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
      {account.url && <small>{account.url}</small>}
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
function Storage({ account, setupFor }: { account: Machine; setupFor?: string }) {
  const { state, refresh } = useApp()
  const machine = account.folder ? account : undefined
  const path = 'machines/' + encodeURIComponent(account.id)
  const { run, error, busy } = useRequest()
  const [edited, setEdited] = useState('')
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
  return (
    <div className="oa-stack oa-detail">
      {!setupFor && <strong>{account.name}</strong>}
      {account.url && <small>{account.url}</small>}
      {machine?.folder && <FolderDetails folder={machine.folder} />}
      <strong>
        {machine?.folder && !machine.folder.active ? 'Saved Rink access' : 'Rink access'}
      </strong>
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
                  ['read', 'Read only'],
                  ['write', 'Read and write'],
                ]}
                onChange={(value) => {
                  setEdited(rink.id)
                  void run(() => grant(rink.id, value))
                }}
              />
            </div>
            {edited === rink.id && error}
          </Fragment>
        ))}
      {!state.rinks.some((rink) => rink.id === edited) && error}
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
