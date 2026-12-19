import { slugName } from '../profile/types.ts'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton } from '@ghoul/ui'
import { Activity, ArrowUpRight, LoaderCircle, Mail, MailOpen } from 'lucide-react'
import type { ChatSetup, Decision, Notice, Run } from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { ChatSetupAction } from '../accounts/ChatSetup.tsx'
import { Mark } from '../Mark.tsx'
import { Markdown } from '../rich/markdown.tsx'
import { SearchField } from '../SearchField.tsx'
import { FilterMenu } from './Filters.tsx'
import { DesktopAlerts } from './DesktopAlerts.tsx'
import {
  chatLabel,
  describeAction,
  describeState,
  FileVersion,
  Fold,
  Reply,
  runContext,
  Source,
  Stamp,
  useSubmit,
} from './shared.tsx'

// Field names and values in plain words. The approval shows what will be sent, never code.
function words(key: string) {
  const text = key
    .replace(/[-_.]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function Value({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') return <>None</>
  if (typeof value === 'boolean') return <>{value ? 'Yes' : 'No'}</>
  if (typeof value !== 'object') return <>{String(value)}</>
  if (Array.isArray(value))
    return value.every((item) => item === null || typeof item !== 'object') ? (
      <>{value.join(', ')}</>
    ) : (
      <ul>
        {value.map((item, index) => (
          <li key={index}>
            <Value value={item} />
          </li>
        ))}
      </ul>
    )
  return (
    <dl className="act-args">
      {Object.entries(value).map(([name, item]) => (
        <div key={name}>
          <dt>{words(name)}</dt>
          <dd dir="auto">
            <Value value={item} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

type Edits = Record<string, string>

function Action({
  action,
  edits,
  edit,
}: {
  action: NonNullable<Decision['action']>
  /** The owner's changes to text fields of an open connected-app action. */
  edits?: Edits
  edit?: (name: string, value: string) => void
}) {
  const { state } = useApp()
  const args = action.args as Record<string, unknown> | undefined
  const remote = action.target === 'machine' || action.target === 'computer'
  const toolName = typeof action.tool === 'string' ? action.tool : ''
  const source = args?.source as Record<string, unknown> | undefined
  const file = remote &&
    args?.op === 'export' &&
    typeof source?.file === 'string' &&
    typeof source.version === 'number' && { file: source.file, version: source.version }
  const summary =
    toolName && remote
      ? describeAction(
          'computer',
          undefined,
          state,
          toolName,
          typeof action.account === 'string' ? action.account : undefined,
        )
      : undefined
  const fields = Array.isArray(action.fields) ? (action.fields as string[]) : []
  const rank = (name: string) => {
    const at = fields.indexOf(name)
    return at < 0 ? fields.length : at
  }
  const entries = Object.entries(args ?? {})
    .filter(([name, value]) => !(remote && name === 'op' && value === toolName))
    .sort(([a], [b]) => rank(a) - rank(b))
  // An id names a record for the app, not for a person. It stays reachable under Details.
  const opaque = ([name]: [string, unknown]) => / ids?$/.test(' ' + words(name).toLowerCase())
  const field = ([name, value]: [string, unknown]) => (
    <div key={name}>
      <dt>{words(name)}</dt>
      <dd dir="auto">
        {file && name === 'source' ? (
          <FileVersion value={file} context="action" />
        ) : edit && typeof value === 'string' && !opaque([name, value]) ? (
          <textarea
            className="rk-text act-edit"
            aria-label={words(name)}
            rows={1}
            value={edits?.[name] ?? value}
            onChange={(event) => edit(name, event.target.value)}
          />
        ) : (
          <Value value={value} />
        )}
      </dd>
    </div>
  )
  const details = entries.filter(opaque)
  return (
    <>
      {summary && <p className="act-action-target">{summary}</p>}
      {entries.length > details.length && (
        <dl className="act-args">{entries.filter((e) => !opaque(e)).map(field)}</dl>
      )}
      {details.length > 0 && (
        <Fold name="Details">
          <dl className="act-args">{details.map(field)}</dl>
        </Fold>
      )}
    </>
  )
}

type RequestProps = { decision: Decision; compact?: boolean; heading?: string; inChat?: boolean }

function Request({ decision: d, compact, heading, inChat }: RequestProps) {
  const { state, toast } = useApp()
  const { send, busy, error } = useSubmit()
  const run = state.runs.find((r) => r.id === d.run)
  const earlier =
    !d.resolved &&
    state.decisions.filter(
      (prior) => prior.run === d.run && prior.revision === d.revision && prior.outcomeError,
    )
  const label = useId()
  const approval = d.kind === 'approval'
  const [manual, setManual] = useState(false)
  const [edits, setEdits] = useState<Edits>({})
  // The owner can rewrite text before a connected app receives it, like a draft.
  const editable =
    approval && !d.resolved && !!d.action && (!d.action.target || d.action.target === 'connector')
  const answer =
    d.answer === 'superseded' &&
    (approval || run?.revision !== d.revision || run.state === 'stopped')
      ? 'Superseded'
      : approval
        ? d.answer === 'approve'
          ? d.outcome && d.outcome !== 'approved'
            ? 'Approved · ' + describeState(d.outcome)
            : 'Approved'
          : 'Declined'
        : d.answer
  async function respond(value: string) {
    const changed = value === 'approve' && Object.keys(edits).length > 0
    const ok = await send(
      'decisions/' + encodeURIComponent(d.id),
      changed ? { answer: value, args: edits } : { answer: value },
    )
    if (ok)
      toast(
        approval ? (value === 'approve' ? 'Approval recorded' : 'Declined') : 'Answer sent',
        heading ? d.id : undefined,
      )
    return ok
  }
  return (
    <div
      className="rk-decision"
      data-compact={compact || undefined}
      role="group"
      aria-labelledby={heading ?? label}
      aria-busy={busy}
    >
      {!compact && run && <Origin run={run} date={d.created} inChat={inChat} />}
      {earlier &&
        earlier.map((p) => (
          <div key={p.id} className="act-failure">
            <strong>Earlier action failed</strong>
            <p>{p.outcomeError}</p>
          </div>
        ))}
      {!heading && (
        <p className="act-question" id={label} dir="auto">
          {d.question}
        </p>
      )}
      {approval &&
        (d.action ? (
          <Action
            action={d.action}
            edits={edits}
            edit={
              editable
                ? (name, value) => setEdits((prior) => ({ ...prior, [name]: value }))
                : undefined
            }
          />
        ) : (
          <p role="alert">Action details unavailable.</p>
        ))}
      {d.resolved ? (
        <>
          <p className="act-answer">{answer}</p>
          {d.outcomeError && <p className="act-failure">{d.outcomeError}</p>}
        </>
      ) : run?.state === 'queued' ? (
        <p role="status">Queued to resume</p>
      ) : run?.state === 'paused' || run?.state === 'failed' ? (
        <Button
          size="small"
          variant="quiet"
          disabled={busy}
          onClick={() =>
            send('runs/' + encodeURIComponent(d.run), {
              action: run.state === 'paused' ? 'resume' : 'retry',
            })
          }
        >
          {run.state === 'paused' ? 'Resume to respond' : 'Retry to respond'}
        </Button>
      ) : approval ? (
        <div className="act-answers">
          <Button size="small" disabled={busy || !d.action} onClick={() => respond('approve')}>
            Approve
          </Button>
          <Button size="small" variant="quiet" disabled={busy} onClick={() => respond('decline')}>
            Decline
          </Button>
          {busy && (
            <LoaderCircle
              className="rk-pending"
              size={15}
              role="status"
              aria-label="Submitting decision"
            />
          )}
        </div>
      ) : run && !manual && d.action?.target === 'setup' ? (
        <ChatSetupAction
          decision={d}
          run={run}
          setup={d.action as ChatSetup}
          reply={() => setManual(true)}
        />
      ) : (
        <Reply
          question={d.id}
          label="Answer"
          placeholder="Your answer"
          busy={busy}
          send={respond}
        />
      )}
      {error}
    </div>
  )
}

export function DecisionControl(props: RequestProps) {
  return <Request key={props.decision.id} {...props} />
}

function Origin({ run, date, inChat }: { run: Run; date: string; inChat?: boolean }) {
  const { state, open } = useApp()
  const { slug, chatName } = runContext(run, state)
  const work =
    (run.kind !== 'chat' || run.parent) &&
    run.title &&
    run.title !== chatName &&
    run.title !== slug?.name
      ? run.title
      : ''
  // Name the asking work before its conversation so narrow panels keep it.
  const label = [slug && slugName(slug, state.slugs), work, chatName].filter(Boolean).join(' · ')
  // In its own conversation the mark already names the Slug and the conversation is open.
  const shown = inChat ? work : label
  return (
    <div className="act-bar act-origin">
      <button
        type="button"
        className="act-link"
        onClick={() => open('activity', run.id)}
        title={label}
        aria-label={shown === label ? undefined : label}
      >
        <Mark slug={slug} size={17} decorative />
        {shown && <span className="act-origin-label">{shown}</span>}
        <ArrowUpRight size={13} aria-hidden />
      </button>
      <Stamp value={date} />
      <Source run={run} chat={run.chat} />
    </div>
  )
}

/** A notice as it would read in chat. A long one opens as a preview. */
function NoticeBody({ body }: { body: string }) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => {
      const full = el.firstElementChild!.scrollHeight
      const limit = parseFloat(getComputedStyle(el).getPropertyValue('--act-preview'))
      // A toggle that reveals less than a line is worse than the line itself.
      setLong(full > limit + 24)
      setHeight(full)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el.firstElementChild!)
    return () => observer.disconnect()
  }, [body])
  return (
    <>
      <div
        ref={box}
        id={id}
        className="act-preview"
        data-clamped={(long && !open) || undefined}
        style={long ? { maxHeight: open ? height : undefined } : { maxHeight: 'none' }}
        // Tabbing to a link below the fold shows it.
        onFocus={(event) => {
          if (!long || open) return
          const edge = event.currentTarget.getBoundingClientRect().bottom
          if (event.target.getBoundingClientRect().bottom > edge) setOpen(true)
        }}
      >
        <Markdown body={body} />
      </div>
      {long && (
        <button
          type="button"
          className="act-link act-more"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  )
}

function NoticeRow({ notice: n }: { notice: Notice }) {
  const { state, open } = useApp()
  const { busy, send, error } = useSubmit()
  const run = state.runs.find((r) => r.id === n.run)
  const chat = state.chats.find((c) => c.id === n.chat)
  const slugId = run?.slug ?? (chat?.members.length === 1 ? chat.members[0] : undefined)
  const slug = slugId ? state.slugs.find((r) => r.id === slugId) : undefined
  const chatName = chatLabel(n.chat, slugId, state)
  const sourceLabel = [slug && slugName(slug, state.slugs), chatName].filter(Boolean).join(' · ')
  const label = n.seen ? 'Mark unread' : 'Mark read'
  const showTitle =
    !!n.title && n.title !== chatName && n.title !== sourceLabel && n.title !== slug?.name
  return (
    <article className="act-notice" data-unread={!n.seen || undefined}>
      <div className="act-bar act-notice-head">
        {slug && <Mark slug={slug} size={16} decorative />}
        <span className="act-notice-meta" title={sourceLabel || undefined}>
          {sourceLabel && <span className="act-notice-source">{sourceLabel}</span>}
          <Stamp value={n.created} />
          {!n.seen && <span className="act-unread">Unread</span>}
        </span>
        <div className="act-notice-actions">
          {run && (
            <IconButton
              label="Inspect activity"
              title="Inspect activity"
              size="small"
              variant="quiet"
              onClick={() => open('activity', run.id)}
            >
              <Activity size={15} />
            </IconButton>
          )}
          <Source run={run} chat={n.chat} result before={n.created} />
          <IconButton
            size="small"
            variant="quiet"
            label={label}
            title={label}
            disabled={busy}
            onClick={() => send('notices/read', { ids: [n.id], seen: !n.seen })}
          >
            {n.seen ? <Mail size={15} /> : <MailOpen size={15} />}
          </IconButton>
        </div>
      </div>
      {showTitle && <strong>{n.title}</strong>}
      <NoticeBody body={n.body} />
      {error}
    </article>
  )
}

export function Needs() {
  const { state } = useApp()
  const { busy, error, send } = useSubmit()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const term = query.trim().toLocaleLowerCase()
  const pending = state.decisions.filter((d) => {
    if (d.resolved || (kind && d.kind !== kind)) return false
    if (!term) return true
    const run = state.runs.find((r) => r.id === d.run)
    return [d.question, run?.title, run && runContext(run, state).summary]
      .join(' ')
      .toLocaleLowerCase()
      .includes(term)
  })
  const ids = state.notices.filter((n) => !n.seen).map((n) => n.id)
  return (
    <div className="rk-activity" data-full-page>
      <div className="act-filters">
        <SearchField label="Search requests" value={query} onChange={setQuery} />
        <FilterMenu
          label="Request type"
          value={kind}
          change={setKind}
          options={[
            ['', 'All requests'],
            ['answer', 'Questions'],
            ['approval', 'Approvals'],
          ]}
        />
      </div>
      {pending.length > 0 ? (
        <section className="act-section" aria-label="Needs your input">
          <h3>
            Needs your input <span>{pending.length}</span>
          </h3>
          {pending.map((d) => (
            <article key={d.id} className="act-pending">
              <DecisionControl decision={d} />
            </article>
          ))}
        </section>
      ) : (
        <p className="act-empty" role="status">
          {term || kind ? 'No matching requests.' : 'Nothing needs your attention.'}
        </p>
      )}
      <DesktopAlerts />
      <Fold
        name={
          <>
            Notice history
            {ids.length > 0 && <span className="act-unread">{ids.length} unread</span>}
          </>
        }
      >
        {ids.length > 0 && (
          <div className="act-notice-toolbar">
            <Button
              size="small"
              variant="quiet"
              disabled={busy}
              onClick={() => send('notices/read', { ids, seen: true })}
            >
              Mark all read
            </Button>
          </div>
        )}
        {error}
        {state.notices.length === 0 && <p className="act-empty">No notices yet.</p>}
        {state.notices.map((n) => (
          <NoticeRow notice={n} key={n.id} />
        ))}
      </Fold>
    </div>
  )
}
