import { computerName } from '../computers/name.ts'
import type { Rink } from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { Disclosure } from '../ghoul/index.ts'
import { OpenView } from './Feedback.tsx'

const modeText = {
  ask: 'Asks before consequential actions.',
  auto: 'Uses judgment about when to ask.',
  full: 'Acts within granted permissions without asking.',
} as const
const computerState: Record<string, string> = {
  running: 'Running',
  sleeping: 'Asleep',
  disconnected: 'Disconnected',
  unconfigured: 'Not set up',
}

/**
 * What this Rink can do right now. Each line comes from the same facts the
 * server enforces: account grants, each tool's read-only flag, approval
 * settings, Computer access and state, and the model catalog.
 */
export function CapabilitiesView({ rink }: { rink: Rink }) {
  const app = useApp()
  // Saved settings, not an unsaved draft: this is what runs now.
  const model = rink.model
  const selected = app.models.find((m) => m.id === model)
  const granted = app.state.connections.filter((c) => c.grants[rink.id])
  const others = app.state.connections.length - granted.length
  const computers = app.state.computers.filter(
    (c) => c.owner === rink.id || c.members.includes(rink.id),
  )
  const machines = app.state.machines.filter((m) => m.grants[rink.id])
  const mode = rink.mode
  return (
    <section className="rk-pr-section rk-pr-capabilities" aria-label="What it can do now">
      <h3 className="rk-pr-section-title">Model</h3>
      <div className="rk-pr-kv">
        <span>{selected?.name ?? model}</span>
        <span className="rk-pr-kv-val">
          {selected ? 'Available' : 'Not in the model catalog. Add its provider in Models.'}
        </span>
      </div>
      <h3 className="rk-pr-section-title">Approvals</h3>
      <p className="rk-pr-hint">{modeText[mode]}</p>
      <h3 className="rk-pr-section-title">Accounts</h3>
      {granted.length === 0 && (
        <p className="rk-pr-hint">No connected accounts are shared with {rink.name}.</p>
      )}
      {granted.map((c) => {
        const write = c.grants[rink.id] === 'write'
        const tools = c.capabilities.filter((t) => write || t.readOnly)
        const blocked = c.capabilities.length - tools.length
        return (
          <Disclosure
            key={c.id}
            className="rk-pr-capability"
            summary={c.name}
            trailing={[
              c.error ? 'Needs attention' : write ? 'Can read and act' : 'Can read',
              write && c.askFirst && 'asks first',
              tools.length + (tools.length === 1 ? ' tool' : ' tools'),
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            {c.error && <p className="rk-pr-hint">{c.error}</p>}
            {tools.length > 0 && (
              <ul>
                {tools.map((t) => (
                  <li key={t.name} title={t.description}>
                    {t.name}
                  </li>
                ))}
              </ul>
            )}
            {blocked > 0 && (
              <p className="rk-pr-hint">
                {blocked} more {blocked === 1 ? 'tool changes' : 'tools change'} data and need write
                access.
              </p>
            )}
          </Disclosure>
        )
      })}
      {others > 0 && (
        <p className="rk-pr-hint">
          {others} other {others === 1 ? 'account isn’t' : 'accounts aren’t'} shared with{' '}
          {rink.name}.
        </p>
      )}
      <h3 className="rk-pr-section-title">Computers</h3>
      {computers.length === 0 && <p className="rk-pr-hint">No Computer is assigned.</p>}
      {computers.map((c) => {
        const holder = c.control && app.state.devices.find((d) => d.id === c.control)
        return (
          <div key={c.id} className="rk-pr-kv">
            <span>{computerName(c, app.state)}</span>
            <span className="rk-pr-kv-val">
              {[
                c.owner === rink.id ? 'Owner' : 'Shared',
                computerState[c.state] ?? c.state,
                c.control &&
                  'input paused while ' + (holder ? holder.name : 'a person') + ' has control',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        )
      })}
      {machines.map((m) => (
        <div key={m.id} className="rk-pr-kv">
          <span>{m.name}</span>
          <span className="rk-pr-kv-val">
            {m.grants[rink.id] === 'write' ? 'Can read and act' : 'Can read'}
            {m.folder?.active === false && ' · sharing stopped'}
          </span>
        </div>
      ))}
      <OpenView onClick={() => app.open('connections')}>Manage connections</OpenView>
    </section>
  )
}
