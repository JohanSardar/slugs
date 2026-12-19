import { Button } from '@ghoul/ui'
import { CircleAlert, Play, Square } from 'lucide-react'
import { useState } from 'react'
import type { ExecResult } from '../../../packages/computers/providers.ts'
import { explain, operate } from './io.ts'

type Execution = { command: string } & (ExecResult | { error: string })

export function Shell({ id }: { id: string }) {
  const [command, setCommand] = useState('')
  const [pending, setPending] = useState<AbortController>()
  const [history, setHistory] = useState<Execution[]>([])

  async function run() {
    const request = new AbortController()
    setPending(request)
    try {
      const result = await operate(id, { op: 'exec', command }, request.signal)
      setHistory((rows) => [{ command, ...result }, ...rows])
      setCommand('')
    } catch (cause) {
      const error = request.signal.aborted ? 'Stop requested.' : explain(cause)
      setHistory((rows) => [{ command, error }, ...rows])
    } finally {
      setPending(undefined)
    }
  }

  return (
    <div className="rk-computer-shell">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (command && !pending) void run()
        }}
      >
        <textarea
          aria-label="Shell command"
          placeholder="Run a command…"
          rows={1}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={command}
          readOnly={!!pending}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
        />
        {pending ? (
          <Button
            key="stop"
            size="small"
            variant="quiet"
            onClick={(e) => {
              e.preventDefault()
              pending.abort()
            }}
          >
            <Square size={13} /> Stop
          </Button>
        ) : (
          <Button key="run" size="small" type="submit" disabled={!command}>
            <Play size={13} /> Run
          </Button>
        )}
      </form>
      <p className="rk-computer-note" role="status">
        {pending ? 'Running…' : 'Each command runs in a new shell. Shift + Enter adds a line.'}
      </p>
      <div aria-live="polite">
        {history.map((row, index) => (
          <div className="rk-computer-result" key={history.length - index}>
            <div>
              <pre>$ {row.command}</pre>
              {'exitCode' in row && <span>Exit {row.exitCode}</span>}
            </div>
            {'error' in row ? (
              <p className="rk-computer-problem" role="alert">
                <CircleAlert size={14} aria-hidden />
                <span>{row.error}</span>
              </p>
            ) : (
              <>
                {row.stdout && <pre>{row.stdout}</pre>}
                {row.stderr && (
                  <pre className="rk-computer-error" aria-label="Standard error">
                    {row.stderr}
                  </pre>
                )}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
