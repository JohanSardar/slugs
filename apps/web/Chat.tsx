import { rinkName } from './profile/types.ts'
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { IconButton } from '@ghoul/ui'
import {
  ArrowDown,
  ArrowUpRight,
  ChevronRight,
  CircleAlert,
  Files,
  GitBranch,
  Pause,
  Play,
  UsersRound,
} from 'lucide-react'
import type { Chat, InstanceState, Rink, Run } from '../../packages/contracts/index.ts'
import { journal, type Exchange } from '../../packages/contracts/journal.ts'
import { Halftone } from './Halftone.tsx'
import { Composer } from './Composer.tsx'
import { Answer, Author, Entry, isDeleted, MessageTime, Parts } from './Message.tsx'
import { DecisionControl } from './activity/index.tsx'
import { activeStep } from './activity/actions.ts'
import { Mark, Identity } from './Mark.tsx'
import { CiteTopic, type CiteDestination, type Placement } from './Parallel.tsx'
import { post, describe, useApp, WorkspaceContext } from './client.ts'
import { currentWork, progress, running, usePartial, workState } from './instance.ts'
import type { ComposerPort } from './editor.ts'
import { Crew, inBackground, LiveText, liveLine } from './Runs.tsx'
import './chat.css'

type Props = {
  chat: Chat
  port: RefObject<ComposerPort | null>
  side: (id: string) => void
  focus: () => void
  jump?: { chat: string; message: string }
  parallel?: Placement
  citeTo?: CiteDestination
}
const named = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
function DayStamp({ date }: { date: Date }) {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const ago = Math.round((start(new Date()) - start(date)) / 86_400_000)
  const label =
    ago < 2
      ? named.format(-ago, 'day').replace(/^./, (c) => c.toLocaleUpperCase())
      : date.toLocaleDateString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
        })
  return (
    <p className="rk-day">
      <time dateTime={date.toISOString()} title={date.toLocaleString()}>
        {label} {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
      </time>
    </p>
  )
}

function Question({
  entry,
  group,
  run,
  port,
}: {
  entry: Exchange
  group: boolean
  run: Run
  port: Props['port']
}) {
  const label = useId()
  const submitted = useRef(false)
  const { state, answerStatus } = useApp()
  const { decision: d, owner, at } = entry
  const rink = state.rinks.find((r) => r.id === run.rink)
  const text = (
    <div dir="auto" id={label} className="rk-plain">
      {owner ? d.answer : d.question}
    </div>
  )
  // The composer reattaches its imperative handle during this commit.
  useEffect(() => {
    if (d.resolved && submitted.current && document.activeElement === document.body)
      port.current?.focus()
  }, [d.resolved, port])
  return (
    <article
      onSubmitCapture={() => {
        submitted.current = true
      }}
      className={'rk-message ' + (owner ? 'user' : 'assistant')}
      data-question={d.id}
    >
      <div className="rk-turn">
        <header>
          {owner ? (
            <>
              {group && rink && (
                <span>
                  To <bdi>{rinkName(rink, state.rinks)}</bdi>
                </span>
              )}
              {answerStatus?.id === d.id && answerStatus.content}
            </>
          ) : (
            <>
              {rink && <Author rink={rink} />}
              {(run.parent || run.kind !== 'chat') && <span dir="auto">{run.title}</span>}
            </>
          )}
        </header>
        {group ? <div className="rk-bubble">{text}</div> : text}
        {!d.resolved && <DecisionControl compact decision={d} heading={label} />}
        {d.answerSource === 'setup' && (
          <small className="rk-muted" role="status">
            {d.answer}
          </small>
        )}
      </div>
      {owner && (
        <div className="rk-foot">
          <div className="rk-msg-actions">
            <MessageTime at={at} />
          </div>
        </div>
      )}
    </article>
  )
}

/** The open call, unless the Rink gave its own update or the line already names the account. */
const liveStep = (run: Run, state: InstanceState) =>
  (run.state === 'running' && !run.routing && !run.progress && activeStep(run)) ||
  liveLine(run, state)

function Live({
  run,
  rink,
  port,
  topic,
}: {
  run: Run
  rink: Rink
  port: Props['port']
  topic?: boolean
}) {
  const { state, open, active, refresh, toast } = useApp()
  const paused = run.state === 'paused'
  const change = paused ? 'Resume' : 'Pause'
  const status = workState(run, state)
  const group = active.kind === 'group' || active.members.length > 1
  const step = liveStep(run, state) ?? run.title
  const label =
    (active.members.length > 1 && !run.routing ? rinkName(rink, state.rinks) + ' · ' : '') + step
  const partial = usePartial(run)
  const writing = !!partial
  const progressLine = (
    <div className="rk-live-step">
      <button
        type="button"
        className="rk-progress"
        title={label}
        onClick={() =>
          run.routing ? open('activity', run.id) : open('rink', rink.id + '/activity/' + run.id)
        }
      >
        {run.routing ? (
          <UsersRound size={16} />
        ) : (
          !writing && (
            <Mark rink={rink} working={['running', 'checking'].includes(status)} size={26} />
          )
        )}
        <span role="status">
          <LiveText
            key={step}
            text={step}
            live={['running', 'checking', 'queued'].includes(status)}
          />
        </span>
        <ChevronRight size={13} aria-hidden />
      </button>
      {topic && (paused || run.state === 'running' || run.state === 'queued') && (
        <IconButton
          size="small"
          variant="quiet"
          label={change + ' ' + active.title}
          title={change}
          onClick={() => {
            void post('runs/' + run.id, { action: paused ? 'resume' : 'pause' })
              .then(refresh)
              .catch((e) => toast(describe(e)))
          }}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </IconButton>
      )}
    </div>
  )
  if (writing) {
    const worked = !group && !!run.lookups?.length
    const answer = <Answer body={partial} />
    const parts = <Parts parts={run.pendingParts ?? []} port={port} />
    return (
      <div className="rk-message assistant" data-run={run.id}>
        <div className="rk-turn">
          <header>
            {!run.routing && <Author rink={rink} />}
            {worked && progressLine}
          </header>
          {group ? <div className="rk-bubble">{answer}</div> : answer}
          {group && parts}
        </div>
        {!group && parts}
        {!worked && <div className="rk-foot">{progressLine}</div>}
      </div>
    )
  }
  return (
    <div
      className="rk-live"
      data-face={run.routing ? undefined : rink.mark % 5}
      data-routing={run.routing || undefined}
    >
      {progressLine}
      <Parts parts={run.pendingParts ?? []} port={port} />
    </div>
  )
}

// Track a character near the leading edge of the first visible line. A message
// can be taller than the viewport and wrap very differently in a narrower pane.
function readingPosition(log: HTMLElement, journal: HTMLElement) {
  const { top } = log.getBoundingClientRect()
  if (log.scrollTop === 0) return
  const { left, width } = journal.getBoundingClientRect()
  const y = top + parseFloat(getComputedStyle(journal).fontSize)
  // Sample inside the text column, clear of the speaker's mark.
  const x = left + parseFloat(getComputedStyle(journal).getPropertyValue('--speaker'))
  const caret = document.caretPositionFromPoint?.(x, y)
  const range = caret ? new Range() : document.caretRangeFromPoint?.(x, y)
  if (caret && range) range.setStart(caret.offsetNode, caret.offset)
  if (range && range.startContainer instanceof Text && journal.contains(range.startContainer)) {
    const text = range.startContainer
    const offset = range.startOffset
    // A live Range resets to offset zero when React appends streamed text.
    // Rebuild it from the saved character, using its box to disambiguate wraps.
    function measure() {
      if (!text.isConnected || offset >= text.length) return
      const line = new Range()
      line.setStart(text, offset)
      line.setEnd(text, offset + 1)
      return line.getClientRects()[0]
    }
    const rect = measure()
    if (rect) return { measure, inset: rect.top - top, node: text }
  }
  const item = document.elementFromPoint(left + width / 2, y)
  if (item && item !== journal && journal.contains(item))
    return {
      node: item,
      measure: () => item.getClientRects()[0],
      inset: item.getBoundingClientRect().top - top,
    }
}

// Panes remount when changing chats or moving between split and tabs. Keep
// only coordinates, never an old DOM, message text or composer selection.
type Bookmark = { top: number; message?: string; inset?: number }
const positions = new Map<string, Bookmark | 'latest'>()

function atBottom(log: HTMLElement) {
  return log.scrollHeight - log.clientHeight - log.scrollTop <= 2
}

export function ChatPane({ chat, port, side, jump, focus, parallel, citeTo }: Props) {
  const app = useApp()
  const { state, open, goChat } = app
  const members = chat.members.map((id) => state.rinks.find((r) => r.id === id)!).filter(Boolean)
  const rink = members[0]
  const scroller = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null)
  const positionKey = state.device + ':' + chat.id
  const opening = useRef(true)
  const following = useRef(true)
  const anchor = useRef<HTMLElement | null>(null)
  const aligned = useRef(0)
  const size = useRef('')
  const reading = useRef<ReturnType<typeof readingPosition>>(undefined)
  const [away, setAway] = useState(false)
  const [drop, showDrop] = useState(false)
  const pane = useRef<HTMLElement>(null),
    dock = useRef<HTMLDivElement>(null)
  // A jump to the latest reply glides there. Its scroll events are not the reader's.
  const gliding = useRef(false),
    glide = useRef(0)
  const messages = state.messages.filter((m) => m.chat === chat.id)
  const runs = state.runs.filter((r) => r.chat === chat.id)
  const ongoing = currentWork(runs)
  // Messages that arrive while the conversation is open rise in. History stays still, and
  // so does a reply that takes the place of its own live row: it is already on screen.
  const known = useRef<Set<string>>(null)
  const live = useRef(new Set<string>())
  useLayoutEffect(() => {
    const shown = live.current
    live.current = new Set([...shown, ...ongoing.map((r) => r.id)])
    if (!known.current) {
      known.current = new Set(messages.map((m) => m.id))
      return
    }
    for (const { id, run, role } of messages) {
      if (known.current.has(id)) continue
      known.current.add(id)
      if (role === 'assistant' && run && shown.has(run)) continue
      content.current
        ?.querySelector(`[data-message="${CSS.escape(id)}"]`)
        ?.setAttribute('data-enter', '')
    }
  })
  // Threads put the route back on the copied message. Branches and
  // conversations without that copy still need a separate source link.
  const origin =
    chat.origin && !messages.some((m) => m.role === 'event' && m.reply === chat.origin)
      ? state.messages.find((m) => m.id === chat.origin)
      : undefined
  const jobs = new Map(runs.map((r) => [r.id, r]))
  const decisions = state.decisions.filter(
    (d) => !d.resolved && ongoing.some((r) => r.id === d.run),
  )
  const questions = state.decisions.filter(
    (d) => d.kind === 'answer' && jobs.has(d.run) && (d.answerSource || decisions.includes(d)),
  )
  const asked = new Set(questions.map((d) => d.run))
  const group = members.length > 1 || chat.kind === 'group'
  const lastAnswer = citeTo && messages.findLast((m) => m.role === 'assistant')
  const topic = !!citeTo || parallel === 'split'
  const background =
    !group &&
    !topic &&
    !ongoing.length &&
    messages.length &&
    !chat.temporary &&
    ['chat', 'main'].includes(chat.kind)
      ? state.runs.filter(
          (r) =>
            r.rink === rink.id &&
            r.chat !== chat.id &&
            running(r) &&
            !r.parent &&
            state.chats.some(
              (c) =>
                c.id === r.chat &&
                !c.temporary &&
                c.members.length === 1 &&
                ['chat', 'main'].includes(c.kind),
            ),
        )
      : []
  const status = [
    background.length === 1 && liveStep(background[0], state),
    new Intl.ListFormat(undefined, { style: 'long' }).format(
      background.map((r) => state.chats.find((c) => c.id === r.chat)?.title ?? r.title),
    ),
  ]
    .filter(Boolean)
    .join(' · ')
  // An answer keeps the slot it took when its speaker first had something to show.
  const byRun = new Map(
    messages.filter((m) => m.run && m.role === 'assistant').map((m) => [m.run, m]),
  )
  const roots = new Map<string, Run[]>()
  const placed = new Set<string>()
  const answered = new Set<string>()
  const origins = new Set(messages.map((m) => m.id))
  for (const run of runs) {
    if (run.kind !== 'chat' || run.parent || !run.origin || !origins.has(run.origin)) continue
    if ((!group || asked.has(run.id)) && run.state !== 'failed') continue
    if (run.state === 'stopped' && !byRun.has(run.id)) continue
    const siblings = roots.get(run.origin) ?? []
    siblings.push(run)
    roots.set(run.origin, siblings)
    placed.add(run.id)
    const answer = byRun.get(run.id)
    if (answer) answered.add(answer.id)
  }
  if (group)
    for (const siblings of roots.values()) {
      siblings.sort((a, b) => {
        if (a.firstOutput && b.firstOutput)
          return Number(BigInt(a.firstOutput) - BigInt(b.firstOutput))
        return (
          Number(!!(b.firstOutput || b.partial || byRun.has(b.id))) -
          Number(!!(a.firstOutput || a.partial || byRun.has(a.id)))
        )
      })
    }
  function workRow(r: Run) {
    const member = members.find((member) => member.id === r.rink)
    const message = byRun.get(r.id)
    if (message)
      return (
        <Fragment key={r.id}>
          <Entry chat={chat} message={message} port={port} side={side} />
          {citeTo && message === lastAnswer && <CiteTopic to={citeTo} message={message} />}
        </Fragment>
      )
    if (r.state === 'failed')
      return (
        <button
          key={r.id}
          type="button"
          className="rk-problem"
          onClick={() => open('activity', r.id)}
        >
          {group && member && !r.routing && <Identity rink={member} />}
          <span role="alert">
            <CircleAlert size={15} aria-hidden />
            {progress(r, state)}
          </span>
          <span>
            View activity <ChevronRight size={14} aria-hidden />
          </span>
        </button>
      )
    const requests = decisions.filter((d) => d.run === r.id && d.kind === 'approval')
    if (requests.length)
      return requests.map((d) => <DecisionControl key={d.id} decision={d} inChat />)
    return (
      member && running(r) && <Live key={r.id} rink={member} run={r} port={port} topic={topic} />
    )
  }
  // The first message of each day says when it was. Every message has its own time on hover.
  let day = ''
  function dayOf(at: string) {
    const date = new Date(at)
    if (date.toDateString() === day) return
    day = date.toDateString()
    return <DayStamp date={date} />
  }
  const empty = !messages.length && !questions.length && !ongoing.length
  function remember(log: HTMLElement) {
    aligned.current = log.scrollTop
    following.current = atBottom(log)
    reading.current = following.current ? undefined : readingPosition(log, content.current!)
    setAway(!following.current)
  }
  function latest() {
    const log = scroller.current
    if (
      !log ||
      !log.closest('[data-motion="on"]') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return bottom()
    reading.current = undefined
    anchor.current = null
    following.current = true
    gliding.current = true
    setAway(false)
    log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' })
    // Stop treating scrolls as the glide once it has had time to land.
    clearTimeout(glide.current)
    glide.current = window.setTimeout(() => {
      if (!gliding.current) return
      gliding.current = false
      if (scroller.current) remember(scroller.current)
    }, 900)
  }
  function interrupt() {
    if (!gliding.current) return
    gliding.current = false
    clearTimeout(glide.current)
  }
  function bottom() {
    reading.current = undefined
    anchor.current = null
    following.current = true
    setAway(false)
    const log = scroller.current
    if (log) {
      log.scrollTop = log.scrollHeight
      aligned.current = log.scrollTop
    }
  }
  useLayoutEffect(() => {
    const log = scroller.current!
    const journal = content.current!
    return () => {
      if (opening.current) return
      if (following.current) {
        positions.set(positionKey, 'latest')
        return
      }
      const node = anchor.current ?? reading.current?.node
      const item = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(
        '[data-message]',
      )
      const bookmark: Bookmark = { top: aligned.current }
      if (item && log.clientWidth && journal.contains(item)) {
        bookmark.message = item.dataset.message
        bookmark.inset = item.getBoundingClientRect().top - log.getBoundingClientRect().top
      }
      positions.set(positionKey, bookmark)
    }
  }, [positionKey])
  const link =
    jump?.chat === chat.id && messages.some((m) => m.id === jump.message) ? jump : undefined
  useLayoutEffect(() => {
    const node =
      link &&
      content.current?.querySelector<HTMLElement>(
        '[data-message="' + CSS.escape(link.message) + '"]',
      )
    anchor.current = node ?? null
    if (!node) return
    reading.current = undefined
    opening.current = following.current = false
    node.focus({ preventScroll: true })
    if (node.closest('[data-motion="on"]'))
      node.animate([{ backgroundColor: 'var(--selected)' }, { backgroundColor: 'transparent' }], {
        duration: 1050,
      })
  }, [link])
  // Messages scroll behind the composer. The log reserves the composer's height at
  // its end so the latest line still rests just above it.
  useLayoutEffect(() => {
    const root = pane.current!,
      area = dock.current!
    const measure = () => root.style.setProperty('--compose-height', area.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(area)
    return () => {
      observer.disconnect()
      clearTimeout(glide.current)
    }
  }, [])
  useLayoutEffect(() => {
    const log = scroller.current!
    const contentNode = content.current!
    function align() {
      if (!log.clientWidth || !log.clientHeight) return
      size.current = log.clientWidth + 'x' + log.clientHeight
      // A photo above a linked message can be decoded after the jump. Keep
      // that message in view until the reader scrolls or goes to the end.
      if (anchor.current) {
        const rect = anchor.current.getBoundingClientRect()
        const space = log.clientHeight - (dock.current?.offsetHeight ?? 0) - rect.height
        const inset = space < 0 ? parseFloat(getComputedStyle(contentNode).paddingTop) : space / 2
        log.scrollTop += rect.top - log.getBoundingClientRect().top - inset
        aligned.current = log.scrollTop
        setAway(!atBottom(log))
        return
      }
      const initial = opening.current
      opening.current = false
      // A split pane may mount hidden. Restore only once it can be measured,
      // after the composer has reserved its space and explicit jumps have won.
      const saved = initial && positions.get(positionKey)
      if (saved === 'latest') return bottom()
      if (saved) {
        const item =
          saved.message &&
          contentNode.querySelector<HTMLElement>(
            '[data-message="' + CSS.escape(saved.message) + '"]',
          )
        log.scrollTop =
          item && saved.inset !== undefined
            ? log.scrollTop +
              item.getBoundingClientRect().top -
              log.getBoundingClientRect().top -
              saved.inset
            : saved.top
        following.current = false
      }
      if (!following.current) {
        // Keep the original line even if a larger pane can temporarily fit
        // everything below it. Only the reader can resume following.
        const spot = reading.current
        const rect = spot?.measure()
        if (spot && rect) {
          const delta = rect.top - log.getBoundingClientRect().top - spot.inset
          if (delta) log.scrollTop += delta
        } else reading.current = readingPosition(log, contentNode)
        aligned.current = log.scrollTop
        setAway(!atBottom(log))
        return
      }
      if (!initial || log.scrollHeight <= log.clientHeight) return bottom()
      const question =
        parallel && Array.from(contentNode.querySelectorAll<HTMLElement>('.rk-message.user')).at(-1)
      if (question) {
        // Start a long exchange at the question, once. Resizing a pane or its
        // composer must not undo an explicit jump to the latest reply.
        const padding = parseFloat(getComputedStyle(contentNode).paddingTop)
        const top =
          question.getBoundingClientRect().top -
          log.getBoundingClientRect().top +
          log.scrollTop -
          padding
        log.scrollTop = Math.max(0, Math.min(top, log.scrollHeight - log.clientHeight))
        remember(log)
      } else bottom()
    }
    // A finished reply can replace the live text without changing the
    // journal's size. Reacquire its line or pin the new bottom on that commit.
    align()
    const observer = new ResizeObserver(align)
    observer.observe(contentNode)
    observer.observe(log)
    if (anchor.current) observer.observe(anchor.current)
    return () => observer.disconnect()
  }, [parallel, link, positionKey, messages.length])
  useLayoutEffect(() => {
    // Removing the narrow pane's jump control changes the space left for
    // the log. Re-pin it before the browser delivers that layout's scroll.
    if (!away && following.current && !gliding.current && scroller.current?.clientWidth) bottom()
  }, [away])
  return (
    <WorkspaceContext.Provider value={{ ...app, active: chat, rink }}>
      <section
        ref={pane}
        className={group ? 'rk-chat rk-group' : 'rk-chat'}
        aria-label={chat.title + ' conversation'}
        data-empty={empty || undefined}
        data-topic={topic || undefined}
        onPointerDownCapture={focus}
        onFocusCapture={focus}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            showDrop(true)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) showDrop(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          showDrop(false)
          port.current?.files(Array.from(e.dataTransfer.files))
        }}
      >
        {drop && (
          <div className="rk-drop">
            <Files />
            Drop files into {chat.title}
          </div>
        )}
        {origin && (
          <button className="rk-origin" onClick={() => goChat(origin.chat, origin.id)}>
            <GitBranch size={14} />
            From {state.chats.find((c) => c.id === origin.chat)?.title}
            <ArrowUpRight size={13} />
          </button>
        )}
        <div
          className="rk-scroll"
          ref={scroller}
          onWheel={interrupt}
          onTouchStart={interrupt}
          onPointerDown={interrupt}
          onKeyDown={interrupt}
          onScroll={(e) => {
            const el = e.currentTarget
            if (!el.clientWidth || !el.clientHeight) return
            if (gliding.current) {
              aligned.current = el.scrollTop
              if (atBottom(el)) {
                gliding.current = false
                clearTimeout(glide.current)
              }
              return
            }
            // WebKit can restore a hidden pane's old scroll offset before
            // ResizeObserver sees its new dimensions.
            if (
              (following.current || anchor.current) &&
              el.clientWidth + 'x' + el.clientHeight !== size.current
            )
              return
            // Programmatic scrolls and the browser clamping a shorter log
            // can arrive before or after ResizeObserver. Neither is a new place.
            const limit = el.scrollHeight - el.clientHeight
            if (el.scrollTop === Math.min(aligned.current, limit)) return
            anchor.current = null
            remember(el)
          }}
        >
          <div className="rk-journal" ref={content}>
            {empty && (
              <div className="rk-intro">
                <Halftone />
                {members.length === 1 ? (
                  <>
                    <Mark size={43} rink={rink} />
                    <h1>What’s on your mind?</h1>
                  </>
                ) : (
                  <>
                    <h1>{chat.title}</h1>
                    <div className="rk-members">
                      {members.map((r) => (
                        <button
                          type="button"
                          key={r.id}
                          onClick={() =>
                            port.current?.add({
                              type: 'mention',
                              label: rinkName(r, state.rinks),
                              rink: r.id,
                            })
                          }
                        >
                          <Identity rink={r} />
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {chat.temporary && <p>Messages stay in this chat and won’t be saved to memory.</p>}
                {chat.kind === 'isolated' && <p>This chat uses its own history and files.</p>}
              </div>
            )}
            {journal(messages, questions).map((m) =>
              'decision' in m ? (
                <Fragment key={m.decision.id + (m.owner ? '/answer' : '')}>
                  {dayOf(m.at)}
                  <Question entry={m} port={port} run={jobs.get(m.decision.run)!} group={group} />
                </Fragment>
              ) : answered.has(m.id) || isDeleted(m) ? (
                !answered.has(m.id) && (
                  <Entry key={m.id} chat={chat} message={m} port={port} side={side} />
                )
              ) : (
                <Fragment key={m.id}>
                  {dayOf(m.created)}
                  <Entry chat={chat} message={m} port={port} side={side} />
                  {citeTo && m === lastAnswer && <CiteTopic to={citeTo} message={m} />}
                  {roots.get(m.id)?.map(workRow)}
                </Fragment>
              ),
            )}
            {members.map((r) => {
              const own = ongoing.filter(
                (t) =>
                  t.rink === r.id && !placed.has(t.id) && !decisions.some((d) => d.run === t.id),
              )
              const crew = own.filter(inBackground)
              // A Rink waiting for its Helpers has nothing to add to their rows.
              const talk = own.filter(
                (t) =>
                  !inBackground(t) &&
                  !(t.state === 'waiting' && crew.some((job) => job.parent === t.id)),
              )
              const speaking = talk.filter((t) => t.state === 'running')
              return (
                <Fragment key={r.id}>
                  {(speaking.length ? speaking : talk.slice(-1)).map((t) => (
                    <Live key={t.id} rink={r} run={t} port={port} topic={topic} />
                  ))}
                  {crew.length > 0 && <Crew rink={r} runs={crew} led={talk.length > 0} />}
                </Fragment>
              )
            })}
            {background.length > 0 && (
              <button
                type="button"
                className="rk-progress rk-background"
                title={status}
                onClick={() =>
                  open(
                    'rink',
                    rink.id + '/activity' + (background.length > 1 ? '' : '/' + background[0].id),
                  )
                }
              >
                <Mark
                  rink={rink}
                  working={background.some((r) =>
                    ['running', 'checking'].includes(workState(r, state)),
                  )}
                  size={26}
                />
                <span role="status">
                  <LiveText key={status} text={status} live />
                </span>
                <ChevronRight size={13} aria-hidden />
              </button>
            )}
            {decisions
              .filter((d) => d.kind === 'approval' && !placed.has(d.run))
              .map((d) => (
                <DecisionControl key={d.id} decision={d} inChat />
              ))}
            {runs
              .filter((r) => r.state === 'failed' && r.kind === 'chat' && !placed.has(r.id))
              .map(workRow)}
          </div>
        </div>
        <div className="rk-compose-area" ref={dock}>
          <button className="rk-bottom" hidden={!away} onClick={latest} aria-label="Jump to latest">
            <ArrowDown size={16} />
          </button>
          <Composer
            key={chat.id}
            ref={port}
            chat={chat}
            rink={rink}
            onSent={bottom}
            topic={topic}
          />
        </div>
      </section>
    </WorkspaceContext.Provider>
  )
}
