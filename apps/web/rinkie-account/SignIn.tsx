import { useState } from 'react'
import { Button, TextField } from '@ghoul/ui'
import { ArrowLeft, ArrowRight, Mail } from 'lucide-react'
import type { Provider } from '../../../packages/access/supabase.ts'
import { describe } from '../client.ts'

export type SignInActions = {
  send(email: string): Promise<void>
  verify(email: string, code: string): Promise<void>
  provider?(kind: 'apple' | 'google'): Promise<void>
}
// Continue with Apple, Google or an emailed code. Each method appears only when
// the Rinkie account project enables it. `provider` is left out where the page
// cannot leave its own address.
export function SignIn({
  methods,
  actions,
  disabled,
}: {
  methods: Provider[] | undefined
  actions: SignInActions
  disabled?: boolean
}) {
  const provider = actions.provider
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  async function run(name: string, work: () => Promise<void>) {
    if (busy) return
    setBusy(name)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setBusy('')
    }
  }
  if (!methods) return <p role="status">Checking sign-in options…</p>
  const off = disabled || !!busy
  if (sent)
    return (
      <form
        className="rk-stack"
        onSubmit={(e) => {
          e.preventDefault()
          void run('verify', () => actions.verify(sent, code))
        }}
      >
        <p>Enter the code we sent to {sent}.</p>
        <TextField
          autoFocus
          label="Code"
          autoComplete="one-time-code"
          inputMode="numeric"
          required
          value={code}
          onChange={(e) => {
            setCode(e.currentTarget.value)
            setError('')
          }}
        />
        {error && <p role="alert">{error}</p>}
        <div className="rk-inline">
          <Button
            type="button"
            variant="quiet"
            disabled={off}
            onClick={() => {
              setSent('')
              setCode('')
              setError('')
            }}
          >
            <ArrowLeft size={15} />
            Back
          </Button>
          <div className="rk-spacer" />
          <Button
            type="button"
            variant="quiet"
            disabled={off}
            onClick={() => void run('resend', () => actions.send(sent))}
          >
            {busy === 'resend' ? 'Sending…' : 'Send again'}
          </Button>
          <Button type="submit" disabled={off || !code.trim()}>
            {busy === 'verify' ? 'Signing in…' : 'Sign in'}
            <ArrowRight size={16} />
          </Button>
        </div>
      </form>
    )
  const external = provider ? methods.filter((m) => m !== 'email') : []
  return (
    <div className="rk-stack">
      {external.map((kind) => (
        <Button
          key={kind}
          variant="quiet"
          disabled={off}
          onClick={() => void run(kind, () => provider!(kind))}
        >
          {busy === kind
            ? 'Opening…'
            : kind === 'apple'
              ? 'Continue with Apple'
              : 'Continue with Google'}
        </Button>
      ))}
      {methods.includes('email') && (
        <form
          className="rk-stack"
          onSubmit={(e) => {
            e.preventDefault()
            const address = email.trim()
            void run('send', async () => {
              await actions.send(address)
              setSent(address)
            })
          }}
        >
          <TextField
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.currentTarget.value)
              setError('')
            }}
          />
          <Button type="submit" variant="quiet" disabled={off || !email.trim()}>
            <Mail size={15} />
            {busy === 'send' ? 'Sending code…' : 'Continue with email'}
          </Button>
        </form>
      )}
      {!methods.length && <p>Sign-in isn’t available for this account service yet.</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
