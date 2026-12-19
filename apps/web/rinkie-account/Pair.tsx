import { useState } from 'react'
import { Button, TextField } from '@ghoul/ui'
import { ArrowRight } from 'lucide-react'
import { describe, RequestError } from '../client.ts'
import { inDesktop, signInHere, useAccount, useAccountConfig } from './session.ts'
import { SignIn } from './SignIn.tsx'
import './account.css'

// On the pairing screen: sign in with the Rinkie account that claimed this
// Instance. An unclaimed Instance also asks for its pairing code, which proves
// the person may connect it to their account.
export function AccountPair({
  done,
  claiming,
}: {
  done: () => Promise<unknown>
  claiming: (on: boolean) => void
}) {
  const config = useAccountConfig()
  const account = useAccount(config)
  const [claim, setClaim] = useState(false)
  const needClaim = (on: boolean) => {
    setClaim(on)
    claiming(on)
  }
  const [pairing, setPairing] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!config || inDesktop()) return null
  async function enter(code?: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await signInHere(account, code)
      await done()
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 409 && !code) needClaim(true)
      else {
        // This account sign-in can't return here (revoked or expired): ask for a new one.
        if (cause instanceof RequestError && cause.status === 401 && !code) await account.signOut()
        setError(describe(cause))
      }
    } finally {
      setBusy(false)
    }
  }
  const email = account.session?.user.email ?? 'your account'
  return (
    <section className="rk-stack rk-account-pair" aria-label="Rinkie account">
      {!account.session ? (
        <>
          <p>
            {account.ended
              ? 'Your Rinkie account sign-in ended. Sign in again to continue.'
              : 'Sign in with the Rinkie account this Instance belongs to.'}
          </p>
          {account.problem && <p role="alert">{account.problem}</p>}
          {error && <p role="alert">{error}</p>}
          <SignIn
            methods={account.methods}
            actions={{
              ...account.actions,
              verify: async (email, code) => {
                await account.actions.verify(email, code)
                await enter()
              },
            }}
          />
        </>
      ) : claim ? (
        <form
          className="rk-stack"
          onSubmit={(e) => {
            e.preventDefault()
            void enter(pairing)
          }}
        >
          <p>
            This Instance isn’t connected to a Rinkie account yet. Enter its pairing code to connect
            it to {email}.
          </p>
          <TextField
            autoFocus
            label="Pairing code"
            type="password"
            autoComplete="off"
            required
            value={pairing}
            onChange={(e) => {
              setPairing(e.currentTarget.value)
              setError('')
            }}
          />
          <Button type="submit" disabled={busy || !pairing.trim()}>
            {busy ? 'Connecting…' : 'Connect to my account'}
            <ArrowRight size={16} />
          </Button>
        </form>
      ) : (
        <>
          <p>Signed in as {email}.</p>
          <Button disabled={busy} onClick={() => void enter()}>
            {busy ? 'Signing in…' : 'Continue'}
            <ArrowRight size={16} />
          </Button>
        </>
      )}
      {error && account.session && <p role="alert">{error}</p>}
      {account.session && (
        <Button
          variant="quiet"
          disabled={busy}
          onClick={() => {
            needClaim(false)
            setError('')
            void account.signOut()
          }}
        >
          Use another account
        </Button>
      )}
      {!claim && <p className="rk-account-or">Or use a pairing code</p>}
    </section>
  )
}
