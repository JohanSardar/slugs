import { rinkName } from '../profile/types.ts'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { harnessName, type Harness } from '../../../packages/contracts/harnesses.ts'
import { Button, IconButton } from '@ghoul/ui'
import { Activity, ArrowUpRight, Mail, MailOpen } from 'lucide-react'
import type { ChatSetup, Decision, Notice, Ref, Run } from '../../../packages/contracts/index.ts'
import { useApp } from '../client.ts'
import { ChatSetupAction } from '../accounts/ChatSetup.tsx'
import { usePlace } from '../workspaces/place.tsx'
import { Mark } from '../Mark.tsx'
import { Markdown } from '../rich/markdown.tsx'
import { SearchField } from '../SearchField.tsx'
import { FilterMenu } from './Filters.tsx'
import { DesktopAlerts } from './DesktopAlerts.tsx'
import { RinkReview } from './RinkReview.tsx'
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

const microsoftLabels: Record<string, string> = {
  name: 'New file',
  drive: 'Drive ID',
  folder: 'Folder ID',
  folderUrl: 'Folder URL',
  source: 'Library source',
}

function Action({ action }: { action: NonNullable<Decision['action']> }) {
  const { state } = useApp()
  const input = action.args as Record<string, unknown> | undefined
  const google = action.google as
    | {
        folder?: { id: string; name: string; driveId?: string }
        reply?: { messageId: string; threadId: string; subject: string | null }
      }
    | undefined
  const folder = google?.folder
  const reply = google?.reply
  const upload = action.upload as (Ref & { name: string; bytes: number; mime: string }) | undefined
  const remote = action.target === 'machine' || action.target === 'computer'
  const args = folder
    ? {
        'New file': input?.name,
        'Drive folder': folder.name,
        'Folder ID': folder.id,
        ...(folder.driveId && { 'Shared drive ID': folder.driveId }),
        source: input?.source,
      }
    : reply
      ? {
          To: input?.to,
          Subject: reply.subject || '(No subject)',
          'Reply to message': reply.messageId,
          'Gmail thread': reply.threadId,
          Body: input?.body,
          ...(input?.attachments !== undefined && { attachments: input.attachments }),
        }
      : input
  const source = args?.source as Record<string, unknown> | undefined
  const dav =
    action.tool === 'webdav_upload' &&
    state.connections.find((c) => c.id === action.account && c.kind === 'webdav')
  const graph =
    action.tool === 'graph_upload' &&
    state.connections.find((c) => c.id === action.account && c.kind === 'microsoft')
  const file = (folder || dav || graph || (remote && args?.op === 'export')) &&
    typeof source?.file === 'string' &&
    typeof source.version === 'number' && { file: source.file, version: source.version }
  const attachments = action.attachments as
    (Ref & { name: string; bytes: number; mime: string; libraryMime?: string })[] | undefined
  const targetLabel = typeof action.label === 'string' ? action.label : ''
  const toolName = folder
    ? 'New Google Drive file'
    : reply
      ? 'Reply in Gmail'
      : typeof action.tool === 'string'
        ? action.tool
        : ''
  const external = action.harness as { cli: Harness; prompt: string; previous?: string } | undefined
  const summary = external
    ? harnessName[external.cli] + ' · ' + targetLabel
    : toolName && remote
      ? describeAction(
          'computer',
          undefined,
          state,
          toolName,
          typeof action.account === 'string' ? action.account : undefined,
        )
      : [targetLabel, toolName && toolName.replaceAll('_', ' ')].filter(Boolean).join(' · ')
  return (
    <>
      {summary && (
        <p className="act-action-target">
          {graph ? 'Create a new file. Existing files will stay unchanged.' : summary}
        </p>
      )}
      {folder && (
        <p className="act-note">
          The new copy inherits folder access. Your organization’s sharing settings may also apply.
        </p>
      )}
      {dav && (
        <p className="act-note">
          {args?.etag ? 'Replace a file in ' : 'Create a file in '}
          {dav.url}
        </p>
      )}
      {external ? (
        <>
          <p className="act-note">
            This assistant can use the Computer’s files, tools and signed-in accounts.
          </p>
          {external.previous ? (
            <>
              <dl className="act-args">
                <dt>Request on the selected receipt</dt>
                <dd className="act-prompt" dir="auto">
                  {external.previous}
                </dd>
              </dl>
              <dl className="act-args">
                <dt>Send this follow-up</dt>
                <dd className="act-prompt" dir="auto">
                  {external.prompt}
                </dd>
              </dl>
            </>
          ) : (
            <p className="act-prompt" dir="auto">
              {external.prompt}
            </p>
          )}
        </>
      ) : (
        args &&
        Object.keys(args).length > 0 && (
          <dl className="act-args">
            {Object.entries(args)
              .filter(([name, value]) => !(remote && name === 'op' && value === toolName))
              .map(([name, value]) => (
                <div key={name}>
                  <dt>
                    {graph
                      ? microsoftLabels[name]
                      : folder && name === 'source'
                        ? 'Library source'
                        : dav && name === 'etag'
                          ? 'ETag'
                          : name.replaceAll('_', ' ')}
                  </dt>
                  <dd dir="auto">
                    {file && name === 'source' ? (
                      <>
                        <FileVersion value={file} name={upload?.name} context="action" />
                        {upload && (
                          <p className="act-note">
                            {upload.bytes.toLocaleString()} {upload.bytes === 1 ? 'byte' : 'bytes'}{' '}
                            · {upload.mime}
                          </p>
                        )}
                      </>
                    ) : name === 'attachments' && attachments ? (
                      attachments.map((item, index) => (
                        <div key={index}>
                          <FileVersion value={item} name={item.name} context="action" />
                          <p className="act-note">
                            {item.bytes.toLocaleString()} {item.bytes === 1 ? 'byte' : 'bytes'} ·{' '}
                            {item.libraryMime
                              ? `${item.libraryMime} → ${item.mime} in email`
                              : item.mime}
                          </p>
                        </div>
                      ))
                    ) : typeof value === 'string' ? (
                      value
                    ) : value && typeof value === 'object' ? (
                      <pre>{JSON.stringify(value, null, 2)}</pre>
                    ) : (
                      String(value)
                    )}
                  </dd>
                </div>
              ))}
          </dl>
        )
      )}
      <Fold name="Exact action">
        <pre>{JSON.stringify(action, null, 2)}</pre>
      </Fold>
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
  const { instanceOwner } = usePlace()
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
    const ok = await send('decisions/' + encodeURIComponent(d.id), { answer: value })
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
      {approval && d.action?.target === 'rink' ? (
        <RinkReview decision={d} label={label} />
      ) : (
        <>
          {!heading && (
            <p className="act-question" id={label} dir="auto">
              {d.question}
            </p>
          )}
          {approval &&
            (d.action ? (
              <Action action={d.action} />
            ) : (
              <p role="alert">Action details unavailable.</p>
            ))}
        </>
      )}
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
        </div>
      ) : run && !manual && instanceOwner && d.action?.target === 'setup' ? (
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
  const { rink, chatName } = runContext(run, state)
  const work =
    (run.kind !== 'chat' || run.parent) &&
    run.title &&
    run.title !== chatName &&
    run.title !== rink?.name
      ? run.title
      : ''
  // Name the asking work before its conversation so narrow panels keep it.
  const label = [rink && rinkName(rink, state.rinks), work, chatName].filter(Boolean).join(' · ')
  // In its own conversation the mark already names the Rink and the conversation is open.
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
        <Mark rink={rink} size={17} decorative />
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
  const rinkId = run?.rink ?? (chat?.members.length === 1 ? chat.members[0] : undefined)
  const rink = rinkId ? state.rinks.find((r) => r.id === rinkId) : undefined
  const chatName = chatLabel(n.chat, rinkId, state)
  const sourceLabel = [rink && rinkName(rink, state.rinks), chatName].filter(Boolean).join(' · ')
  const label = n.seen ? 'Mark unread' : 'Mark read'
  const showTitle =
    !!n.title && n.title !== chatName && n.title !== sourceLabel && n.title !== rink?.name
  return (
    <article className="act-notice" data-unread={!n.seen || undefined}>
      <div className="act-bar act-notice-head">
        {rink && <Mark rink={rink} size={16} decorative />}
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
