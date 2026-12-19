import { computerName } from './name.ts'
import { ActionMenu, Button, Dialog, IconButton, TextField } from '@ghoul/ui'
import {
  ArrowRight,
  ArrowUp,
  CircleAlert,
  Copy,
  Download,
  Ellipsis,
  FileText,
  Folder,
  Paperclip,
  RefreshCw,
  Upload,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Entry } from '../../../packages/computers/providers.ts'
import { useApp } from '../client.ts'
import { Field, Select } from '../ghoul/index.ts'
import { explain, type Computer, fileFromBase64, operate, type Attach } from './io.ts'

const child = (folder: string, name: string) => folder.replace(/\/+$/, '') + '/' + name

function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })
}

export function Files({ computer, attach }: { computer: Computer; attach: Attach }) {
  const { active, toast, state } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [folder, setFolder] = useState(computer.location === 'docker' ? '/root' : '/')
  const [path, setPath] = useState(folder)
  const [entries, setEntries] = useState<Entry[]>()
  const [revision, reload] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [transfer, setTransfer] = useState<File[] | string>()
  const [drag, setDrag] = useState(false)
  const { id } = computer
  const destinations = state.computers.filter((c) => c.id !== id && c.location !== 'unconfigured')

  useEffect(() => {
    const controller = new AbortController()
    setEntries(undefined)
    setError('')
    operate(id, { op: 'list', path: folder }, controller.signal)
      .then(({ entries }) => {
        if (!controller.signal.aborted)
          setEntries(
            entries.toSorted(
              (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name),
            ),
          )
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(explain(cause))
      })
    return () => controller.abort()
  }, [id, folder, revision])

  function browse(next: string) {
    setPath(next)
    setFolder(next)
    if (next === folder) reload((n) => n + 1)
  }

  async function read(name: string, toChat: boolean) {
    setError('')
    setBusy(toChat ? 'Attaching…' : 'Downloading…')
    try {
      const { base64 } = await operate(id, { op: 'read', path: child(folder, name) })
      const file = fileFromBase64(name, base64)
      if (toChat) await attach(file)
      else {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(file)
        link.download = name
        link.click()
        URL.revokeObjectURL(link.href)
      }
    } catch (cause) {
      setError(explain(cause))
    } finally {
      setBusy('')
    }
  }

  function choose(files: FileList | null) {
    if (files?.length) setTransfer(Array.from(files))
    if (input.current) input.current.value = ''
  }

  const parent = folder.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/'

  return (
    <div
      className="rk-computer-files"
      data-drag={drag}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
          setDrag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setDrag(false)
        choose(e.dataTransfer.files)
      }}
    >
      <form
        className="rk-computer-tools"
        onSubmit={(e) => {
          e.preventDefault()
          browse(path)
        }}
      >
        <IconButton
          size="small"
          variant="quiet"
          label="Parent folder"
          title="Parent folder"
          onClick={() => browse(parent)}
          disabled={folder === '/'}
        >
          <ArrowUp size={15} />
        </IconButton>
        <input
          aria-label="Folder path"
          required
          value={path}
          spellCheck={false}
          onChange={(e) => setPath(e.target.value)}
        />
        <IconButton
          type="submit"
          size="small"
          variant="quiet"
          label={path === folder ? 'Refresh folder' : 'Open folder'}
          title={path === folder ? 'Refresh folder' : 'Open folder'}
        >
          {path === folder ? <RefreshCw size={14} /> : <ArrowRight size={15} />}
        </IconButton>
        <Button size="small" variant="quiet" onClick={() => input.current?.click()}>
          <Upload size={14} /> Upload
        </Button>
        <input type="file" multiple hidden ref={input} onChange={(e) => choose(e.target.files)} />
      </form>
      {error && (
        <p className="rk-computer-problem" role="alert">
          <CircleAlert size={14} aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {busy && (
        <p className="rk-computer-note" role="status">
          {busy}
        </p>
      )}
      {!entries && !error && (
        <p className="rk-computer-note" role="status">
          Opening folder…
        </p>
      )}
      {entries?.length === 0 && (
        <p className="rk-computer-note">This folder is empty. Drop files here to upload.</p>
      )}
      {entries?.map(({ name, directory }) => (
        <div className="rk-computer-file" key={name}>
          {directory ? (
            <Button size="small" variant="quiet" onClick={() => browse(child(folder, name))}>
              <Folder size={15} /> {name}
            </Button>
          ) : (
            <>
              <span>
                <FileText size={15} />
                {name}
              </span>
              <IconButton
                size="small"
                variant="quiet"
                label={'Download ' + name}
                title="Download"
                disabled={!!busy}
                onClick={() => read(name, false)}
              >
                <Download size={14} />
              </IconButton>
              <ActionMenu
                size="small"
                label={'File actions for ' + name}
                trigger={<Ellipsis size={16} />}
                items={[
                  {
                    label: 'Attach to ' + active.title,
                    icon: <Paperclip />,
                    disabled: !!busy,
                    onSelect: () => read(name, true),
                  },
                  ...(destinations.length
                    ? [
                        {
                          label: 'Copy to Computer…',
                          icon: <Copy />,
                          onSelect: () => setTransfer(name),
                        },
                      ]
                    : []),
                ]}
              />
            </>
          )}
        </div>
      ))}
      {transfer && (
        <Transfer
          source={transfer}
          computer={computer}
          destinations={destinations}
          folder={folder}
          close={() => setTransfer(undefined)}
          changed={() => reload((n) => n + 1)}
          done={(target) => {
            toast('Copied to ' + computerName(target, state))
            setTransfer((open) => (open === transfer ? undefined : open))
          }}
        />
      )}
    </div>
  )
}

type TransferProps = {
  computer: Computer
  folder: string
  source: File[] | string
  destinations: Computer[]
  close(): void
  changed(): void
  done(target: Computer): void
}

function Transfer({ computer, folder, source, destinations, close, done, changed }: TransferProps) {
  const form = useId()
  const { toast, refresh, state } = useApp()
  const copy = typeof source === 'string'
  const single = copy || source.length === 1
  const [targetId, setTarget] = useState('')
  const target = copy ? destinations.find((c) => c.id === targetId) : computer
  const [path, setPath] = useState(
    copy ? child(folder, source) : single ? child(folder, source[0].name) : folder,
  )
  const [current, setCurrent] = useState('')
  const [error, setError] = useState('')
  const [completed, setCompleted] = useState(0)
  const dismissed = useRef(false)

  function dismiss() {
    dismissed.current = true
    close()
  }

  async function send(destination: Computer) {
    setError('')
    try {
      if (copy) {
        setCurrent(source)
        const { base64 } = await operate(computer.id, { op: 'read', path: child(folder, source) })
        await operate(destination.id, { op: 'write', path, base64 })
        void refresh().catch((cause) => toast(explain(cause)))
      } else {
        for (const file of source.slice(completed)) {
          setCurrent(file.name)
          await operate(destination.id, {
            op: 'write',
            path: single ? path : child(path, file.name),
            base64: await encode(file),
          })
          setCompleted((n) => n + 1)
        }
      }
      done(destination)
    } catch (cause) {
      if (dismissed.current) toast(explain(cause))
      else setError(explain(cause))
      setCurrent('')
    } finally {
      if (!copy) changed()
    }
  }

  return (
    <Dialog
      open
      title={copy ? 'Copy to Computer' : 'Upload to ' + computerName(computer, state)}
      onClose={dismiss}
    >
      <div className="rk-computer-form">
        {/* Enter on the destination selector must not submit a file replacement. */}
        {copy ? (
          <Field label="Destination">
            <Select
              block
              label="Destination"
              placeholder="Choose a Computer"
              disabled={!!current}
              value={targetId}
              onChange={setTarget}
              options={destinations.map((c) => ({
                value: c.id,
                label: computerName(c, state),
                detail: c.state,
              }))}
            />
          </Field>
        ) : (
          !single && (
            <div>
              {completed > 0 && (
                <p>
                  {completed} of {source.length} uploaded
                </p>
              )}
              {source
                .slice(completed)
                .map((f) => f.name)
                .join(', ')}
            </div>
          )
        )}
        <form
          id={form}
          onSubmit={(e) => {
            e.preventDefault()
            if (target && !current) void send(target)
          }}
        >
          <TextField
            label={single ? 'File path' : 'Folder path'}
            required
            readOnly={!!current}
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
        </form>
        <div className="rk-computer-note">
          {target &&
            target.state !== 'running' &&
            (target.mode === 'manual'
              ? 'Wake this Computer first. '
              : target.state === 'sleeping'
                ? 'Copying will wake this Computer. '
                : 'Copying will try to reconnect. ')}
          Files at the destination with the same name will be replaced.
        </div>
        {current && <div role="status">Copying {current}…</div>}
        {error && (
          <p className="rk-computer-problem" role="alert">
            <CircleAlert size={14} aria-hidden />
            <span>{error}</span>
          </p>
        )}
      </div>
      <footer>
        <Button variant="quiet" onClick={dismiss}>
          {current ? 'Close' : 'Cancel'}
        </Button>
        <Button
          type="submit"
          form={form}
          disabled={
            !!current ||
            !target ||
            !path ||
            (target.mode === 'manual' && target.state !== 'running')
          }
        >
          {copy ? 'Copy' : 'Upload'}
        </Button>
      </footer>
    </Dialog>
  )
}
