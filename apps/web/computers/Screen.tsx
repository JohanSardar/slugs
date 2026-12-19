import { computerName } from './name.ts'
import { ActionMenu, Button, IconButton } from '@ghoul/ui'
import {
  ArrowUp,
  CircleAlert,
  Keyboard,
  SlidersHorizontal,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Paperclip,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react'
import {
  type KeyboardEvent,
  type RefObject,
  useLayoutEffect,
  useEffectEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { Operation } from '../../../packages/computers/service.ts'
import { api, RequestError, useApp } from '../client.ts'
import { endpoint, explain, type Computer, fileFromBase64, operate, type Attach } from './io.ts'
import { useRecording } from './Recording.tsx'
import { decodeFrame, paint, usePreview, type Size, type Image } from './preview.ts'

type Input = Extract<Operation, { op: 'click' | 'type' | 'press' | 'scroll' }>
type Point = { x: number; y: number }
type Capture = 'preview' | 'attach'

// Some browsers lack full screen; hide the command instead of failing.
const canFill = typeof document !== 'undefined' && document.fullscreenEnabled

function position(image: HTMLCanvasElement, e: { clientX: number; clientY: number }): Point {
  const rect = image.getBoundingClientRect()
  const pixel = (offset: number, size: number, pixels: number) =>
    Math.max(0, Math.min(pixels - 1, Math.floor((offset / size) * pixels)))
  return {
    x: pixel(e.clientX - rect.left, rect.width, image.width),
    y: pixel(e.clientY - rect.top, rect.height, image.height),
  }
}

// Use the same wheel units as Screen Relay’s viewer. Trackpads can deliver
// smaller deltas than one wheel notch, so keep the fraction for the next event.
function wheelSteps() {
  let remainder = 0
  return (delta: number, units: number, legacy?: number) => {
    if (!delta) return 0
    const n = legacy ? -legacy / 120 : delta / (units === 1 ? 3 : units === 2 ? 1 : 100)
    if (Math.sign(remainder) !== Math.sign(n)) remainder = 0
    remainder += n
    const whole = Math.trunc(remainder)
    remainder -= whole
    return whole
  }
}

const keys: Record<string, string> = {
  Enter: 'enter',
  Escape: 'escape',
  Tab: 'tab',
  Backspace: 'backspace',
  Delete: 'delete',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Home: 'home',
  End: 'end',
  PageUp: 'page_up',
  PageDown: 'page_down',
}

function keyboardInput(event: KeyboardEvent): Input | undefined {
  if (event.nativeEvent.isComposing || event.key === 'Tab') return
  const { key, metaKey, ctrlKey, altKey, shiftKey } = event
  if (key.length === 1 && !metaKey && !ctrlKey && !altKey) return { op: 'type', text: key }
  const press =
    keys[key] ?? (/^[a-z0-9]$/i.test(key) || /^F\d+$/.test(key) ? key.toLowerCase() : undefined)
  if (!press) return
  const modifiers = []
  if (ctrlKey) modifiers.push('ctrl')
  if (altKey) modifiers.push('alt')
  if (metaKey) modifiers.push('cmd')
  if (shiftKey) modifiers.push('shift')
  return { op: 'press', key: press, modifiers }
}

// Owned by Details so Release also drains input after switching views.
export function inputQueue() {
  let tail = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  let buffered = ''
  let submit: ((input: Input) => void) | undefined
  let cancelled = false
  let draining = false
  function flush() {
    clearTimeout(timer)
    if (buffered && !cancelled) submit?.({ op: 'type', text: buffered })
    buffered = ''
    submit = undefined
  }
  return {
    type(text: string, send: (input: Input) => void) {
      if (cancelled || draining) return
      buffered += text
      submit = send
      clearTimeout(timer)
      timer = setTimeout(flush, 50)
    },
    flush,
    enqueue(work: () => Promise<void>, done: () => void, fail: (cause: unknown) => void) {
      if (cancelled || draining) return
      const task = tail.then(() => (cancelled ? undefined : work()))
      tail = task.catch(() => {})
      const latest = tail
      void task.then(
        () => {
          if (!cancelled && tail === latest && !buffered) done()
        },
        (cause) => {
          if (!cancelled) fail(cause)
        },
      )
    },
    drain() {
      flush()
      draining = true
      return tail
    },
    resume() {
      draining = false
    },
    cancel() {
      cancelled = true
      flush()
    },
  }
}

type ScreenProps = {
  queue: RefObject<ReturnType<typeof inputQueue>>
  attach: Attach
  computer: Computer
  busy: boolean
  controls(preview?: string): ReactNode
  actions: ReactNode
  unavailable: boolean
  setUnavailable(unavailable: boolean): void
}

export function Screen({
  queue,
  computer,
  busy,
  attach,
  controls,
  actions,
  unavailable,
  setUnavailable,
}: ScreenProps) {
  const { state, active, refresh, toast } = useApp()
  const { id, control, controlRevision } = computer
  const screenName = computerName(computer, state)
  const mine = control === state.device
  const [frame, setFrame] = useState<Size>()
  const [preview, setPreview] = useState<'snapshot' | 'live' | 'disconnected'>('live')
  const live = preview === 'live'
  const reconnect = preview === 'disconnected'
  const watchLabel = live
    ? 'Pause live preview'
    : reconnect
      ? 'Reconnect live preview'
      : 'Watch live'
  const [text, setText] = useState('')
  const [pending, setPending] = useState<Capture | 'send'>()
  const [error, setError] = useState('')
  const start = useRef<Point>(undefined)
  const screen = useRef<HTMLCanvasElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  // Full screen keeps the control status and Take control or Release with the screen.
  const area = () => root.current?.closest<HTMLElement>('.rk-computer-details') ?? root.current
  const [toolsOpen, setToolsOpen] = useState(false)
  const visible = useRef(false)
  useLayoutEffect(() => {
    visible.current = true
    return () => {
      visible.current = false
    }
  }, [])
  const loading = useRef<AbortController>(undefined)
  const paintedFrame = useRef(0)
  const enabled = mine && !busy && !!frame && !unavailable && pending !== 'attach'

  function display(image: Image) {
    const canvas = screen.current
    if (!canvas) return
    const size = paint(canvas, image)
    paintedFrame.current++
    if (!frame || frame.width !== size.width || frame.height !== size.height) setFrame(size)
  }
  const work =
    toolsOpen &&
    !control &&
    state.runs.find(
      (run) => run.computer === id && (run.state === 'running' || run.state === 'paused'),
    )
  const streaming = live
  const recording = useRecording(computer, streaming, screenName)
  const painted = usePreview(
    streaming ? id : undefined,
    (image) => {
      if (streaming) {
        if (unavailable) setUnavailable(false)
        display(image)
      }
    },
    (problem) => {
      if (document.activeElement === recording.toggle.current) recording.watch.current?.focus()
      setPreview('disconnected')
      setError(problem)
      void refresh().catch((failure) => toast(explain(failure)))
    },
    recording.frame,
  )

  useEffect(() => {
    const target = area()
    const changed = () => setFull(!!target && document.fullscreenElement === target)
    document.addEventListener('fullscreenchange', changed)
    return () => {
      document.removeEventListener('fullscreenchange', changed)
      // Leaving the Computer ends full screen. The work keeps running.
      if (target && document.fullscreenElement === target)
        void document.exitFullscreen().catch(() => {})
    }
  }, [])

  async function toggleFull() {
    setError('')
    try {
      if (full) await document.exitFullscreen()
      else await area()?.requestFullscreen()
    } catch {
      setError('Full screen isn’t available in this window.')
    }
  }

  async function capture(intent: Capture = 'preview') {
    loading.current?.abort()
    const controller = new AbortController()
    loading.current = controller
    const { signal } = controller
    const before = paintedFrame.current
    setPending(intent)
    setError('')
    try {
      const { base64 } = await api<{ base64: string }>(
        endpoint(id) + '/screen',
        'GET',
        undefined,
        signal,
      )
      const image = await decodeFrame(base64)
      if (signal.aborted) return
      // A live view may have already received a newer frame while we
      // captured a PNG. A separate screenshot needn't interrupt recording.
      if (before === paintedFrame.current) display(image)
      setUnavailable(false)
      if (intent === 'attach') await attach(fileFromBase64('screen.png', base64, 'image/png'))
    } catch (cause) {
      if (signal.aborted) return
      setUnavailable(cause instanceof RequestError && cause.status === 422)
      setError(explain(cause))
    } finally {
      if (loading.current === controller) {
        loading.current = undefined
        setPending((old) => (old === intent ? undefined : old))
      }
    }
  }

  useEffect(() => {
    return () => {
      loading.current?.abort()
      start.current = undefined
    }
  }, [id])

  useEffect(() => {
    start.current = undefined
    setPending((old) => (old === 'send' ? undefined : old))
  }, [id, mine, controlRevision])

  function dispatch(input: Input) {
    const session = queue.current
    session.enqueue(
      () => operate(id, { ...input, controlRevision }).then(() => {}),
      () => {
        if (!visible.current) return
        if (live) setPending(undefined)
        else void capture()
      },
      (cause) => {
        if (!visible.current) return toast(explain(cause))
        setError(explain(cause))
        setPending(undefined)
        void refresh().catch((failure) => toast(explain(failure)))
      },
    )
  }

  function send(input: Input) {
    if (!enabled) return
    loading.current?.abort()
    setError('')
    setPending('send')
    if (input.op === 'type') queue.current.type(input.text, dispatch)
    else {
      queue.current.flush()
      dispatch(input)
    }
  }

  const scroll = useEffectEvent((input: Input) => {
    if (enabled) send(input)
  })
  useEffect(() => {
    const canvas = screen.current
    if (!canvas || !enabled) return
    const xSteps = wheelSteps(),
      ySteps = wheelSteps()
    function onWheel(event: WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number }) {
      if (!canvas || document.activeElement !== canvas || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      const dx = xSteps(event.deltaX, event.deltaMode, event.wheelDeltaX)
      const dy = ySteps(event.deltaY, event.deltaMode, event.wheelDeltaY)
      if (dx || dy) scroll({ op: 'scroll', ...position(canvas, event), dx, dy })
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [enabled])

  const watch = (
    <Button
      ref={recording.watch}
      size="small"
      variant="quiet"
      aria-label={watchLabel}
      data-icon={reconnect ? undefined : ''}
      aria-pressed={live}
      disabled={!live && (!!pending || unavailable)}
      title={watchLabel}
      onClick={() => {
        setError('')
        setPreview(live ? 'snapshot' : 'live')
      }}
    >
      {live ? <Pause size={14} /> : reconnect ? 'Reconnect' : <Play size={14} />}
    </Button>
  )

  const viewing = (
    <>
      {canFill && (
        <IconButton
          size="small"
          variant="quiet"
          label={full ? 'Exit full screen' : 'Full screen'}
          title={full ? 'Exit full screen' : 'Full screen'}
          disabled={!frame && !full}
          onClick={toggleFull}
        >
          {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </IconButton>
      )}
    </>
  )

  return (
    <div className="rk-computer-screen" ref={root}>
      {!frame && live && !error && (
        <div className="rk-computer-starting" role="status">
          <LoaderCircle size={22} aria-hidden />
          <strong>Starting…</strong>
          <span className="rk-computer-note">The first start can take a few minutes.</span>
        </div>
      )}
      {recording.panel}
      {error && (
        <p className="rk-computer-problem" role="alert">
          <CircleAlert size={14} aria-hidden />
          <span>{error}</span>
        </p>
      )}
      <div className="rk-computer-wall" hidden={!frame}>
        <div>
          <div
            className="rk-frame-space"
            style={frame ? { aspectRatio: frame.width / frame.height } : undefined}
          >
            <div
              className="rk-computer-frame"
              style={
                frame
                  ? { width: `min(100cqw, ${(100 * frame.width) / frame.height}cqh)` }
                  : undefined
              }
            >
              <canvas
                ref={screen}
                role="img"
                aria-label={screenName + ' screen'}
                tabIndex={enabled ? 0 : undefined}
                data-mode={enabled ? 'input' : 'view'}
                onPointerDown={(e) => {
                  if (!e.isPrimary || !enabled || e.button > 2) return
                  e.currentTarget.focus({ preventScroll: true })
                  e.currentTarget.setPointerCapture(e.pointerId)
                  start.current = position(e.currentTarget, e)
                }}
                onPointerUp={(e) => {
                  if (!e.isPrimary || !start.current) return
                  if (enabled)
                    send({
                      op: 'click',
                      ...position(e.currentTarget, e),
                      button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left',
                    })
                  start.current = undefined
                }}
                onContextMenu={(e) => {
                  if (enabled) e.preventDefault()
                }}
                onAuxClick={(e) => {
                  if (enabled) e.preventDefault()
                }}
                onPointerCancel={() => {
                  start.current = undefined
                }}
                onKeyDown={(e) => {
                  if (!enabled) return
                  const input = keyboardInput(e)
                  if (!input) return
                  e.stopPropagation()
                  e.preventDefault()
                  send(input)
                }}
              />
            </div>
          </div>
          <p
            className="rk-computer-note"
            role="status"
            hidden={(!pending || pending === 'send') && !toolsOpen}
          >
            {pending
              ? pending === 'attach'
                ? 'Attaching…'
                : pending === 'send'
                  ? 'Sending…'
                  : frame
                    ? 'Capturing…'
                    : 'Starting…'
              : frame
                ? `${frame.width} × ${frame.height} · ${streaming ? (painted ? 'Live' : 'Connecting…') : 'Snapshot'}`
                : ''}
          </p>
          {frame && mine && toolsOpen && (
            <form
              className="rk-computer-tools"
              onSubmit={(e) => {
                e.preventDefault()
                if (text && enabled) {
                  send({ op: 'type', text })
                  setText('')
                  screen.current?.focus()
                }
              }}
            >
              <div className="rk-computer-entry">
                <input
                  aria-label={'Type on ' + screenName}
                  placeholder="Type text…"
                  value={text}
                  autoComplete="off"
                  onChange={(e) => setText(e.target.value)}
                />
                <IconButton
                  type="submit"
                  size="small"
                  label="Send text"
                  title="Send text"
                  disabled={!text || !enabled}
                >
                  <ArrowUp size={15} />
                </IconButton>
              </div>
              <div className="rk-computer-tools">
                <ActionMenu
                  label="Send key"
                  trigger={
                    <Keyboard size={16}>
                      <title>Send key</title>
                    </Keyboard>
                  }
                  size="small"
                  items={Object.entries(keys).map(([label, key]) => ({
                    label: label.replace('Arrow', 'Arrow ').replace('Page', 'Page '),
                    disabled: !enabled,
                    onSelect: () => send({ op: 'press', key }),
                  }))}
                />
              </div>
            </form>
          )}
        </div>
      </div>
      {work && (
        <p className="rk-computer-note">
          {work.state === 'paused' && 'Paused · '}
          {work.title}
        </p>
      )}
      {frame && toolsOpen && (
        <div className="rk-computer-tools rk-screen-tools">
          <IconButton
            size="small"
            variant="quiet"
            disabled={!!pending}
            label="Refresh screen"
            title="Refresh screen"
            onClick={() => capture()}
          >
            <RefreshCw size={15} />
          </IconButton>
          <IconButton
            size="small"
            variant="quiet"
            disabled={!!pending || unavailable}
            label="Attach fresh screenshot"
            title={'Attach fresh screenshot to ' + active.title}
            onClick={() => capture('attach')}
          >
            <Paperclip size={15} />
          </IconButton>
          {recording.controls}
          {live && watch}
        </div>
      )}
      <div className="rk-screen-footer">
        {controls(
          frame
            ? reconnect
              ? 'Disconnected'
              : !streaming
                ? 'Paused'
                : painted
                  ? 'Watching'
                  : 'Connecting…'
            : undefined,
        )}
        <div className="rk-computer-tools">
          {!toolsOpen && recording.active && recording.controls}
          {!live && watch}
          {frame && (
            <IconButton
              label="Screen tools"
              title="Screen tools"
              size="small"
              variant="quiet"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen(!toolsOpen)}
            >
              <SlidersHorizontal size={16} />
            </IconButton>
          )}
          {frame && viewing}
          {actions}
        </div>
      </div>
    </div>
  )
}
