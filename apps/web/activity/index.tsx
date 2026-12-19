import { activityPlace } from './place.ts'
import { rinkName } from '../profile/types.ts'
import { useRef, useState } from 'react'
import { Button } from '@ghoul/ui'
import {
  ArrowLeft,
  ChevronRight,
  CornerDownRight,
  Laptop,
  Monitor,
  Pause,
  Plug,
  Wrench,
} from 'lucide-react'
import type { Run, RunAction } from '../../../packages/contracts/index.ts'
import { Composer } from '../Composer.tsx'
import { draftKey, loadDraft } from '../editor.ts'
import { useApp } from '../client.ts'
import { currentWork, progress, relatedQuestions, running, verbs, workState } from '../instance.ts'
import { Mark } from '../Mark.tsx'
import { Markdown } from '../rich/markdown.tsx'
import { DecisionControl } from './Needs.tsx'
import {
  describeAction,
  Fold,
  HelperIcon,
  focusNext,
  runSelector,
  useRefocus,
  workIcons,
  kindLabels,
  roleLabel,
  runContext,
  runTitle,
  Source,
  Stamp,
  useNames,
  useSubmit,
} from './shared.tsx'
import { Journal } from './Journal.tsx'
import { ReviewTool, RunTools } from './RunTools.tsx'
import { SearchField } from '../SearchField.tsx'
import { FilterMenu } from './Filters.tsx'
import './activity.css'

export { Needs, DecisionControl } from './Needs.tsx'

/**
 * Lists work once by name. A Helper's review and follow-up share its title, so they sit
 * under it and say only what they are. A group keeps the place of its first listed run.
 */
function WorkRows({ runs, scoped }: { runs: Run[]; scoped?: boolean }) {
  const { state } = useApp()
  const groups = Map.groupBy(runs, (r) => r.root + '\n' + runTitle(r, state))
  return [...groups.values()].flatMap((group) =>
    group
      .toSorted((a, b) => a.created.localeCompare(b.created))
      .map((r, i) => <WorkRow key={r.id} run={r} scoped={scoped} sub={i > 0} />),
  )
}

function WorkRow({ run: r, scoped, sub }: { run: Run; scoped?: boolean; sub?: boolean }) {
  const { state, open } = useApp()
  const { rink, chatName } = runContext(r, state)
  const role = roleLabel(r)
  const name = runTitle(r, state)
  const status = workState(r, state)
  const Icon = status === 'paused' ? Pause : workIcons[r.kind]
  const update = progress(r, state)
  const statusText = [
    update === name ? verbs[status] : update,
    ...relatedQuestions(r, state).map((d) => d.question),
  ].join(' · ')
  // The status, whose work it is and what kind. Its own page has the rest.
  const meta = sub
    ? []
    : [
        !scoped && rink && rinkName(rink, state.rinks),
        (role === kindLabels.chat && chatName) || role,
      ]
  return (
    <button
      type="button"
      className="act-work"
      data-scoped={scoped || undefined}
      data-sub={sub || undefined}
      aria-label={sub ? `${role} for ${name}, ${statusText}` : undefined}
      data-run={r.id}
      onClick={() => {
        focusNext('[data-act-back]')
        open('activity', r.id)
      }}
    >
      {r.kind === 'helper' && scoped ? (
        <HelperIcon run={r} size={15} />
      ) : scoped || sub ? (
        <Icon size={sub ? 14 : 15} aria-hidden />
      ) : (
        <Mark rink={rink} size={19} decorative />
      )}
      <strong title={name}>{sub ? role : name}</strong>
      <Stamp value={r.updated} />
      <ChevronRight size={14} aria-hidden />
      <span className="act-line">
        <span className="act-status" data-state={status}>
          {statusText}
        </span>
        {meta.filter(Boolean).map((item, i) => (
          <span className="act-meta" key={i}>
            {' · '}
            {item}
          </span>
        ))}
      </span>
    </button>
  )
}

function AllWork({ rink }: { rink?: string }) {
  const { state } = useApp()
  const runs = rink ? state.runs.filter((r) => r.rink === rink) : state.runs
  const place = activityPlace(state.device, rink)
  const [query, setQuery] = useState(place.query)
  const [kind, selectKind] = useState(place.kind)
  function set(text: string) {
    place.query = text
    setQuery(text)
  }
  function setKind(value: string) {
    place.kind = value
    selectKind(value)
  }
  const term = query.trim().toLocaleLowerCase()
  const filtering = !!(term || kind)
  function matches(r: Run) {
    if (kind && kind !== r.kind) return false
    if (!term) return true
    const ctx = runContext(r, state)
    const chat = state.chats.find((c) => c.id === r.chat)
    return [
      runTitle(r, state),
      r.title,
      ctx.rink?.name,
      ctx.summary,
      chat?.title,
      kindLabels[r.kind],
      r.result,
      r.error,
      progress(r, state),
      r.model,
    ]
      .join(' ')
      .toLocaleLowerCase()
      .includes(term)
  }
  // Start order stays put while progress updates arrive.
  const current = currentWork(runs)
    .filter(matches)
    .sort((a, b) => b.created.localeCompare(a.created))
  const byRink = Map.groupBy(current, (r) => r.rink)
  const groups = [
    ...state.rinks.filter((k) => byRink.has(k.id)).map((k) => k.id),
    ...[...byRink.keys()].filter((id) => !state.rinks.some((k) => k.id === id)),
  ]
  const history = runs
    .filter((r) => !running(r) && matches(r))
    .sort((a, b) => b.updated.localeCompare(a.updated))
  return (
    <>
      <div className="act-filters">
        <SearchField label="Search activity" value={query} onChange={set} />
        <FilterMenu
          label="Work type"
          value={kind}
          change={setKind}
          options={[['', 'All work'], ...Object.entries(kindLabels)]}
        />
      </div>
      {current.length ? (
        <section className="act-section" aria-label="Current work">
          <h3>
            Current work <span>{current.length}</span>
          </h3>
          {rink ? (
            <WorkRows runs={current} scoped />
          ) : (
            groups.map((id) => {
              const owner = state.rinks.find((k) => k.id === id)
              return (
                <section
                  key={id}
                  className="act-group"
                  aria-label={owner && rinkName(owner, state.rinks)}
                >
                  {owner && (
                    <h4>
                      <Mark rink={owner} size={17} decorative />
                      <span>{rinkName(owner, state.rinks)}</span>
                    </h4>
                  )}
                  <WorkRows runs={byRink.get(id) ?? []} scoped />
                </section>
              )
            })
          )}
        </section>
      ) : (
        !filtering && !history.length && <p className="act-empty">No work in progress.</p>
      )}
      {history.length > 0 && (
        <Fold
          key={String(filtering)}
          initial={filtering || (place.expanded ?? !current.length)}
          onToggle={(value) => {
            place.expanded = value
          }}
          name={
            <>
              History <span>{history.length}</span>
            </>
          }
        >
          <WorkRows runs={history} scoped={!!rink} />
        </Fold>
      )}
      {filtering && !current.length && !history.length && (
        <p className="act-empty" role="status">
          No matching work.
        </p>
      )}
    </>
  )
}

function WorkTree({ run }: { run: Run }) {
  const { state, open } = useApp()
  const family = state.runs.filter((r) => r.root === run.root)
  if (family.length < 2) return null
  const children = Map.groupBy(family, (r) => r.parent)
  const named = new Set<string>()
  function branch(parent: string | null, depth: number): React.ReactNode {
    return children.get(parent)?.map((r) => {
      const { rink, chatName } = runContext(r, state)
      const name = runTitle(r, state)
      const status =
        r.state === 'waiting' || r.state === 'checking' ? progress(r, state) : verbs[r.state]
      const role = roleLabel(r)
      // A review or follow-up repeats the title above it, so its role names it instead.
      const again = named.has(name)
      named.add(name)
      const meta = [!again && role, r.chat !== run.chat && chatName, status]
        .filter(Boolean)
        .join(' · ')
      return (
        <li key={r.id}>
          <button
            type="button"
            aria-current={r.id === run.id ? 'step' : undefined}
            style={{ paddingInlineStart: 'min(' + (depth * 14 + 6) + 'px, 24%)' }}
            onClick={() => open('activity', r.id)}
          >
            {depth > 0 && <CornerDownRight size={13} aria-hidden />}
            <Mark rink={rink} size={15} decorative />
            <span className="act-node">
              <span title={name}>{again ? role : name}</span>
              <small>{meta}</small>
            </span>
          </button>
          {children.has(r.id) && <ol>{branch(r.id, depth + 1)}</ol>}
        </li>
      )
    })
  }
  return (
    <Fold
      initial
      name={
        <>
          Related work <span>{family.length}</span>
        </>
      }
    >
      <ol className="act-tree">{branch(null, 0)}</ol>
    </Fold>
  )
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function OperationCard({ op }: { op: NonNullable<Run['operations']>[number] }) {
  const { state, open } = useApp()
  const computer = state.computers.find((c) => c.id === op.account)
  const connection = state.connections.find((c) => c.id === op.account)
  const machine = state.machines.find((m) => m.id === op.account)
  const label = describeAction(op.tool, undefined, state, op.op, op.account)
  const rawDetail =
    op.op && !label.toLowerCase().includes(op.op.replaceAll('_', ' ').toLowerCase())
      ? op.op
      : undefined
  const subtitle = [
    computer
      ? `Computer · ${sentence(computer.state)}`
      : connection
        ? 'Connected account'
        : machine
          ? 'Linked Machine'
          : 'In progress',
    rawDetail,
  ]
    .filter(Boolean)
    .join(' · ')
  const icon = computer ? (
    <Monitor size={15} aria-hidden />
  ) : machine ? (
    <Laptop size={15} aria-hidden />
  ) : connection ? (
    <Plug size={15} aria-hidden />
  ) : (
    <Wrench size={15} aria-hidden />
  )
  const body = (
    <>
      {icon}
      <span className="act-op-body">
        <strong>{label}</strong>
        <small>{subtitle}</small>
      </span>
    </>
  )
  if (computer)
    return (
      <button
        type="button"
        className="act-op act-op-action"
        onClick={() => open('computers', computer.id)}
      >
        {body}
        <ChevronRight size={14} aria-hidden />
      </button>
    )
  if (connection)
    return (
      <button type="button" className="act-op act-op-action" onClick={() => open('connections')}>
        {body}
        <ChevronRight size={14} aria-hidden />
      </button>
    )
  return <div className="act-op">{body}</div>
}

function Current({ run: r }: { run: Run }) {
  const { state, open } = useApp()
  const { send, busy, error } = useSubmit()
  const names = useNames()
  const [editing, edit] = useState(false)
  const redirect = useRef<HTMLButtonElement>(null)
  function closeRedirect() {
    edit(false)
    requestAnimationFrame(() => redirect.current?.focus())
  }
  const { rink, chatName, detail } = runContext(r, state)
  const chat = state.chats.find((item) => item.id === r.chat)
  const update = progress(r, state)
  const canManage = running(r) || r.state === 'failed'
  const saved = !canManage && !editing && loadDraft(draftKey(state.device, r.chat, r.id)).revision
  async function change(action: RunAction) {
    await send('runs/' + encodeURIComponent(r.id), { action })
  }
  return (
    <>
      <div className="act-bar act-navigation">
        <Back from={r.id} />
        <Source run={r} chat={r.chat} />
        {saved && (
          <Button variant="quiet" size="small" ref={redirect} onClick={() => edit(true)}>
            View draft
          </Button>
        )}
        {/* Controls stay in this bar, away from where the list rows were clicked. */}
        {canManage && (
          <RunTools
            run={r}
            busy={busy}
            change={change}
            editing={editing}
            redirect={redirect}
            onRedirect={() => edit(true)}
          >
            <ReviewTool run={r} go={(id) => open('activity', id)} />
          </RunTools>
        )}
      </div>
      <div className="act-bar act-who">
        <Mark rink={rink} size={19} decorative />
        <span
          className="act-who-label"
          title={[rink && rinkName(rink, state.rinks), detail].filter(Boolean).join(' · ')}
        >
          <strong>{rink && rinkName(rink, state.rinks)}</strong>
          {detail && <span> · {detail}</span>}
        </span>
        <Stamp value={r.updated} />
      </div>
      <h2>{runTitle(r, state)}</h2>
      <div className="act-now" data-state={r.state} role="status">
        {r.operations?.length ? (
          <div className="act-ops">
            {r.progress && r.progress !== runTitle(r, state) && <p>{r.progress}</p>}
            {r.operations.map((op, i) => (
              <OperationCard key={op.tool + ':' + (op.account ?? '') + ':' + i} op={op} />
            ))}
          </div>
        ) : (
          <p>{update === runTitle(r, state) ? verbs[workState(r, state)] : update}</p>
        )}
      </div>
      {editing && chat && rink && (
        <Composer
          chat={chat}
          rink={rink}
          correction={{ run: r, close: closeRedirect }}
          onSent={closeRedirect}
        />
      )}
      {error}
      {[
        ...state.decisions.filter((d) => d.run === r.id && !d.resolved),
        ...relatedQuestions(r, state),
      ].map((d) => (
        <DecisionControl compact key={d.id} decision={d} />
      ))}
      {r.result && r.kind !== 'check' && (
        <Fold name="Result">
          <div className="act-result">
            <Markdown body={names.text(r.result)} />
            {state.messages.some((m) => m.run === r.id && m.role === 'assistant') && (
              <Source
                run={r}
                chat={r.chat}
                result
                text={chatName ? `Open reply in ${chatName}` : 'Open reply in conversation'}
              />
            )}
          </div>
        </Fold>
      )}
    </>
  )
}

function Back({ from }: { from?: string }) {
  const { open } = useApp()
  return (
    <button
      type="button"
      className="act-link"
      data-act-back
      onClick={() => {
        if (from) focusNext(runSelector(from))
        open('activity')
      }}
    >
      <ArrowLeft size={14} aria-hidden />
      All activity
    </button>
  )
}
export function Activity({ id, rink }: { id?: string; rink?: string }) {
  const { state } = useApp()
  useRefocus()
  const run = state.runs.find((r) => r.id === id && (!rink || r.rink === rink))
  return (
    <div className="rk-activity" data-full-page={!rink || undefined} key={id}>
      {!id ? (
        <AllWork rink={rink} />
      ) : run ? (
        <>
          <Current run={run} />
          <Journal run={run}>
            <WorkTree run={run} />
          </Journal>
        </>
      ) : (
        <>
          <Back />
          <p className="act-empty">This work is unavailable.</p>
        </>
      )}
    </div>
  )
}
