import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { ActionMenu, Button, IconButton, type ActionMenuProps } from '@ghoul/ui'
import { Headphones, Mic, Square, Trash2, Volume2, VolumeX, X } from 'lucide-react'
import {
  modelProvider,
  type Chat,
  type Rink,
  type Run,
  type Submission,
} from '../../../packages/contracts/index.ts'
import { describe, deviceZone, post, RequestError, submitMessage, useApp } from '../client.ts'
import { progress, writeLocal } from '../instance.ts'
import { rinkName } from '../profile/types.ts'
import { Mark } from '../Mark.tsx'
import { LiveInput, microphoneError, Timer, type LiveMicrophone } from './index.tsx'
import { record } from './record.ts'
import { stopReading } from './readAloud.ts'
import { useReading } from './useReading.ts'
import { PlaceContext, workspaceRinkName } from '../workspaces/place.tsx'
import './live.css'

type Choices = Pick<Submission, 'model' | 'effort' | 'computer'>
type Destination = { chat: string; rink: string; choices: Choices; trigger: Element | null }
const Context = createContext<{
  destination?: Destination
  choose(destination?: Destination): void
  share(input?: LiveMicrophone): void
} | null>(null)

// The session belongs to this window and paired device, outside keyed chat panes.
export function LiveVoice({ children }: { children: ReactNode }) {
  const [destination, choose] = useState<Destination>()
  const [input, share] = useState<LiveMicrophone>()
  return (
    <Context.Provider value={{ destination, choose, share }}>
      <LiveInput.Provider value={input}>{children}</LiveInput.Provider>
    </Context.Provider>
  )
}

export function useLiveVoiceMenu(chat: Chat, choices: Choices): ActionMenuProps['items'] {
  const live = useContext(Context)
  const { state } = useApp()
  if (!live || !window.rinkieDesktop) return []
  const icon = <Headphones />
  if (live.destination)
    return [
      {
        label: 'Return to live voice',
        detail: state.chats.find((c) => c.id === live.destination?.chat)?.title,
        icon,
        onSelect: () => document.querySelector<HTMLElement>('.rk-live-voice')?.focus(),
      },
    ]
  const start = (rink: string) =>
    live.choose({
      chat: chat.id,
      rink,
      choices,
      trigger: document.activeElement,
    })
  const item = { label: 'Live voice', icon }
  return chat.members.length === 1
    ? [{ ...item, onSelect: () => start(chat.members[0]) }]
    : [
        {
          ...item,
          panelTitle: 'Talk to a Rink in this group',
          panel: state.rinks
            .filter((r) => chat.members.includes(r.id))
            .map((r) => ({
              label: rinkName(r, state.rinks),
              icon: <Mark rink={r} size={16} decorative />,
              onSelect: () => start(r.id),
            })),
        },
      ]
}

// Live voice continues when this window switches Workspace, so read every one.
function useEveryWorkspace() {
  const { state } = useApp()
  return useContext(PlaceContext)?.all ?? state
}

export function VoiceBar() {
  const live = useContext(Context)
  const state = useEveryWorkspace()
  const to = live?.destination
  if (!live || !to) return null
  const chat = state.chats.find((c) => c.id === to.chat && c.members.includes(to.rink))
  const rink = state.rinks.find((r) => r.id === to.rink)
  function end() {
    live?.choose()
    if (to?.trigger instanceof HTMLElement && to.trigger.isConnected) to.trigger.focus()
  }
  if (!chat || !rink)
    return (
      <section className="rk-live-voice">
        <span role="alert">This conversation is unavailable.</span>
        <Button onClick={end}>End live voice</Button>
      </section>
    )
  return <Conversation chat={chat} rink={rink} choices={to.choices} end={end} />
}

type Recording = Awaited<ReturnType<typeof record>>
type Capture =
  | { phase: 'ready' | 'requesting' | 'finishing' }
  | { phase: 'recording'; stop(transcribe: boolean): void }
  | { phase: 'review'; recording: Recording }

// A modal makes the rest of the window inert. Keep Stop in its focus order.
function useModal() {
  const [modal, show] = useState<HTMLDialogElement | null>(null)
  useEffect(() => {
    const sync = () => show(document.querySelector<HTMLDialogElement>('dialog:modal'))
    sync()
    document.addEventListener('toggle', sync, true)
    modal?.addEventListener('close', sync)
    return () => {
      document.removeEventListener('toggle', sync, true)
      modal?.removeEventListener('close', sync)
    }
  }, [modal])
  return modal
}

function Conversation({
  chat,
  rink,
  choices,
  end,
}: {
  chat: Chat
  rink: Rink
  choices: Choices
  end(): void
}) {
  const { goChat: here, providers, models, refresh, open, state: shown } = useApp()
  const state = useEveryWorkspace()
  const place = useContext(PlaceContext)
  // After a Workspace switch, the conversation can live in another Workspace. Open it there.
  function goChat(id: string, message?: string) {
    if (shown.chats.some((c) => c.id === id) || !place) return here(id, message)
    writeLocal('rk:' + state.device + ':chat', id)
    place.choose(place.all.rinks.find((r) => r.id === rink.id)?.workspace ?? '')
  }
  const { share } = useContext(Context)!
  const modal = useModal()
  const [capture, set] = useState<Capture>({ phase: 'ready' })
  const [busy, work] = useState<'transcribing' | 'sending'>()
  const [text, edit] = useState<string>()
  const [error, fail] = useState('')
  const [requested, request] = useState<Submission>()
  const [playing, play] = useState(false)
  const active = useRef<AbortController>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const panel = useRef<HTMLElement>(null)
  const sent = useRef(new Set<string>())
  const clip = capture.phase === 'review' ? capture.recording.clip : undefined
  const reviewing = text !== undefined
  const mic = capture.phase === 'recording' || capture.phase === 'requesting'
  const model = choices.model ?? rink.model
  const provider =
    providers.find((p) => p.id === modelProvider(model))?.name ?? modelProvider(model)
  const via = models.find((m) => m.id === model)?.name ?? model
  const displayName = workspaceRinkName(rink, state)
  const title = chat.kind === 'main' ? 'Main chat' : chat.title
  const group = chat.kind === 'group' || chat.members.length > 1
  const turns = state.runs.filter(
    (r) =>
      r.chat === chat.id &&
      r.rink === rink.id &&
      r.kind === 'chat' &&
      !r.parent &&
      r.origin &&
      sent.current.has(r.origin),
  )
  const roots = new Set(turns.map((t) => t.id))
  const runs = state.runs.filter(
    (r) => roots.has(r.root) && r.chat === chat.id && r.rink === rink.id,
  )
  const ids = new Set(runs.map((r) => r.id))
  const replies = state.messages.filter(
    (m) =>
      m.role === 'assistant' && m.chat === chat.id && m.rink === rink.id && m.run && ids.has(m.run),
  )
  const note = !!modal?.querySelector('.rk-voice-status, .rk-voice-review')
  const reading = useReading(replies, mic || playing || note)
  const responding = turns.filter((r) => r.state === 'running' || r.state === 'queued')
  const last = responding.at(-1) ?? turns.at(-1)
  const reply = replies.findLast((m) => m.run === last?.id)
  const pending = state.decisions.find((d) => !d.resolved && ids.has(d.run))
  const received =
    requested &&
    state.messages.some((m) => m.id === requested.id && m.chat === chat.id && m.role === 'user')

  function discard() {
    active.current?.abort()
    set({ phase: 'ready' })
    request(undefined)
    edit(undefined)
    play(false)
    work(undefined)
    fail('')
  }

  useLayoutEffect(() => {
    if (capture.phase === 'recording') share({ requesting: false, stop: () => capture.stop(false) })
    else if (capture.phase === 'requesting') share({ requesting: true, stop: discard })
    else return
    return () => share()
  }, [capture, share])
  useLayoutEffect(() => {
    if (!note) return
    reading.stop()
    audio.current?.pause()
  }, [note])
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[data-primary]')?.focus()
    function release() {
      active.current?.abort()
      reading.stop()
    }
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [])
  useLayoutEffect(() => {
    if (!clip || !audio.current) return
    const player = audio.current
    const url = URL.createObjectURL(clip)
    player.src = url
    return () => {
      player.pause()
      URL.revokeObjectURL(url)
    }
  }, [clip])
  // A permission prompt, transcription or receipt can finish after the owner
  // has moved into another draft. Only replace focus lost inside the bar.
  useLayoutEffect(() => {
    const focused = document.activeElement
    if (focused === document.body || focused === panel.current)
      (
        panel.current?.querySelector<HTMLElement>('[data-primary]:enabled') ?? panel.current
      )?.focus()
  }, [capture.phase, busy, reviewing])
  useEffect(() => {
    if (received) discard()
  }, [received])
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('dialog[open],:popover-open')
      )
        return
      if (!mic && !reading.reading && !panel.current?.contains(document.activeElement)) return
      e.preventDefault()
      if (e.repeat) return
      if (reading.reading) reading.stop()
      else if (playing) audio.current?.pause()
      else if (busy === 'transcribing') cancelDictation()
      else if (capture.phase !== 'ready' && busy !== 'sending') discard()
      else end()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })

  function cancelDictation() {
    active.current?.abort()
    work(undefined)
  }
  async function transcribe(recording: Recording) {
    const controller = new AbortController()
    active.current = controller
    fail('')
    work('transcribing')
    try {
      const result = await post<{ text: string }>('voice', recording.clip, controller.signal)
      if (!controller.signal.aborted) edit(result.text)
    } catch (e) {
      if (!controller.signal.aborted)
        fail(
          e instanceof TypeError
            ? 'Could not reach this Instance. Retry with the same recording.'
            : e instanceof RequestError && e.status === 503
              ? 'Set up whisper.cpp and a model on this Instance, then choose Transcribe again.'
              : describe(e),
        )
    } finally {
      if (!controller.signal.aborted) work(undefined)
    }
  }
  async function talk() {
    // Talk also interrupts Read aloud started from a message in this window.
    if (reading.reading) reading.stop()
    else stopReading()
    const controller = new AbortController()
    active.current = controller
    fail('')
    set({ phase: 'requesting' })
    let convert = false
    try {
      const recording = await record(controller.signal, (stop) =>
        set({
          phase: 'recording',
          stop(wanted) {
            convert = wanted
            set({ phase: 'finishing' })
            stop()
          },
        }),
      )
      if (controller.signal.aborted) return
      set({ phase: 'review', recording })
      if (recording.silent)
        fail('No sound recorded. Check the microphone, then discard and try again.')
      else if (recording.interrupted)
        fail('Recording stopped unexpectedly. Listen back before transcribing.')
      else if (convert) await transcribe(recording)
    } catch (e) {
      if (!controller.signal.aborted) {
        set({ phase: 'ready' })
        fail(microphoneError(e))
      }
    }
  }
  async function send() {
    if (!text?.trim() || busy) return
    const controller = new AbortController()
    active.current = controller
    const message = requested ?? {
      ...choices,
      chat: chat.id,
      targets: [rink.id],
      body: text,
      id: crypto.randomUUID(),
      zone: deviceZone(),
    }
    sent.current.add(message.id)
    request(message)
    work('sending')
    fail('')
    try {
      await submitMessage(message)
      if (!controller.signal.aborted) discard()
    } catch (e) {
      if (controller.signal.aborted) return
      fail(
        e instanceof TypeError
          ? 'Delivery unconfirmed. Retry to check the same message.'
          : describe(e),
      )
      work(undefined)
    } finally {
      void refresh()
    }
  }
  async function stopResponse(run: Run) {
    try {
      await post('runs/' + run.id, { action: 'stop', revision: run.revision })
      await refresh()
    } catch (e) {
      fail(describe(e))
    }
  }
  function status() {
    if (capture.phase === 'requesting') return 'Waiting for microphone access…'
    if (capture.phase === 'recording')
      return (
        <>
          Recording <Timer />
        </>
      )
    if (capture.phase === 'finishing') return 'Preparing audio…'
    if (busy === 'transcribing') return 'Transcribing…'
    if (busy === 'sending') return 'Sending…'
    if (reading.reading) return 'Reading aloud'
    if (capture.phase === 'review') return reviewing ? 'Review text' : 'Review audio'
    if (!last) return 'Microphone off'
    if (last.state === 'done' && reply) return 'Reply in chat'
    return progress(last, state)
  }
  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="rk-live-voice"
      aria-label="Live voice"
      onKeyDown={(event) => {
        // Holding Enter on Talk must never activate the next button after focus moves.
        if (event.repeat && event.key === 'Enter' && event.target instanceof HTMLButtonElement)
          event.preventDefault()
      }}
    >
      {modal &&
        (mic || reading.reading || playing) &&
        createPortal(
          <div className="rk-live-voice-dialog">
            <small role="status" title={displayName + ' · ' + title}>
              {displayName} · {title}
            </small>
            {capture.phase === 'recording' ? (
              <Button size="small" variant="quiet" onClick={() => capture.stop(false)}>
                Stop recording
              </Button>
            ) : mic ? (
              <Button size="small" variant="quiet" onClick={discard}>
                Cancel microphone
              </Button>
            ) : reading.reading ? (
              <Button size="small" variant="quiet" onClick={reading.stop}>
                Stop reading
              </Button>
            ) : (
              <Button size="small" variant="quiet" onClick={() => audio.current?.pause()}>
                Pause
              </Button>
            )}
          </div>,
          modal,
        )}
      <div className="rk-live-voice-row">
        <div className="rk-live-voice-route">
          <button
            title={'Open ' + displayName + ' · ' + title}
            onClick={() => goChat(chat.id, reply?.id)}
          >
            <Mark rink={rink} size={20} decorative />
            <span>
              <strong>{displayName}</strong> · {title}
            </span>
          </button>
          <small role="status">{status()}</small>
        </div>
        <small className="rk-live-voice-hint">
          {reviewing
            ? 'Text only to ' +
              displayName +
              (group ? ' in ' + title + ' (group)' : '') +
              ' · ' +
              provider +
              ' · ' +
              via
            : 'Transcribe sends audio to ' +
              location.host +
              ' without saving it. Review before sending.'}
        </small>
        <div className="rk-live-voice-actions" data-work="">
          {pending && (
            <Button size="small" variant="quiet" onClick={() => open('activity', pending.run)}>
              {pending.kind === 'approval' ? 'Review approval' : 'View question'}
            </Button>
          )}
          {reading.reading && (
            <Button variant="quiet" size="small" onClick={reading.stop}>
              <VolumeX size={16} /> Stop reading
            </Button>
          )}
          {responding.length === 1 && (
            <Button size="small" variant="quiet" onClick={() => stopResponse(responding[0])}>
              Stop response
            </Button>
          )}
          {responding.length > 1 && (
            <ActionMenu
              size="small"
              label="Stop response"
              trigger="Stop response"
              items={responding.map((run) => ({
                label: state.messages.find((m) => m.id === run.origin)?.body || run.title,
                detail: progress(run, state),
                onSelect: () => stopResponse(run),
              }))}
            />
          )}
        </div>
        <Button
          variant="quiet"
          data-speaker=""
          aria-label="Speak replies"
          aria-pressed={reading.enabled}
          disabled={!reading.available}
          title={reading.enabled ? 'Turn off spoken replies' : 'Speak replies on this device'}
          onClick={reading.toggle}
        >
          {reading.enabled ? <Volume2 size={17} /> : <VolumeX size={17} />}
          <span>Speak replies</span>
        </Button>
        {capture.phase === 'ready' && (
          <Button data-talk="" data-primary="" onClick={talk}>
            <Mic size={16} />
            Talk
          </Button>
        )}
        {capture.phase === 'requesting' && (
          <Button variant="quiet" data-primary="" onClick={discard}>
            Cancel
          </Button>
        )}
        {capture.phase === 'recording' && (
          <div className="rk-live-voice-actions" data-capture="">
            <IconButton
              label="Discard recording"
              title="Discard recording"
              variant="quiet"
              onClick={discard}
            >
              <Trash2 size={16} />
            </IconButton>
            <Button variant="quiet" onClick={() => capture.stop(false)}>
              Stop
            </Button>
            <Button data-primary="" onClick={() => capture.stop(true)}>
              <Square size={12} fill="currentColor" />
              Stop &amp; transcribe
            </Button>
          </div>
        )}
        <IconButton
          label="End live voice"
          title="End live voice and discard unsent audio and text"
          variant="quiet"
          onClick={end}
        >
          <X size={18} />
        </IconButton>
      </div>
      {capture.phase === 'review' && (
        <div className="rk-live-voice-review">
          <audio
            aria-label="Review recording"
            ref={audio}
            controls
            preload="metadata"
            onPlay={({ currentTarget }) => {
              // Chromium's internal Play button consumes Escape. Keep keyboard
              // playback on the audio element so the bar can pause it too.
              if (document.activeElement === currentTarget)
                currentTarget.focus({ preventScroll: true })
              reading.stop()
              play(true)
            }}
            onPause={() => play(false)}
          />
          {text !== undefined && (
            <textarea
              aria-label="Voice transcript"
              data-primary=""
              rows={2}
              value={text}
              readOnly={busy === 'sending'}
              onChange={(e) => {
                edit(e.target.value)
                request(undefined)
                fail('')
              }}
            />
          )}
          <div className="rk-live-voice-actions">
            <IconButton
              label="Discard recording"
              title="Discard recording and unsent text"
              variant="quiet"
              data-primary={capture.recording.silent || undefined}
              disabled={busy === 'sending'}
              onClick={discard}
            >
              <Trash2 size={16} />
            </IconButton>
            {busy === 'transcribing' ? (
              <Button variant="quiet" data-primary="" onClick={cancelDictation}>
                Cancel dictation
              </Button>
            ) : text === undefined ? (
              <Button
                data-primary=""
                disabled={capture.recording.silent}
                onClick={() => void transcribe(capture.recording)}
              >
                Transcribe
              </Button>
            ) : (
              <Button key="send" disabled={!text.trim() || !!busy || received} onClick={send}>
                {busy === 'sending' ? 'Sending…' : requested ? 'Retry send' : 'Send text'}
              </Button>
            )}
          </div>
        </div>
      )}
      {(error || reading.error || !reading.available) && (
        <small role={error || reading.error ? 'alert' : 'status'}>
          {error || reading.error || 'Choose a local system voice to hear replies.'}
        </small>
      )}
    </section>
  )
}
