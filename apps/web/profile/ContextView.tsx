import { useState, type ReactNode } from 'react'
import { mindFiles, type Slug } from '../../../packages/contracts/index.ts'
import { instructions } from '../../../packages/contracts/instructions.ts'
import { computerName } from '../computers/name.ts'
import { conversationKind } from '../conversationKind.ts'
import { useApp, useRead } from '../client.ts'
import { Disclosure, Select } from '../ghoul/index.ts'
import { SearchPicker } from '../settings/SearchPicker.tsx'
import { OpenView, ProfileNotice } from './Feedback.tsx'
import { formatStamp, type RunDetail } from './types.ts'

const computerState: Record<string, string> = {
  running: 'Running',
  sleeping: 'Asleep',
  disconnected: 'Disconnected',
  unconfigured: 'Not set up',
}

export function ContextView({ slug }: { slug: Slug }) {
  const app = useApp()
  const chats = app.state.chats.filter((c) => c.members.includes(slug.id))
  const fallback = app.active.members.includes(slug.id)
    ? app.active
    : (chats.find((c) => c.kind === 'main') ?? chats[0] ?? app.active)
  const [source, setSource] = useState('live')
  const [chatId, setChatId] = useState(fallback.id)
  const chat = chats.find((c) => c.id === chatId) ?? fallback
  const runs = app.state.runs
    .filter((r) => r.slug === slug.id)
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
  return (
    <div className="rk-pr-body">
      <div className="rk-pr-toolbar">
        <div className="rk-pr-toolbar-group rk-pr-grow">
          <SearchPicker
            label="Context source"
            block
            value={source}
            onChange={setSource}
            options={[
              { value: 'live', label: 'Current effective context (live)' },
              ...runs.map((run) => ({
                value: run.id,
                label: 'Run · ' + run.title,
                detail: run.state + ', ' + formatStamp(run.created),
              })),
            ]}
          />
        </div>
      </div>
      <div className="rk-pr-scroll">
        {source === 'live' ? (
          <>
            <div className="rk-pr-inline">
              {chats.length > 0 && (
                <SearchPicker
                  label="Conversation scope"
                  value={chat.id}
                  onChange={setChatId}
                  options={chats.map((c) => ({
                    value: c.id,
                    label: c.title,
                    detail: conversationKind(c),
                  }))}
                />
              )}
            </div>
            <Live slug={slug} chat={chat} />
          </>
        ) : (
          <Recorded key={source} run={source} />
        )}
      </div>
    </div>
  )
}

function Live({ slug, chat }: { slug: Slug; chat: ReturnType<typeof useApp>['active'] }) {
  const app = useApp()
  const prompt = instructions(slug)
  const model = app.models.find((m) => m.id === slug.model)
  const skills = Object.keys(slug.mind)
    .filter((k) => k.startsWith('skills/'))
    .sort()
  const kind = conversationKind(chat)
  // Saved settings, not an unsaved draft: this is what runs now.
  const granted = app.state.connections.filter((c) => c.grants.includes(slug.id))
  const others = app.state.connections.length - granted.length
  const computers = app.state.computers.filter(
    (c) => c.owner === slug.id || c.members.includes(slug.id),
  )
  const machines = app.state.machines.filter((m) => m.grants[slug.id])
  const work = app.state.runs.filter(
    (r) =>
      r.slug === slug.id &&
      r.chat === chat.id &&
      (r.kind === 'helper' || r.kind === 'routine') &&
      ['running', 'waiting', 'queued', 'paused'].includes(r.state),
  )
  return (
    <>
      <section className="rk-pr-section">
        <h3 className="rk-pr-section-title">Model & policy</h3>
        <Fact label="Model" mono>
          {slug.model}
          {model
            ? ` (${Math.round(model.contextWindow / 1000).toLocaleString()}k window)`
            : ' · Not in the model catalog. Add its provider in Models.'}
        </Fact>
        <Fact label="Effort">{slug.effort ?? 'Default'}</Fact>
        {slug.auto_models.length > 0 && (
          <Fact label="Automatic choice" mono>
            {slug.auto_models.join(', ')}
          </Fact>
        )}
        {slug.fallbacks.length > 0 && (
          <Fact label="Fallbacks" mono>
            {slug.fallbacks.join(' → ')}
          </Fact>
        )}
        <Fact label="Prompt size">
          {prompt.length.toLocaleString()} chars (~
          {Math.max(1, Math.round(prompt.length / 4)).toLocaleString()} tokens)
        </Fact>
      </section>
      <section className="rk-pr-section">
        <div className="rk-pr-section-head">
          <h3 className="rk-pr-section-title">Loaded instructions</h3>
        </div>
        <div>
          {mindFiles.map((file) => (
            <div key={file} className="rk-pr-kv">
              <span className="rk-pr-mono">{file}</span>
              <span className="rk-pr-hint">
                {slug.mind[file]?.trim()
                  ? `Included · ${slug.mind[file].length.toLocaleString()} chars`
                  : 'Empty'}
              </span>
            </div>
          ))}
        </div>
      </section>
      <section className="rk-pr-section">
        <h3 className="rk-pr-section-title">Workspace context</h3>
        <Fact label="Skills indexed" mono>
          {skills.length > 0 ? skills.map((s) => s.slice('skills/'.length)).join(', ') : 'None'}
        </Fact>
        <Fact label="Available memories">
          {kind !== 'main' && kind !== 'chat' ? (
            'Saved memories are unavailable in this conversation.'
          ) : (
            <>
              {app.state.memories.filter((m) => m.slug === slug.id).length}
              <br />
              Searchable, and included in chat turns when they fit.
            </>
          )}
        </Fact>
        {work.length > 0 && (
          <Fact label="Active background work">
            {work.map((w) => `${w.title} (${w.state})`).join(', ')}
          </Fact>
        )}
      </section>
      <section className="rk-pr-section">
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
      </section>
      <section className="rk-pr-section">
        <h3 className="rk-pr-section-title">Computers</h3>
        {computers.length === 0 && machines.length === 0 && (
          <p className="rk-pr-hint">No Computer is assigned.</p>
        )}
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
      <Disclosure summary="Assembled system prompt" defaultOpen>
        <pre className="rk-pr-codeblock">{prompt}</pre>
      </Disclosure>
    </>
  )
}

function Recorded({ run }: { run: string }) {
  const { data, error } = useRead<RunDetail>('runs/' + encodeURIComponent(run))
  const [picked, pick] = useState<number>()
  if (!data)
    return (
      <>
        {error && <ProfileNotice message={error} />}
        <div className="rk-pr-empty">
          {error ? 'Could not load this run.' : 'Loading recorded run context…'}
        </div>
      </>
    )
  const index = picked ?? Math.max(0, data.context.length - 1)
  const context = data.context[index]
  return (
    <>
      <section className="rk-pr-section">
        <div className="rk-pr-section-head">
          <h3 className="rk-pr-section-title">Recorded run</h3>
          <span className="rk-pr-meta">
            {data.run.kind} · {data.run.state} · rev {data.run.revision}
          </span>
        </div>
        {data.run.error && <div className="rk-pr-hint">{data.run.error}</div>}
        {data.context.length > 1 && (
          <Select
            label="Recorded context attempt"
            size="small"
            value={String(index)}
            onChange={(i) => pick(Number(i))}
            options={data.context.map((c, i) => ({
              value: String(i),
              label: 'Gen ' + c.generation + ' · ' + c.model,
              detail: formatStamp(c.created),
            }))}
          />
        )}
        {context ? (
          <div>
            <Fact label="Model" mono>
              {context.model}
            </Fact>
            <Fact label="History messages">{context.history.length}</Fact>
            <Fact label="Compaction checkpoint">
              {context.checkpoint !== null
                ? `Through seq #${context.checkpoint}`
                : 'None (full history)'}
            </Fact>
            <Fact label="Tools loaded">{context.tools.length}</Fact>
            <Fact label="Runtime" mono>
              pi {context.pi}
            </Fact>
          </div>
        ) : (
          <div className="rk-pr-empty">
            No assembled context snapshot was recorded for this run yet.
          </div>
        )}
      </section>
      {context && (
        <>
          <section className="rk-pr-section">
            <h3 className="rk-pr-section-title">Recorded system prompt</h3>
            <pre className="rk-pr-codeblock">{context.system_prompt}</pre>
          </section>
          {context.tools.length > 0 && (
            <section className="rk-pr-section">
              <h3 className="rk-pr-section-title">Available tools ({context.tools.length})</h3>
              <div className="rk-pr-list">
                {context.tools.map((t, i) => (
                  <div key={(t.name ?? 'tool') + i} className="rk-pr-kv">
                    <span className="rk-pr-mono">{t.name ?? `tool_${i}`}</span>
                    <span className="rk-pr-kv-val rk-pr-hint">{t.description ?? ''}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
      {data.effects.length > 0 && (
        <section className="rk-pr-section">
          <h3 className="rk-pr-section-title">Tool effects ({data.effects.length})</h3>
          <div className="rk-pr-list">
            {data.effects.map((e) => (
              <div key={`${e.revision}-${e.call}`} className="rk-pr-kv">
                <span className="rk-pr-mono">{e.tool}</span>
                <span className="rk-pr-kv-val">
                  {e.state} · {formatStamp(e.started)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

function Fact({ label, mono, children }: { label: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="rk-pr-kv">
      <span className="rk-pr-kv-key">{label}</span>
      <span className={mono ? 'rk-pr-kv-val rk-pr-mono' : 'rk-pr-kv-val'}>{children}</span>
    </div>
  )
}
