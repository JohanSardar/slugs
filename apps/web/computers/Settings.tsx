import { Button, Dialog, TextField } from '@ghoul/ui'
import { useEffect, useId, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { rinkName } from '../profile/types.ts'
import { Disclosure } from '../ghoul/index.ts'
import { DockerHost } from './DockerHost.tsx'
import { Mark } from '../Mark.tsx'
import { Select } from '../Select.tsx'
import { api, post, useApp } from '../client.ts'
import { harnesses, harnessName } from '../../../packages/contracts/harnesses.ts'
import { explain, type Computer, endpoint } from './io.ts'

export const locations = {
  docker: 'Docker',
  daytona: 'Daytona',
  e2b: 'E2B',
  unconfigured: 'Not set up',
}
export const modes = { auto: 'Auto', always: 'Always running', manual: 'Manual' }

function Switch({ checked, change }: { checked: boolean; change(value: boolean): void }) {
  return (
    <Button
      variant="quiet"
      size="small"
      role="switch"
      aria-checked={checked}
      onClick={() => change(!checked)}
    >
      <span aria-hidden />
    </Button>
  )
}

type SettingsProps = {
  defaultOwner?: string
  computer?: Computer
  edit?: boolean
  onClose(): void
  select(id: string): void
}

export function Settings({ computer, defaultOwner, edit, onClose, select }: SettingsProps) {
  const { state, rink, refresh, toast } = useApp()
  const form = useId()
  const [name, setName] = useState(computer?.name ?? '')
  const [mode, setMode] = useState(computer?.mode ?? 'auto')
  const initialMinutes = computer?.idleSeconds ? String(computer.idleSeconds / 60) : ''
  const [idle, setIdle] = useState(initialMinutes)
  const invalidIdle = mode === 'auto' && idle !== '' && !(Number(idle) > 0)
  const [owner, setOwner] = useState(computer?.owner ?? defaultOwner ?? rink.id)
  const selectedOwner = state.rinks.find((r) => r.id === owner)
  const [members, setMembers] = useState(computer?.members ?? [])
  const [version] = useState(computer?.settingsVersion)
  const [request] = useState(() => crypto.randomUUID())
  const [grants, setGrants] = useState(computer?.harnesses ?? [])
  const [location, setLocation] = useState(edit ? '' : 'docker')
  const [dockerReady, setDockerReady] = useState(false)
  const needsDocker = location === 'docker' && !dockerReady
  const [setup, setSetup] = useState('Checking provider setup…')
  useEffect(() => {
    if (!location || location === 'docker') return
    const controller = new AbortController()
    const { signal } = controller
    void api<{ note: string }>('computers/setup/' + location, 'GET', undefined, signal).then(
      ({ note }) => {
        if (!signal.aborted) setSetup(note)
      },
      () => {
        if (!signal.aborted) setSetup('Couldn’t check provider setup on this Instance.')
      },
    )
    return () => controller.abort()
  }, [location])
  const dismissed = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const title = edit ? 'Computer settings' : computer ? 'Set up Computer' : 'New Computer'

  function close() {
    dismissed.current = true
    onClose()
  }

  async function save() {
    setPending(true)
    setError('')
    try {
      // Keep the exact stored interval on unrelated edits, including fractional minutes.
      const seconds = !idle
        ? null
        : idle === initialMinutes
          ? computer?.idleSeconds
          : Number(idle) * 60
      const settings = {
        name,
        members: members.filter((id) => id !== owner),
        mode,
        idleSeconds: mode === 'auto' ? seconds : undefined,
      }
      let created: string | undefined
      if (edit && computer) {
        await api(endpoint(computer.id), 'PATCH', {
          ...settings,
          settingsVersion: version,
          harnesses: grants.filter((g) => g.rink === owner || members.includes(g.rink)),
        })
      } else {
        const result = await post<{ id: string }>('computers', {
          ...settings,
          request,
          owner,
          location,
          id: computer?.id,
        })
        created = result.id
      }
      await refresh().catch((cause) => toast(explain(cause)))
      if (!dismissed.current) {
        if (created) select(created)
        onClose()
      } else toast(edit ? 'Saved settings for ' + name : 'Started ' + name)
    } catch (cause) {
      if (dismissed.current) return toast(explain(cause))
      setError(explain(cause))
      setPending(false)
    }
  }

  return (
    <Dialog open title={title} onClose={close}>
      <form
        id={form}
        className="rk-computer-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!pending && !invalidIdle && !needsDocker && name.trim()) void save()
        }}
      >
        <TextField
          label="Name"
          value={name}
          readOnly={pending}
          required
          onChange={(e) => setName(e.target.value)}
        />
        {!edit && (
          <div>
            Provider
            <div inert={pending}>
              <Select
                block
                label="Provider"
                value={location}
                options={(['docker', 'daytona', 'e2b'] as const).map((value) => ({
                  value,
                  label: locations[value],
                }))}
                onChange={(value) => {
                  setDockerReady(false)
                  setSetup('Checking provider setup…')
                  setLocation(value)
                }}
              />
            </div>
            {location !== 'docker' && (
              <span className="rk-computer-note">
                <span role="status">{setup} </span>
                The desktop uses Vercel Screen Relay. Starting a Computer may incur provider
                charges.
              </span>
            )}
          </div>
        )}
        {(location === 'docker' || (edit && computer?.location === 'docker')) && (
          <DockerHost disabled={pending} onReady={setDockerReady} />
        )}
        <div>
          Power mode
          <div inert={pending}>
            <Select
              block
              label="Power mode"
              value={mode}
              options={Object.entries(modes).map(([value, label]) => ({
                value: value as Computer['mode'],
                label,
              }))}
              onChange={setMode}
            />
          </div>
          {mode !== 'auto' && (
            <span id={form + '-hint'} className="rk-computer-note">
              {mode === 'manual'
                ? 'You choose when to wake this Computer and put it to sleep.'
                : 'Wakes for work and stays on until you choose Sleep.'}
            </span>
          )}
        </div>
        {mode === 'auto' && (
          <label>
            <span id={form + '-duration'}>Sleep after inactivity (minutes)</span>
            <input
              type="number"
              name="idleMinutes"
              inputMode="decimal"
              step="any"
              placeholder="Never"
              readOnly={pending}
              aria-labelledby={form + '-duration'}
              aria-describedby={form + '-hint'}
              aria-invalid={invalidIdle || undefined}
              value={idle}
              onChange={(e) => setIdle(e.target.value)}
            />
            {invalidIdle ? (
              <span id={form + '-hint'} role="alert" className="rk-computer-problem">
                <CircleAlert size={14} aria-hidden />
                <span>
                  Enter a number greater than zero or clear the field to turn off idle sleep.
                </span>
              </span>
            ) : (
              <span id={form + '-hint'} className="rk-computer-note">
                Wakes for work. Leave blank for no timer. Work and screen control keep it awake.
              </span>
            )}
          </label>
        )}
        {computer ? (
          <div className="rk-computer-bar">
            Owner <Mark rink={selectedOwner} size={16} decorative />
            {selectedOwner && rinkName(selectedOwner, state.rinks)}
          </div>
        ) : (
          <div inert={pending}>
            Owner
            <Select
              block
              label="Owner"
              value={owner}
              options={state.rinks.map((r) => ({
                value: r.id,
                label: rinkName(r, state.rinks),
                icon: <Mark rink={r} size={16} decorative />,
                detail: r.id === rink.id ? 'Current chat' : r.model,
              }))}
              onChange={setOwner}
            />
          </div>
        )}
        {state.rinks.length > 1 && (
          <fieldset disabled={pending}>
            <legend>Share with other Rinks</legend>
            <p className="rk-computer-note">
              These Rinks can access files, browser sessions and command-line credentials on this
              Computer.
            </p>
            {state.rinks
              .filter((r) => r.id !== owner)
              .map((r) => (
                <label key={r.id}>
                  <Switch
                    checked={members.includes(r.id)}
                    change={(checked) =>
                      setMembers(checked ? [...members, r.id] : members.filter((m) => m !== r.id))
                    }
                  />
                  <Mark rink={r} size={16} decorative /> {rinkName(r, state.rinks)}
                </label>
              ))}
          </fieldset>
        )}
        {edit && computer && computer.location !== 'unconfigured' && (
          <Disclosure className="rk-coding" summary="Coding assistants">
            <p className="rk-computer-note">
              Choose which installed assistants each Rink can call. They use this Computer’s files,
              tools and signed-in accounts. Shell access is separate.
            </p>
            {state.rinks
              .filter((r) => r.id === owner || members.includes(r.id))
              .map((r) => (
                <fieldset key={r.id} disabled={pending}>
                  <legend>{rinkName(r, state.rinks)}</legend>
                  <div>
                    {harnesses.map((cli) => {
                      const match = (g: (typeof grants)[number]) => g.rink === r.id && g.cli === cli
                      return (
                        <label key={cli}>
                          <Switch
                            checked={grants.some(match)}
                            change={(checked) =>
                              setGrants(
                                checked
                                  ? [...grants, { rink: r.id, cli }]
                                  : grants.filter((g) => !match(g)),
                              )
                            }
                          />
                          {harnessName[cli]}
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              ))}
          </Disclosure>
        )}
      </form>
      <footer>
        {error && (
          <p role="alert" className="rk-computer-problem">
            <CircleAlert size={14} aria-hidden />
            <span>{error}</span>
          </p>
        )}
        <Button onClick={close} variant="quiet">
          {pending ? 'Close' : 'Cancel'}
        </Button>
        {!needsDocker && (
          <Button
            type="submit"
            form={form}
            disabled={pending || invalidIdle || !name.trim() || (!edit && !location)}
          >
            {pending ? (edit ? 'Saving…' : 'Starting…') : edit ? 'Save changes' : 'Start computer'}
          </Button>
        )}
      </footer>
    </Dialog>
  )
}
