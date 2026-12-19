import { computerName } from '../computers/name.ts'
import type { Slug } from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { Disclosure } from '../ghoul/index.ts'
import { OpenView } from './Feedback.tsx'

const computerState: Record<string, string> = {
  running: 'Running',
  sleeping: 'Asleep',
  disconnected: 'Disconnected',
  unconfigured: 'Not set up',
}

/**
 * What this Slug can do right now. Each line comes from the same facts the
 * server enforces: account access, each tool's read-only flag, approval
 * settings, Computer access and state, and the model catalog.
 */
export function CapabilitiesView({ slug }: { slug: Slug }) {
  const app = useApp()
  // Saved settings, not an unsaved draft: this is what runs now.
  const model = slug.model
  const selected = app.models.find((m) => m.id === model)
  const granted = app.state.connections.filter((c) => c.grants.includes(slug.id))
  const others = app.state.connections.length - granted.length
  const computers = app.state.computers.filter(
    (c) => c.owner === slug.id || c.members.includes(slug.id),
  )
  const machines = app.state.machines.filter((m) => m.grants[slug.id])
  return (
    <section className="rk-pr-section rk-pr-capabilities" aria-label="What it can do now">
      <h3 className="rk-pr-section-title">Model</h3>
      <div className="rk-pr-kv">
        <span>{selected?.name ?? model}</span>
        <span className="rk-pr-kv-val">
          {selected ? 'Available' : 'Not in the model catalog. Add its provider in Models.'}
        </span>
      </div>
      <h3 className="rk-pr-section-title">Accounts</h3>
      {granted.length === 0 && (
        <p className="rk-pr-hint">No connected accounts are shared with {slug.name}.</p>
      )}
      {granted.map((c) => (
        <Disclosure
          key={c.id}
          className="rk-pr-capability"
          summary={c.name}
          trailing={[
            c.error && 'Needs attention',
            c.capabilities.length + (c.capabilities.length === 1 ? ' tool' : ' tools'),
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          {c.error && <p className="rk-pr-hint">{c.error}</p>}
          <p className="rk-pr-hint">
            {c.askFirst ? 'Asks before any change.' : 'Asks before destructive changes.'}
          </p>
          {c.capabilities.length > 0 && (
            <ul>
              {c.capabilities.map((t) => (
                <li key={t.name} title={t.description}>
                  {t.title ?? t.name}
                </li>
              ))}
            </ul>
          )}
        </Disclosure>
      ))}
      {others > 0 && (
        <p className="rk-pr-hint">
          {others} other {others === 1 ? 'account isn’t' : 'accounts aren’t'} shared with{' '}
          {slug.name}.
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
                c.owner === slug.id ? 'Owner' : 'Shared',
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
            {m.grants[slug.id] === 'write' ? 'Can read and act' : 'Can read'}
            {m.folder?.active === false && ' · sharing stopped'}
          </span>
        </div>
      ))}
      <OpenView onClick={() => app.open('connections')}>Manage connections</OpenView>
    </section>
  )
}
