import { useState } from 'react'
import { Button, TextField } from '@ghoul/ui'
import { ChevronRight, Laptop, Plus, RefreshCw } from 'lucide-react'
import type { Device } from '../../../packages/contracts/index.ts'
import { api, post, useApp } from '../client.ts'
import { SettingGroup } from '../settings/Rows.tsx'
import { Code, Remove, useRequest } from './common.tsx'
import './accounts.css'
import { AccountPanel } from '../rinkie-account/Panel.tsx'
import { usePlace } from '../workspaces/place.tsx'
export { Connections } from './connections.tsx'
export { Models } from './models.tsx'

/**
 * One entry per device name. Pairing the same computer again saves another sign-in
 * under the same name, so those belong together.
 */
function byName(devices: Device[], current: string) {
  const groups = new Map<string, Device[]>()
  for (const d of devices) groups.set(d.name, [...(groups.get(d.name) ?? []), d])
  const here = (d: Device) => Number(d.id === current)
  const newest = (a: Device, b: Device) =>
    here(b) - here(a) || Date.parse(b.created) - Date.parse(a.created)
  return [...groups.values()].map((group) => group.sort(newest)).sort((a, b) => newest(a[0], b[0]))
}

const since = (d: Device) =>
  (d.account ? 'Signed in ' : 'Paired ') +
  new Date(d.created).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })

export function Devices() {
  const { state, refresh } = useApp()
  const [pair, setPair] = useState<{ name: string; code: string }>()
  const [adding, add] = useState(false)
  const request = useRequest()
  const { instanceOwner } = usePlace()
  return (
    <>
      {instanceOwner && (
        <div className="oa">
          <AccountPanel />
        </div>
      )}
      <SettingGroup
        title="Your devices"
        description="Each one can open Rinkie."
        action={
          <div className="rk-setting-control">
            <button
              type="button"
              className="rk-setting-command"
              disabled={request.busy}
              onClick={() => request.run(refresh)}
            >
              <RefreshCw size={13} aria-hidden /> Refresh
            </button>
            {!adding && !pair && (
              <button type="button" className="rk-setting-command" onClick={() => add(true)}>
                <Plus size={14} aria-hidden /> Add device
              </button>
            )}
          </div>
        }
      >
        {pair ? (
          <div className="oa rk-device-pair">
            <div className="oa-stack">
              <strong>Pair {pair.name}</strong>
              <p>
                Open {location.origin} on that device and enter this single-use code. Anyone with
                the code can access Rinkie.
              </p>
              <Code value={pair.code} />
              <div>
                <Button size="small" variant="quiet" onClick={() => setPair(undefined)}>
                  Hide code
                </Button>
              </div>
            </div>
          </div>
        ) : (
          adding && (
            <form
              className="rk-device-add"
              onSubmit={(event) => {
                event.preventDefault()
                const name = String(new FormData(event.currentTarget).get('name')).trim()
                void request.run(async () => {
                  // A member's new device joins as the same person.
                  const { code } = await post<{ code: string }>(
                    instanceOwner ? 'devices' : 'people/me/devices',
                    { name },
                  )
                  setPair({ code, name })
                  add(false)
                })
              }}
            >
              <TextField
                label="New device name"
                name="name"
                placeholder="Work laptop"
                required
                autoFocus
                pattern=".*\S.*"
                disabled={request.busy}
              />
              <Button type="submit" disabled={request.busy}>
                {request.busy ? 'Creating…' : 'Create code'}
              </Button>
              <Button variant="quiet" disabled={request.busy} onClick={() => add(false)}>
                Cancel
              </Button>
            </form>
          )
        )}
        {request.message && <div className="rk-setting-note">{request.error}</div>}
        {byName(state.devices, state.device).map((group) => (
          <DeviceRow key={group[0].name} group={group} />
        ))}
      </SettingGroup>
    </>
  )
}

function DeviceRow({ group }: { group: Device[] }) {
  const { state, refresh } = useApp()
  const [open, setOpen] = useState(false)
  const [first, ...older] = group
  const here = first.id === state.device
  return (
    <div className="rk-device">
      <div className="rk-setting">
        <Laptop size={16} aria-hidden className="rk-setting-icon" />
        <div className="rk-setting-text">
          <strong>{first.name}</strong>
          <small>{(here ? 'This device · ' : '') + since(first)}</small>
        </div>
        <div className="rk-setting-control">
          {older.length > 0 && (
            <button
              type="button"
              className="rk-setting-command"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {older.length} older {older.length === 1 ? 'sign-in' : 'sign-ins'}
              <ChevronRight size={13} aria-hidden className="rk-disclosure" />
            </button>
          )}
          <Revoke device={first} />
        </div>
      </div>
      {open && older.length > 0 && (
        <div className="rk-device-older">
          <ul aria-label={'Older sign-ins for ' + first.name}>
            {older.map((d) => (
              <li key={d.id}>
                <span>{since(d)}</span>
                <Revoke device={d} />
              </li>
            ))}
          </ul>
          <Remove
            label={'Revoke all ' + older.length + ' older'}
            warning={
              'Revoke ' +
              (older.length === 1
                ? 'the older sign-in'
                : 'these ' + older.length + ' older sign-ins') +
              ' named ' +
              first.name +
              '? Another computer with this name will need to pair or sign in again.'
            }
            remove={async () => {
              try {
                for (const d of older) await api('devices/' + encodeURIComponent(d.id), 'DELETE')
              } finally {
                await refresh()
              }
            }}
          />
        </div>
      )}
    </div>
  )
}

function Revoke({ device: d }: { device: Device }) {
  const { state, refresh } = useApp()
  const current = d.id === state.device
  return (
    <Remove
      label="Revoke"
      warning={
        current
          ? d.account
            ? 'Revoke this device? You’ll be signed out and need to sign in again to return.'
            : 'Revoke this device? You’ll be signed out and need a new code to return.'
          : 'Revoke this access for ' +
            d.name +
            (d.account
              ? '? It will need to sign in to your Rinkie account again.'
              : '? It will need a new pairing code.')
      }
      remove={async () => {
        await api('devices/' + encodeURIComponent(d.id), 'DELETE')
        if (current) location.reload()
        else await refresh()
      }}
    />
  )
}
