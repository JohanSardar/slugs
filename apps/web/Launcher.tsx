import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, ArrowRight, Laptop, Server } from 'lucide-react'
import { LauncherAccountPanel } from './rinkie-account/Launcher.tsx'
import { Button, Switch, TextField } from '@ghoul/ui'
import { useAppearance } from './appearance/index.tsx'
import { Mark } from './Mark.tsx'
import type { LaunchState, LauncherAccountState } from './desktop.ts'
import './app.css'
import './launcher.css'

function Launcher() {
  const { style, dark, background } = useAppearance()
  const [setup, setSetup] = useState<LaunchState>()
  const [remote, showRemote] = useState(false)
  const [pi, usePi] = useState(false)
  const [address, setAddress] = useState('')
  const [error, fail] = useState('')
  const [busy, working] = useState<string>()
  const desktop = window.rinkieDesktop
  const bridge = desktop?.launcherAccount
  const [account, setAccount] = useState<LauncherAccountState>()
  const readAccount = useCallback(async () => {
    if (bridge) setAccount(await bridge.state())
  }, [bridge])
  useEffect(() => {
    void readAccount()
  }, [readAccount])
  useEffect(() => {
    if (!desktop?.setup) return
    void desktop.setup().then((s) => {
      setSetup(s)
      usePi(s.usePi)
      fail(s.error || '')
      if (s.last && s.last !== 'local') setAddress(s.last)
    })
  }, [desktop])
  async function launch(target: string, id?: string) {
    if (!desktop?.connect || busy) return
    fail('')
    working(id ?? target)
    try {
      const result = id && bridge ? await bridge.open(id) : await desktop.connect(target, pi)
      if (result.error) fail(result.error)
    } catch {
      fail('Couldn’t open this Instance. Check the connection and try again.')
    } finally {
      working(undefined)
    }
  }
  return (
    <main className="rk-app rk-boot" style={style} data-ghoul={dark ? 'dark' : 'light'}>
      {background}
      <div className="rk-welcome">
        <section className="rk-first">
          <Mark size={42} working={!!busy} />
          <h1>{remote ? 'Connect to an Instance' : 'Welcome to Rinkie'}</h1>
          {!desktop?.setup ? (
            <p>Open Rinkie on your computer to choose an Instance.</p>
          ) : (
            setup &&
            (remote ? (
              <form
                className="rk-stack"
                onSubmit={(e) => {
                  e.preventDefault()
                  void launch(address.trim())
                }}
              >
                <p>
                  Use the address of a Rinkie server you trust. Your conversations and files stay on
                  that server.
                </p>
                <TextField
                  label="Instance address"
                  type="url"
                  autoComplete="url"
                  autoFocus
                  value={address}
                  placeholder="https://rinkie.example.com"
                  required
                  onChange={(e) => setAddress(e.currentTarget.value)}
                />
                {setup.recent.length > 0 && (
                  <div className="rk-boot-recent">
                    {setup.recent.map((url) => (
                      <button
                        type="button"
                        className="rk-row"
                        key={url}
                        onClick={() => setAddress(url)}
                      >
                        <Server size={15} />
                        <span>{url}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="rk-inline">
                  <Button
                    type="button"
                    variant="quiet"
                    disabled={!!busy}
                    onClick={() => {
                      fail('')
                      showRemote(false)
                    }}
                  >
                    <ArrowLeft size={15} />
                    Back
                  </Button>
                  <div className="rk-spacer" />
                  <Button type="submit" disabled={!!busy || !address.trim()}>
                    {busy ? 'Connecting…' : 'Connect'}
                    <ArrowRight size={16} />
                  </Button>
                </div>
              </form>
            ) : (
              <div className="rk-stack">
                {account?.configured && (
                  <LauncherAccountPanel
                    account={account}
                    bridge={bridge!}
                    busy={busy}
                    refresh={readAccount}
                    open={(id) => void launch('', id)}
                  />
                )}
                <p>
                  Keep conversations, files and settings on this{' '}
                  {desktop.platform === 'darwin' ? 'Mac' : 'computer'}. Only the models and services
                  you choose receive requests.
                </p>
                {setup.piAvailable && !setup.running && (
                  <Switch
                    label="Use my existing Pi sign-ins"
                    checked={pi}
                    onChange={() => usePi(!pi)}
                  />
                )}
                <Button disabled={!!busy} onClick={() => void launch('local')}>
                  <Laptop size={17} />
                  {busy === 'local'
                    ? 'Opening Rinkie…'
                    : setup.running
                      ? 'Return to local Instance'
                      : desktop.platform === 'darwin'
                        ? 'Run on this Mac'
                        : 'Run on this computer'}
                </Button>
                <Button
                  disabled={!!busy}
                  variant="quiet"
                  onClick={() => {
                    fail('')
                    showRemote(true)
                  }}
                >
                  <Server size={16} />
                  Connect to an existing Instance
                  <ArrowRight size={15} />
                </Button>
              </div>
            ))
          )}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Launcher />)
