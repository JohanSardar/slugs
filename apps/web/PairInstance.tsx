import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Switch, TextField } from '@ghoul/ui'
import { useAppearance } from './appearance/index.tsx'
import { Mark } from './Mark.tsx'
import type { LaunchState } from './desktop.ts'
import './app.css'

function PairInstance({ setup }: { setup: LaunchState }) {
  const { style, dark, background } = useAppearance()
  const [address, setAddress] = useState(setup.last === 'local' ? '' : (setup.last ?? ''))
  const [pi, setPi] = useState(setup.usePi)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(setup.error)
  async function connect(target: string) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      setError((await window.rinkieDesktop!.connect!(target, pi)).error)
    } catch {
      setError('Couldn’t open this Instance. Check the connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main
      className="rk-app"
      data-desktop={window.rinkieDesktop?.platform}
      style={style}
      data-ghoul={dark ? 'dark' : 'light'}
    >
      {background}
      <div className="rk-welcome">
        <section className="rk-first">
          <Mark size={38} working={busy} />
          <h1>Connect to Rinkie</h1>
          <p>Enter your Instance address to pair this device.</p>
          <form
            className="rk-stack"
            onSubmit={(e) => {
              e.preventDefault()
              void connect(address.trim())
            }}
          >
            <TextField
              autoFocus
              label="Instance address"
              type="url"
              autoComplete="url"
              placeholder="https://rinkie.example.com"
              list="instances"
              value={address}
              required
              onChange={(e) => {
                setAddress(e.currentTarget.value)
                setError(undefined)
              }}
            />
            <datalist id="instances">
              {setup.recent.map((url) => (
                <option key={url} value={url} />
              ))}
            </datalist>
            {error && <p role="alert">{error}</p>}
            <Button type="submit" disabled={busy || !address.trim()}>
              {busy ? 'Connecting…' : 'Connect'}
            </Button>
            <Button
              type="button"
              variant="quiet"
              disabled={busy}
              onClick={() => void connect('local')}
            >
              Use this computer
            </Button>
            {setup.piAvailable && !setup.running && (
              <Switch
                label="Use my existing Pi sign-ins locally"
                checked={pi}
                onChange={() => setPi(!pi)}
              />
            )}
          </form>
        </section>
      </div>
    </main>
  )
}
void window.rinkieDesktop
  ?.setup?.()
  .then((setup) =>
    createRoot(document.getElementById('root')!).render(<PairInstance setup={setup} />),
  )
