import { useCallback, useEffect, useState } from 'react'
import { Button } from '@ghoul/ui'
import { ExternalLink, Server, UserRound } from 'lucide-react'
import {
  isLoopback,
  listInstances,
  type RegisteredInstance,
  removeInstance,
} from '../../../packages/access/supabase.ts'
import { api, post, useApp } from '../client.ts'
import { Remove, useRequest } from '../accounts/common.tsx'
import { inDesktop, type InstanceAccount, useAccount, useAccountConfig } from './session.ts'
import { SignIn } from './SignIn.tsx'
import './account.css'

// Settings → Devices. Connect this Instance to a Rinkie account so the owner's
// other devices can find it and sign in. Hidden when the Instance has no account service.
export function AccountPanel() {
  const { state } = useApp()
  const config = useAccountConfig()
  const account = useAccount(config)
  const [info, setInfo] = useState<InstanceAccount>()
  const [others, setOthers] = useState<RegisteredInstance[]>()
  const request = useRequest()
  const desktop = inDesktop()
  const read = useCallback(() => api<InstanceAccount>('account').then(setInfo), [])
  useEffect(() => {
    void read().catch(() => {})
  }, [read, state.cursor])
  const user = account.session?.user
  const mine = !!info?.claim && !!user && info.claim.subject === user.id
  useEffect(() => {
    if (!mine || !info || !config) return
    let live = true
    // Keep this address current in the registry, then list the owner's other Instances.
    void account
      .register(info)
      .then(() => account.current())
      .then((now) => now && listInstances(config, now))
      .then((list) => live && list && setOthers(list.filter((i) => i.id !== info.claim!.instance)))
      .catch(() => live && setOthers(undefined))
    return () => {
      live = false
    }
  }, [mine, info?.claim?.instance, config])
  if (!config || !info?.enabled) return null
  const self = state.devices.find((d) => d.id === state.device)

  async function connect() {
    if (desktop) {
      const result = await window.rinkieDesktop!.account!.claim()
      if (result.error) throw new Error(result.error)
      return read()
    }
    const grant = await account.grantHere()
    const done = await post<{ claim: InstanceAccount['claim'] }>('account/claim', { grant })
    const next = { ...info!, claim: done.claim }
    setInfo(next)
    await account.register(next).catch(() => {})
  }

  const disconnect = info.claim && (
    <Remove
      label="Disconnect"
      warning="Disconnect this Instance from the Rinkie account? Devices already signed in stay until you revoke them below. New account sign-ins stop working here."
      remove={async () => {
        const id = info.claim!.instance
        await api('account', 'DELETE')
        const now = mine ? await account.current().catch(() => undefined) : undefined
        if (now) await removeInstance(config, now, id).catch(() => {})
        await read()
      }}
    />
  )
  return (
    <section className="oa-stack rk-account-panel" aria-labelledby="rk-account-title">
      <div className="oa-line">
        <UserRound size={17} aria-hidden />
        <strong className="oa-grow" id="rk-account-title">
          Rinkie account
        </strong>
      </div>
      <div className="oa-line">
        <p className="oa-grow">
          {info.claim
            ? `Connected to ${info.claim.email ?? 'a Rinkie account'}. Sign in with it on your other devices to open this Instance. Conversations and files stay here.`
            : 'Connect this Instance to your Rinkie account to find it and sign in from your other devices. Conversations and files stay here.'}
        </p>
        {disconnect}
      </div>
      {desktop ? (
        <div className="oa-line">
          {!info.claim && (
            <Button size="small" disabled={request.busy} onClick={() => request.run(connect)}>
              {request.busy ? 'Connecting…' : 'Connect to my account'}
            </Button>
          )}
          <Button
            size="small"
            variant="quiet"
            onClick={() => window.rinkieDesktop?.switchInstance()}
          >
            Manage account in the start window
          </Button>
        </div>
      ) : !user ? (
        <>
          {account.ended && <p>Your Rinkie account sign-in ended. Sign in again.</p>}
          {account.problem && <p role="alert">{account.problem}</p>}
          <SignIn methods={account.methods} actions={account.actions} />
        </>
      ) : (
        <>
          <div className="oa-line">
            <small className="oa-grow">
              Signed in as {user.email ?? 'your account'} in this browser.
              {info.claim && !mine && ' This Instance belongs to a different Rinkie account.'}
            </small>
            {self?.account ? (
              <Remove
                label="Sign out"
                warning="Sign out of your Rinkie account? This browser also leaves this Instance until you sign in again."
                remove={async () => {
                  await api('devices/' + encodeURIComponent(self.id), 'DELETE')
                  await account.signOut()
                  location.reload()
                }}
              />
            ) : (
              <Button
                size="small"
                variant="quiet"
                disabled={request.busy}
                onClick={() => void account.signOut()}
              >
                Sign out
              </Button>
            )}
          </div>
          {!info.claim && (
            <div className="oa-line">
              <Button size="small" disabled={request.busy} onClick={() => request.run(connect)}>
                {request.busy ? 'Connecting…' : 'Connect this Instance'}
              </Button>
            </div>
          )}
        </>
      )}
      {request.error}
      {mine && others && others.length > 0 && (
        <>
          <strong id="rk-account-others">Your other Instances</strong>
          <div className="oa-stack" role="list" aria-labelledby="rk-account-others">
            {others.map((other) => {
              const reachable = !!other.address && !isLoopback(other.address)
              return (
                <div key={other.id} role="listitem" className="oa-item oa-line">
                  <Server size={16} aria-hidden />
                  <div className="oa-grow">
                    <strong>{other.name}</strong>
                    <small>{reachable ? other.address : 'Only on that computer'}</small>
                  </div>
                  {reachable && (
                    <a href={other.address!} rel="noreferrer">
                      Open
                      <ExternalLink size={13} aria-hidden />
                    </a>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
