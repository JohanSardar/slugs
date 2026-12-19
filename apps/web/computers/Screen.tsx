import { computerName } from './name.ts'
import { ActionMenu, Button, Dialog, IconButton } from '@ghoul/ui'
import {
  ArrowUp,
  CircleAlert,
  Crosshair,
  Keyboard,
  SlidersHorizontal,
  LoaderCircle,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Paperclip,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Scan,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent,
  type RefObject,
  useLayoutEffect,
  useEffectEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import type { Operation } from '../../../packages/computers/service.ts'
import { api, RequestError, useApp } from '../client.ts'
import { endpoint, explain, type Computer, fileFromBase64, operate, type Attach } from './io.ts'
import { useRecording } from './Recording.tsx'
import { decodeFrame, paint, usePreviews, type Size, type Image } from './preview.ts'
import { ClipboardMenu } from './Clipboard.tsx'
import { float, stopFloating, useFloating } from './Floating.tsx'

type Input = Extract<Operation, { op: 'click' | 'type' | 'press' | 'scroll' }>
type Point = { x: number; y: number }
type Selection = Point & { width: number; height: number }
type Capture = 'preview' | 'mark' | 'attach'

// Safari and Firefox lack one or both APIs; hide the command instead of failing.
const canFill = typeof document !== 'undefined' && document.fullscreenEnabled
const canFloat =
  typeof document !== 'undefined' &&
  document.pictureInPictureEnabled &&
  'captureStream' in HTMLCanvasElement.prototype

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

function selection(from: Point, to: Point): Selection {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(from.x - to.x) + 1,
    height: Math.abs(from.y - to.y) + 1,
  }
}

function caption({ x, y, width, height }: Selection) {
  return width === 1 && height === 1
    ? `Point (${x}, ${y})`
    : `Region (${x}, ${y}) · ${width} × ${height}`
}

async function markedImage(frame: HTMLCanvasElement, mark: Selection) {
  const canvas = document.createElement('canvas')
  const { x, y, width, height } = mark
  const point = width === 1 && height === 1
  canvas.width = point ? frame.width : width
  canvas.height = point ? frame.height : height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not prepare the image.')
  if (point) {
    ctx.drawImage(frame, 0, 0)
    ctx.beginPath()
    ctx.arc(x + 0.5, y + 0.5, 12, 0, 2 * Math.PI)
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 6
    ctx.stroke()
    ctx.strokeStyle = '#d93025'
    ctx.lineWidth = 3
    ctx.stroke()
  } else {
    ctx.drawImage(frame, x, y, width, height, 0, 0, width, height)
  }
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob)
        resolve(new File([blob], point ? 'pointer.png' : 'region.png', { type: 'image/png' }))
      else reject(new Error('Could not save the image.'))
    })
  })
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
  const [alongside, setAlongside] = useState<Record<string, boolean>>({})
  const [precise, setPrecise] = useState(false)
  const [marking, setMarking] = useState(false)
  const [mark, setMark] = useState<Selection>()
  const [text, setText] = useState('')
  const [pending, setPending] = useState<Capture | 'send'>()
  const [error, setError] = useState('')
  const start = useRef<Point>(undefined)
  const screen = useRef<HTMLCanvasElement>(null)
  const sideScreens = useRef(new Map<string, HTMLCanvasElement>())
  const root = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  // Full screen keeps the control status and Take control or Release with the screen.
  const area = () => root.current?.closest<HTMLElement>('.rk-computer-details') ?? root.current
  const pip = useFloating()?.id === id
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
  const enabled =
    mine &&
    !marking &&
    !busy &&
    !!frame &&
    !unavailable &&
    pending !== 'attach' &&
    pending !== 'mark'

  const others = state.computers.filter((c) => c.id !== id && c.state === 'running')
  const watching = others.filter((c) => c.id in alongside)
  const available = others.filter((c) => !(c.id in alongside))
  function remove(other: string) {
    setAlongside((current) => {
      const next = { ...current }
      delete next[other]
      return next
    })
  }
  function display(key: string, image: Image) {
    const canvas = key === id ? screen.current : sideScreens.current.get(key)
    if (!canvas) return
    const size = paint(canvas, image)
    if (key === id) {
      paintedFrame.current++
      if (!frame || frame.width !== size.width || frame.height !== size.height) setFrame(size)
    } else if (!alongside[key]) {
      setAlongside((current) => (key in current ? { ...current, [key]: true } : current))
    }
  }
  const work =
    toolsOpen &&
    !control &&
    state.runs.find(
      (run) => run.computer === id && (run.state === 'running' || run.state === 'paused'),
    )
  const streaming = live && !marking && !precise
  const recording = useRecording(computer, streaming, screenName)
  const painted = usePreviews(
    streaming ? [id, ...watching.map((c) => c.id)] : [],
    (key, image) => {
      if (streaming) {
        if (key === id && unavailable) setUnavailable(false)
        display(key, image)
      }
    },
    (key, problem) => {
      if (key && key !== id) {
        remove(key)
        const name = others.find((c) => c.id === key)?.name
        toast(name ? name + ' · ' + problem : problem)
      } else {
        if (document.activeElement === recording.toggle.current) recording.watch.current?.focus()
        setPreview('disconnected')
        setError(problem)
      }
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
      // Leaving the Computer or its Screen view ends full screen. Picture in
      // picture keeps floating until it is closed. The work keeps running.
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

  async function togglePip() {
    const canvas = screen.current
    if (!canvas) return
    setError('')
    try {
      if (pip) return await stopFloating()
      await float(id, screenName, canvas)
    } catch {
      setError('Picture in picture isn’t available in this window.')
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
      if (before === paintedFrame.current || intent === 'mark') display(id, image)
      setUnavailable(false)
      setMarking(intent === 'mark')
      setMark(undefined)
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
    if (!marking) setPrecise(false)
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

  async function attachMark() {
    if (!screen.current || !mark) return
    setError('')
    setPending('attach')
    try {
      await attach(await markedImage(screen.current, mark), caption(mark))
      setMarking(false)
      setMark(undefined)
    } catch (cause) {
      setError(explain(cause))
    } finally {
      setPending(undefined)
    }
  }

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
      {canFloat && (
        <IconButton
          size="small"
          variant="quiet"
          label={pip ? 'Close picture in picture' : 'Picture in picture'}
          title={pip ? 'Close picture in picture' : 'Picture in picture'}
          aria-pressed={pip}
          disabled={!frame || (unavailable && !pip)}
          onClick={togglePip}
        >
          <PictureInPicture2 size={15} />
        </IconButton>
      )}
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

  const coordinates = (
    <IconButton
      size="small"
      variant="quiet"
      label="Set coordinates"
      title="Set coordinates"
      disabled={!!pending || busy || !frame}
      onClick={() => setPrecise(true)}
    >
      <Crosshair size={16} />
    </IconButton>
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
            style={
              frame && !watching.length ? { aspectRatio: frame.width / frame.height } : undefined
            }
          >
            {!!watching.length && <div className="rk-computer-caption">{screenName}</div>}
            <div
              className="rk-computer-frame"
              style={
                frame && !watching.length
                  ? { width: `min(100cqw, ${(100 * frame.width) / frame.height}cqh)` }
                  : undefined
              }
            >
              <canvas
                ref={screen}
                role="img"
                aria-label={screenName + ' screen'}
                tabIndex={enabled || marking ? 0 : undefined}
                data-mode={marking ? 'mark' : enabled ? 'input' : 'view'}
                onPointerDown={(e) => {
                  if (!e.isPrimary || (marking ? e.button !== 0 : !enabled || e.button > 2)) return
                  e.currentTarget.focus({ preventScroll: true })
                  e.currentTarget.setPointerCapture(e.pointerId)
                  start.current = position(e.currentTarget, e)
                  if (marking) setMark(selection(start.current, start.current))
                }}
                onPointerMove={(e) => {
                  if (marking && start.current && e.isPrimary)
                    setMark(selection(start.current, position(e.currentTarget, e)))
                }}
                onPointerUp={(e) => {
                  if (!e.isPrimary || !start.current) return
                  if (marking) setMark(selection(start.current, position(e.currentTarget, e)))
                  else if (enabled)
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
              {mark && frame && (
                <span
                  className="rk-computer-mark"
                  data-point={mark.width === 1 && mark.height === 1}
                  style={{
                    left: (100 * mark.x) / frame.width + '%',
                    top: (100 * mark.y) / frame.height + '%',
                    width: (100 * mark.width) / frame.width + '%',
                    height: (100 * mark.height) / frame.height + '%',
                  }}
                />
              )}
            </div>
          </div>
          <p
            className="rk-computer-note"
            role="status"
            hidden={(!pending || pending === 'send') && !marking && !toolsOpen}
          >
            {pending
              ? pending === 'attach'
                ? 'Attaching…'
                : pending === 'send'
                  ? 'Sending…'
                  : frame
                    ? 'Capturing…'
                    : 'Starting…'
              : marking
                ? mark
                  ? caption(mark)
                  : 'Click a point or drag to select a region.'
                : frame
                  ? `${frame.width} × ${frame.height} · ${streaming ? (painted.has(id) ? 'Live' : 'Connecting…') : 'Snapshot'}`
                  : ''}
          </p>
          {frame && mine && !marking && toolsOpen && (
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
                {coordinates}
                <ClipboardMenu
                  key={controlRevision}
                  computer={computer}
                  disabled={!enabled || !!pending}
                  paste={() => send({ op: 'press', key: 'v', modifiers: ['ctrl'] })}
                />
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
        {watching.map((c) => {
          const label = computerName(c, state)
          return (
            <div key={c.id}>
              <div className="rk-computer-caption">
                <span>{label}</span>
                <small>
                  {streaming ? (painted.has(c.id) ? 'View only' : 'Connecting…') : 'Paused'}
                </small>
                <IconButton
                  variant="quiet"
                  size="small"
                  label={'Stop watching ' + label}
                  title={'Stop watching ' + label}
                  onClick={() => remove(c.id)}
                >
                  <X size={14} />
                </IconButton>
              </div>
              <div className="rk-computer-frame">
                <canvas
                  role="img"
                  aria-label={label + ' screen'}
                  hidden={!alongside[c.id]}
                  ref={(canvas) => {
                    if (canvas) sideScreens.current.set(c.id, canvas)
                    else sideScreens.current.delete(c.id)
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>
      {work && (
        <p className="rk-computer-note">
          {work.state === 'paused' && 'Paused · '}
          {work.progress || work.title}
        </p>
      )}
      {frame && (toolsOpen || marking) && (
        <div className="rk-computer-tools rk-screen-tools">
          {marking ? (
            <>
              {coordinates}
              <Button
                size="small"
                variant="quiet"
                disabled={!!pending}
                onClick={() => {
                  setMarking(false)
                  setMark(undefined)
                }}
              >
                Cancel
              </Button>
              <Button size="small" disabled={!!pending || !mark} onClick={attachMark}>
                Attach
              </Button>
            </>
          ) : (
            <>
              {!!available.length && !unavailable && (
                <ActionMenu
                  label="Watch screens together"
                  size="small"
                  trigger={
                    <MonitorPlay size={16}>
                      <title>Watch screens together</title>
                    </MonitorPlay>
                  }
                  items={available.map((c) => ({
                    label: 'Watch with ' + computerName(c, state),
                    onSelect: () => {
                      setError('')
                      setAlongside((current) => ({ ...current, [c.id]: false }))
                      setPreview('live')
                    },
                  }))}
                />
              )}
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
                label="Mark a point or region"
                title="Mark a point or region"
                onClick={() => (live && frame ? setMarking(true) : capture('mark'))}
              >
                <Scan size={16} />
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
            </>
          )}
        </div>
      )}
      <div className="rk-screen-footer">
        {controls(
          frame
            ? reconnect
              ? 'Disconnected'
              : !streaming
                ? 'Paused'
                : painted.has(id)
                  ? 'Watching'
                  : 'Connecting…'
            : undefined,
        )}
        <div className="rk-computer-tools">
          {!toolsOpen && recording.active && recording.controls}
          {!live && !marking && watch}
          {frame && !marking && (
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
      {precise && frame && (marking || mine) && (
        <Coordinates
          frame={frame}
          marking={marking}
          mark={mark}
          close={() => setPrecise(false)}
          apply={(target) => {
            if (marking) setMark(target)
            else if (enabled) send({ op: 'click', x: target.x, y: target.y })
            setPrecise(false)
          }}
        />
      )}
    </div>
  )
}

type CoordinateProps = {
  frame: Size
  marking: boolean
  mark?: Selection
  close(): void
  apply(target: Selection): void
}

function Coordinates({ frame, marking, mark, close, apply }: CoordinateProps) {
  const form = useId()
  const [x, setX] = useState(mark?.x ?? 0)
  const [y, setY] = useState(mark?.y ?? 0)
  const width = frame.width
  const height = frame.height
  return (
    <Dialog open title={marking ? 'Mark coordinates' : 'Click at coordinates'} onClose={close}>
      <p className="rk-computer-note">
        {width} × {height} pixels. The top left is (0, 0). {marking && 'Use 1 × 1 for a point.'}
      </p>
      <form
        id={form}
        className="rk-computer-coordinates"
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          apply({
            x,
            y,
            width: Number(data.get('width') ?? 1),
            height: Number(data.get('height') ?? 1),
          })
        }}
      >
        <label>
          X
          <input
            type="number"
            min={0}
            max={width - 1}
            defaultValue={x}
            onChange={(e) => setX(Number(e.target.value))}
            required
          />
        </label>
        <label>
          Y
          <input
            type="number"
            min={0}
            max={height - 1}
            defaultValue={y}
            onChange={(e) => setY(Number(e.target.value))}
            required
          />
        </label>
        {marking && (
          <>
            <label>
              Width
              <input
                name="width"
                type="number"
                min={1}
                max={width - x}
                defaultValue={mark?.width ?? 1}
                required
              />
            </label>
            <label>
              Height
              <input
                name="height"
                type="number"
                min={1}
                max={height - y}
                defaultValue={mark?.height ?? 1}
                required
              />
            </label>
          </>
        )}
      </form>
      <footer>
        <Button variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={form}>
          {marking ? 'Apply' : 'Click'}
        </Button>
      </footer>
    </Dialog>
  )
}
