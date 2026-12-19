import { Button, TextField } from '@ghoul/ui'
import { useEffect, useState, type ReactNode } from 'react'
import { api, RequestError } from '../client.ts'
import { Segmented } from '../ghoul/index.ts'

type Status = { ready: boolean; host: string | null; serverVersion?: string; note: string }
const path = 'computers/setup/docker'
const changes = new EventTarget()

export function DockerHost({
  disabled,
  onReady,
  customize,
  children,
}: {
  disabled: boolean
  onReady?(ready: boolean): void
  customize?(): void
  children?: ReactNode
}) {
  const [status, setStatus] = useState<Status>()
  const [editing, setEditing] = useState(false)
  const [remote, setRemote] = useState(false)
  const [address, setAddress] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const ready = !!status?.ready && !editing && !pending

  useEffect(() => onReady?.(ready), [ready, onReady])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const update = (event: Event) => {
      controller.abort()
      setStatus((event as CustomEvent<Status>).detail)
      setEditing(false)
      setError('')
    }
    changes.addEventListener('host', update)
    setStatus(undefined)
    setError('')
    void api<Status>(path, 'GET', undefined, signal).then(
      (result) => {
        if (!signal.aborted) setStatus(result)
      },
      () => {
        if (!signal.aborted) setError('Couldn’t check Docker. Try again.')
      },
    )
    return () => {
      controller.abort()
      changes.removeEventListener('host', update)
    }
  }, [attempt])
  useEffect(() => {
    setRemote(!!status?.host)
    setAddress(status?.host ?? '')
  }, [status, editing])

  async function connect() {
    if (pending || disabled || (remote && !address.trim())) return
    setPending(true)
    setError('')
    try {
      const result = await api<Status>(path, 'PATCH', { host: remote ? address.trim() : null })
      changes.dispatchEvent(new CustomEvent('host', { detail: result }))
    } catch (cause) {
      setError(
        cause instanceof RequestError && cause.status === 400
          ? cause.message
          : 'Couldn’t update Docker. Try again.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="rk-docker-host" aria-label="Docker Host">
      <span
        className="rk-computer-note"
        role="status"
        hidden={ready && !!customize && !status?.host}
      >
        {pending
          ? 'Connecting…'
          : status?.ready
            ? status.host?.replace(/^ssh:\/\//, '') || 'This Instance'
            : (status?.note ?? (error || 'Checking host…'))}
      </span>
      {ready ? (
        <div className="rk-computer-tools">
          {children}
          <Button
            type="button"
            variant="quiet"
            size="small"
            disabled={disabled}
            hidden={!!customize}
            onClick={() => setEditing(true)}
          >
            Change host
          </Button>
        </div>
      ) : status ? (
        <>
          <div inert={pending || disabled}>
            <Segmented
              label="Docker location"
              value={remote ? 'remote' : 'local'}
              options={[
                { value: 'local', label: 'This Instance' },
                { value: 'remote', label: 'Remote VPS' },
              ]}
              onChange={(value) => {
                setRemote(value === 'remote')
                setError('')
              }}
            />
          </div>
          {remote && (
            <TextField
              label="SSH address"
              placeholder="ssh://hostinger-vps"
              value={address}
              readOnly={pending || disabled}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                setAddress(event.target.value)
                setError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void connect()
                }
              }}
            />
          )}
          <span className="rk-computer-note">
            All Docker Computers share this host. Files stay where they are.
          </span>
          {error && (
            <span role="alert" className="rk-computer-problem">
              {error}
            </span>
          )}
          <div className="rk-computer-tools">
            <Button
              type="button"
              size="small"
              disabled={disabled || pending || (remote && !address.trim())}
              onClick={connect}
            >
              Connect
            </Button>
            {editing && (
              <Button
                type="button"
                variant="quiet"
                size="small"
                disabled={pending}
                onClick={() => {
                  setEditing(false)
                  setError('')
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </>
      ) : (
        error && (
          <Button type="button" size="small" onClick={() => retry(attempt + 1)}>
            Try again
          </Button>
        )
      )}
      {customize && (
        <Button
          type="button"
          variant="quiet"
          size="small"
          disabled={disabled || pending}
          onClick={customize}
        >
          More options
        </Button>
      )}
    </section>
  )
}
