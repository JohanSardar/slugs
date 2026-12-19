import { useState, type ReactNode } from 'react'
import { Button } from '@ghoul/ui'
import { CircleAlert, Copy } from 'lucide-react'
import { describe } from '../client.ts'

export function useRequest() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(work: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    run,
    message: error,
    clearError: () => setError(''),
    error: error && <Problem>{error}</Problem>,
  }
}

// Quiet, announced feedback beside the action that failed.
export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert">
      <CircleAlert size={14} aria-hidden />
      <span>{children}</span>
    </p>
  )
}

export function Code({ value, copy = true }: { value: string; copy?: boolean }) {
  const [status, setStatus] = useState('')
  async function copyValue() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('Copied')
    } catch {
      setStatus('Select and copy the code manually.')
    }
  }
  return (
    <div className="oa-line">
      <code>{value}</code>
      {copy && (
        <Button size="small" variant="quiet" onClick={copyValue}>
          <Copy size={14} />
          Copy code
        </Button>
      )}
      <small role="status">{status}</small>
    </div>
  )
}

export function Remove({
  label,
  warning,
  remove,
}: {
  label: string
  warning: string
  remove: () => Promise<void>
}) {
  const [confirm, setConfirm] = useState(false)
  const request = useRequest()
  return confirm ? (
    <div className="oa-stack">
      <p>{warning}</p>
      <div className="oa-line">
        <Button
          size="small"
          variant="quiet"
          disabled={request.busy}
          onClick={() => {
            request.clearError()
            setConfirm(false)
          }}
        >
          Cancel
        </Button>
        <Button
          size="small"
          disabled={request.busy}
          onClick={() =>
            request.run(async () => {
              await remove()
              setConfirm(false)
            })
          }
        >
          {request.busy ? 'Removing…' : label}
        </Button>
      </div>
      {request.error}
    </div>
  ) : (
    <Button variant="quiet" size="small" onClick={() => setConfirm(true)}>
      {label}
    </Button>
  )
}
