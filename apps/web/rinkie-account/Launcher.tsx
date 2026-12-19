import { Button } from '@ghoul/ui'
import { Laptop, Server } from 'lucide-react'
import type { LauncherAccount, LauncherAccountState } from '../desktop.ts'
import { SignIn } from './SignIn.tsx'
import './account.css'

const status = {
  online: 'Online',
  offline: 'Offline',
  elsewhere: 'Only on that computer',
}

// The desktop start window: sign in once, then open any Instance the account claimed.
export function LauncherAccountPanel({
  account,
  bridge,
  busy,
  refresh,
  open,
}: {
  account: LauncherAccountState
  bridge: LauncherAccount
  busy?: string
  refresh: () => Promise<void>
  open: (id: string) => void
}) {
  const check = async (work: Promise<{ error?: string }>) => {
    const result = await work
    if (result.error) throw new Error(result.error)
  }
  if (!account.email)
    return (
      <section className="rk-stack rk-account-pair" aria-label="Rinkie account">
        <p>
          {account.ended
            ? 'Your Rinkie account sign-in ended. Sign in again to find your Instances.'
            : 'Sign in to find the Rinkie Instances you connected to your account.'}
        </p>
        {account.error && <p role="status">{account.error}</p>}
        <SignIn
          methods={account.methods}
          disabled={!!busy}
          actions={{
            send: (email) => check(bridge.sendCode(email)),
            verify: async (email, code) => {
              await check(bridge.verify(email, code))
              await refresh()
            },
            provider: async (kind) => {
              await check(bridge.provider(kind))
              await refresh()
            },
          }}
        />
        <p className="rk-account-or">Or use Rinkie without an account</p>
      </section>
    )
  const list = account.instances ?? []
  return (
    <section className="rk-stack rk-account-pair" aria-labelledby="rk-account-list">
      <h2 id="rk-account-list" className="rk-account-heading">
        Your Instances
      </h2>
      {list.length ? (
        <div className="rk-boot-recent" role="list">
          {list.map((i) => (
            <button
              type="button"
              role="listitem"
              className="rk-row rk-account-row"
              key={i.id}
              disabled={!!busy || i.status === 'elsewhere'}
              onClick={() => open(i.id)}
            >
              {i.address ? <Server size={15} aria-hidden /> : <Laptop size={15} aria-hidden />}
              <span>
                {i.name}
                <small>
                  {i.address ? i.address : i.status === 'online' ? 'This computer' : ''}
                </small>
              </span>
              <small data-status={i.status}>{busy === i.id ? 'Opening…' : status[i.status]}</small>
            </button>
          ))}
        </div>
      ) : (
        <p>
          No Instances are connected to this account yet. Open one and connect it in Settings →
          Devices.
        </p>
      )}
      {account.error && <p role="status">{account.error}</p>}
      <div className="rk-inline">
        <small className="rk-account-who">Signed in as {account.email}</small>
        <div className="rk-spacer" />
        <Button
          variant="quiet"
          size="small"
          disabled={!!busy}
          onClick={async () => {
            await bridge.signOut()
            await refresh()
          }}
        >
          Sign out
        </Button>
      </div>
      <p className="rk-account-or">Or</p>
    </section>
  )
}
