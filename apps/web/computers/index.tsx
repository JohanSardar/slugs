import { computerName } from './name.ts'
import { ActionMenu, Button, Dialog, IconButton } from '@ghoul/ui'
import {
  AppWindow,
  Plus,
  CircleAlert,
  Ellipsis,
  Monitor,
  Moon,
  Eye,
  Folder,
  MousePointer2,
  Terminal,
  Settings2,
  Trash2,
  X,
} from 'lucide-react'
import { Activity, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DockerHost } from './DockerHost.tsx'
import { post, useApp } from '../client.ts'
import { openScreenWindow, singleScreen } from '../navigation.tsx'
import { Files } from './Files.tsx'
import { explain, type Computer, endpoint, useAttach } from './io.ts'
import { Screen, inputQueue } from './Screen.tsx'
import { LocalRecordings } from './Recording.tsx'
import { rinkName } from '../profile/types.ts'
import { Settings } from './Settings.tsx'
import { Shell } from './Shell.tsx'
import './computers.css'

type Action = 'wake' | 'sleep' | 'take' | 'release' | 'destroy'
type Tab = 'Screen' | 'Files' | 'Shell'
const status: Record<string, string> = {
  unconfigured: 'Not set up',
  sleeping: 'Sleeping',
  disconnected: 'Disconnected',
  running: 'Running',
}

type ComputersProps = {
  id?: string
  /** Let the inspector detach the selected Computer without reopening the panel. */
  onSelect?(id: string | undefined): void
}

export function Computers({ id, onSelect }: ComputersProps) {
  const { state, rink } = useApp()
  const single = singleScreen()
  const owner = id?.startsWith('rink:') ? id.slice(5) : rink.id
  const direct = id && !id.startsWith('rink:') ? id : undefined
  const [choice, choose] = useState<{ route?: string; owner: string; id: string }>()
  const [dialog, show] = useState<'switch' | 'add'>()
  const selected = choice?.route === id && choice?.owner === owner ? choice.id : direct
  const active = selected
    ? state.computers.find((c) => c.id === selected)
    : (state.computers.find((c) => c.owner === owner && c.location !== 'unconfigured') ??
      state.computers.find((c) => c.owner === owner))
  const target = state.rinks.find((r) => r.id === owner)
  function select(idToOpen: string) {
    choose({ route: id, owner, id: idToOpen })
    show(undefined)
  }
  useEffect(() => {
    onSelect?.(active?.id)
  }, [active?.id, onSelect])
  // A new Rink gets a starter row. Older workspaces can have several for
  // one owner, and two different Rinks may also share a display name.
  const starters = new Map<string, Computer>()
  for (const c of state.computers) {
    if (c.location === 'unconfigured' && (!starters.has(c.owner) || c === active))
      starters.set(c.owner, c)
  }
  const computers = state.computers.filter(
    (c) => c.location !== 'unconfigured' || starters.get(c.owner) === c,
  )
  const more = single
    ? []
    : [
        ...(computers.some((c) => c !== active)
          ? [{ label: 'Switch computer', icon: <Monitor />, onSelect: () => show('switch') }]
          : []),
        { label: 'New Computer', icon: <Plus />, onSelect: () => show('add') },
      ]
  return (
    <div className="rk-computers" data-single={single || undefined}>
      {!active && (
        <div className="rk-computer-empty">
          <Monitor size={24} aria-hidden />
          <strong>
            {selected || !target
              ? 'This Computer is unavailable.'
              : rinkName(target, state.rinks) + ' has no computer yet.'}
          </strong>
          {more.map((item) => (
            <Button key={item.label} size="small" variant="quiet" onClick={item.onSelect}>
              {item.label}
            </Button>
          ))}
        </div>
      )}
      {(single ? (active ? [active] : []) : computers).map((computer) => (
        <Activity key={computer.id} mode={computer === active ? 'visible' : 'hidden'}>
          <Details computer={computer} select={select} more={more} />
        </Activity>
      ))}
      {!single && <LocalRecordings />}
      {dialog === 'switch' && (
        <Dialog open title="Switch computer" onClose={() => show(undefined)}>
          <div className="rk-computer-list">
            {computers.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={c === active}
                onClick={() => select(c.id)}
              >
                <span>{computerName(c, state)}</span>
                <span>
                  {c.state === 'running' && c.control === state.device
                    ? 'You control'
                    : (status[c.state] ?? c.state)}
                </span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {dialog === 'add' && (
        <Settings
          defaultOwner={active?.owner ?? target?.id}
          select={select}
          onClose={() => show(undefined)}
        />
      )}
    </div>
  )
}

function Details({
  computer: c,
  select,
  more,
}: {
  more: { label: string; icon: React.ReactNode; onSelect(): void }[]
  computer: Computer
  select(id: string): void
}) {
  const { attach, failed, retry, dismiss } = useAttach()
  const { state, refresh, toast, active } = useApp()
  const [view, setTab] = useState<Tab>('Screen')
  const details = useRef<HTMLDivElement>(null)
  const lastView = useRef(view)
  useLayoutEffect(() => {
    if (lastView.current !== view) {
      details.current
        ?.querySelector<HTMLButtonElement>('button[aria-label="Computer actions"]')
        ?.focus({ preventScroll: true })
      lastView.current = view
    }
  }, [view])
  const [dialog, setDialog] = useState<'setup' | 'edit' | 'destroy'>()
  const [busy, setBusy] = useState<Action>()
  const [error, setError] = useState('')
  const queue = useRef(inputQueue())
  useLayoutEffect(() => {
    queue.current = inputQueue()
    return () => queue.current.cancel()
  }, [c.id, c.controlRevision, c.control])
  const control = state.device === c.control
  const running = c.state === 'running'
  const setup = c.location === 'unconfigured'
  const close = () => setDialog(undefined)

  async function change(action: Action) {
    setBusy(action)
    setError('')
    try {
      if (action === 'release') await queue.current.drain()
      await post(endpoint(c.id), {
        action,
        controlRevision: action === 'release' ? c.controlRevision : undefined,
      })
      close()
      await refresh()
    } catch (cause) {
      if (action === 'release') queue.current.resume()
      setError(explain(cause))
      void refresh().catch((failure) => toast(explain(failure)))
    } finally {
      setBusy(undefined)
    }
  }

  const holder = state.devices.find((d) => d.id === c.control)
  const [unavailable, setUnavailable] = useState(false)
  const actions = (
    <ActionMenu
      size="small"
      label="Computer actions"
      trigger={
        <Ellipsis size={17}>
          <title>Computer actions</title>
        </Ellipsis>
      }
      items={[
        ...(running
          ? [
              { label: 'Screen', icon: <Monitor />, onSelect: () => setTab('Screen') },
              { label: 'Files', icon: <Folder />, onSelect: () => setTab('Files') },
              { label: 'Shell', icon: <Terminal />, onSelect: () => setTab('Shell') },
            ].filter((item) => item.label !== view)
          : []),
        ...more,
        ...(!setup
          ? [
              {
                label: 'Settings and access',
                icon: <Settings2 />,
                onSelect: () => setDialog('edit'),
              },
              ...(!singleScreen()
                ? [
                    {
                      label: 'Open screen in new window',
                      icon: <AppWindow />,
                      onSelect: () => openScreenWindow(c.id, active.id),
                    },
                  ]
                : []),
              ...(running
                ? [
                    {
                      label: 'Sleep',
                      icon: <Moon />,
                      disabled: !!busy,
                      onSelect: () => change('sleep'),
                    },
                  ]
                : []),
              {
                label: 'Delete Computer…',
                icon: <Trash2 />,
                disabled: !!busy,
                onSelect: () => {
                  setError('')
                  setDialog('destroy')
                },
              },
            ]
          : []),
      ]}
    />
  )
  function controls(preview?: string) {
    const label =
      busy === 'release'
        ? 'Returning control…'
        : busy === 'take'
          ? 'Taking control…'
          : busy === 'sleep'
            ? 'Putting to sleep…'
            : control
              ? 'You’re in control'
              : c.control
                ? (holder?.name ?? 'Another device') + ' has control'
                : preview
    return (
      <div className="rk-computer-status">
        {label && (
          <>
            {control ? <MousePointer2 size={14} aria-hidden /> : <Eye size={15} aria-hidden />}
            <span role="status" title={control ? 'Rink input is paused' : computerName(c, state)}>
              {label}
            </span>
          </>
        )}
        {control ? (
          <Button
            size="small"
            variant="quiet"
            title="Stop controlling this computer"
            aria-disabled={!!busy}
            onClick={() => !busy && change('release')}
          >
            Stop
          </Button>
        ) : (
          preview && (
            <Button
              size="small"
              disabled={unavailable}
              aria-disabled={!!busy || unavailable}
              onClick={() => !busy && change('take')}
            >
              Take control
            </Button>
          )
        )}
      </div>
    )
  }
  return (
    <div className="rk-computer-details" ref={details}>
      {setup ? (
        <DockerStart computer={c} customize={() => setDialog('setup')} />
      ) : (
        !running && (
          <div className="rk-computer-empty">
            <Monitor size={24} aria-hidden />
            <strong role="status">{status[c.state] ?? c.state}</strong>
            <Button size="small" disabled={!!busy} onClick={() => change('wake')}>
              {busy === 'wake' ? 'Connecting…' : c.state === 'disconnected' ? 'Reconnect' : 'Wake'}
            </Button>
          </div>
        )
      )}
      {!running && (!setup || more.length > 0) && <div className="rk-computer-bar">{actions}</div>}
      {error && dialog !== 'destroy' && (
        <p className="rk-computer-problem" role="alert">
          <CircleAlert size={14} aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {failed.map((item) => (
        <div className="rk-computer-retry" key={item.id}>
          <p className="rk-computer-problem" role={item.error ? 'alert' : 'status'}>
            {item.error && <CircleAlert size={14} aria-hidden />}
            <span>
              {item.file.name} · {item.title} · {item.error ?? 'Retrying…'}
            </span>
          </p>
          {item.error && (
            <>
              <Button
                size="small"
                variant="quiet"
                aria-label={'Retry ' + item.file.name}
                onClick={() => retry(item)}
              >
                Retry
              </Button>
              <IconButton
                size="small"
                variant="quiet"
                label={'Dismiss ' + item.file.name}
                onClick={() => dismiss(item)}
              >
                <X size={14} />
              </IconButton>
            </>
          )}
        </div>
      ))}
      {!running && <LocalRecordings computer={c} />}
      {running && view === 'Screen' && (
        <Screen
          computer={c}
          queue={queue}
          busy={!!busy}
          attach={attach}
          controls={controls}
          actions={actions}
          unavailable={unavailable}
          setUnavailable={setUnavailable}
        />
      )}
      {running && view !== 'Screen' && (
        <div className="rk-computer-bar">
          <Button size="small" variant="quiet" onClick={() => setTab('Screen')}>
            <Monitor size={15} />
            Screen
          </Button>
          <strong>{view}</strong>
          {controls()}
          {actions}
        </div>
      )}
      <Activity mode={running && view === 'Files' ? 'visible' : 'hidden'}>
        <Files computer={c} attach={attach} />
      </Activity>
      <Activity mode={running && view === 'Shell' ? 'visible' : 'hidden'}>
        <Shell id={c.id} />
      </Activity>
      {(dialog === 'setup' || dialog === 'edit') && (
        <Settings computer={c} edit={dialog === 'edit'} onClose={close} select={select} />
      )}
      {dialog === 'destroy' && (
        <Dialog open title="Delete Computer?" onClose={close}>
          <p>
            Deleting <strong>{computerName(c, state)}</strong> destroys its runtime and files. This
            cannot be undone.
          </p>
          {error && (
            <p className="rk-computer-problem" role="alert">
              <CircleAlert size={14} aria-hidden />
              <span>{error}</span>
            </p>
          )}
          <footer>
            <Button variant="quiet" onClick={close}>
              Cancel
            </Button>
            <Button disabled={!!busy} onClick={() => change('destroy')}>
              {busy === 'destroy' ? 'Deleting…' : 'Delete Computer'}
            </Button>
          </footer>
        </Dialog>
      )}
    </div>
  )
}

function DockerStart({ computer, customize }: { computer: Computer; customize(): void }) {
  const { refresh, toast } = useApp()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [request] = useState(() => crypto.randomUUID())
  async function start() {
    setPending(true)
    setError('')
    try {
      await post('computers', {
        id: computer.id,
        owner: computer.owner,
        name: computer.name,
        location: 'docker',
        request,
      })
      await refresh().catch((cause) => toast(explain(cause)))
    } catch (cause) {
      setError(explain(cause))
      void refresh().catch((failure) => toast(explain(failure)))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="rk-docker-start">
      <Monitor size={28} aria-hidden />
      <strong>Set up Computer</strong>
      <p className="rk-computer-note">A private desktop for browsing, files and commands.</p>
      <DockerHost disabled={pending} customize={customize}>
        <Button size="small" disabled={pending} onClick={start}>
          {pending ? 'Starting…' : 'Start computer'}
        </Button>
      </DockerHost>
      {error && (
        <p className="rk-computer-problem" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
