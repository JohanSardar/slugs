import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { LocalModel } from '../../../packages/contracts/index.ts'
import type { AuthEvent, AuthPrompt } from '@earendil-works/pi-ai'
import { Button, TextField } from '@ghoul/ui'
import { ArrowUpRight, KeyRound, LogIn } from 'lucide-react'
import { api, describe, post, RequestError, type Catalog } from '../client.ts'
import { Disclosure } from '../ghoul/index.ts'
import { ChoiceMenu } from './choice.tsx'
import { Code, Problem, Remove, useRequest } from './common.tsx'

type Props = Catalog & { refresh: () => Promise<void>; onDraft?: (dirty: boolean) => void }
type Login = { events: AuthEvent[]; prompt?: AuthPrompt; state: 'active' | 'ready' | 'failed' }

function reveal(node: HTMLElement | null) {
  node?.scrollIntoView({ block: 'nearest' })
}

export function Models({ models, providers, refresh, onDraft }: Props) {
  const [selected, select] = useState('')
  const provider = providers.find((p) => p.id === selected)
  const connected = providers.filter((p) => p.connected || p.local?.restricted)
  const [login, setLogin] = useState('')
  const active = useRef<string | null>(null)
  const request = useRequest()
  const [status, setStatus] = useState('')
  const path = 'models/' + encodeURIComponent(selected)
  useEffect(() => {
    active.current = null
    return () => {
      if (active.current) void api(active.current, 'DELETE').catch(() => {})
      active.current = 'closed'
    }
  }, [])
  async function signIn() {
    setStatus('')
    const { id } = await post<{ id: string }>(path + '/login', {})
    const url = 'login/' + encodeURIComponent(id)
    if (active.current === 'closed') {
      await api(url, 'DELETE')
      return
    }
    active.current = url
    setLogin(url)
  }
  async function finish(state: Login['state']) {
    if (active.current !== login) return
    try {
      await api(login, 'DELETE')
    } catch (cause) {
      if (!(cause instanceof RequestError && cause.status === 404)) throw cause
    }
    active.current = null
    setLogin('')
    if (state === 'failed') setStatus('Sign-in failed. Try again.')
    if (state === 'ready') {
      setStatus('Signed in to ' + provider?.name + '.')
      await request.run(refresh)
    }
  }
  return (
    <div className="oa">
      <div className="oa-stack">
        <strong>Model provider</strong>
        <ChoiceMenu
          label="Model provider"
          value={selected}
          disabled={!!login || request.busy}
          options={[
            ['', 'Choose a provider'],
            ...providers
              .toSorted((a, b) => Number(!!b.local) - Number(!!a.local))
              .map((p): [string, string] => [
                p.id,
                (p.local ? 'Local model (OpenAI-compatible)' : p.name) +
                  (p.connected ? (p.local ? ' · Saved' : ' (connected)') : ''),
              ]),
          ]}
          onChange={(id) => {
            request.clearError()
            select(id)
            setStatus('')
          }}
        />
      </div>
      {provider &&
        (provider.local ? (
          <LocalSetup
            settings={provider.local}
            onDraft={onDraft}
            connected={provider.connected}
            request={request}
            clear={() => setStatus('')}
            saved={async () => {
              setStatus('Local model saved. Sending a message checks access.')
              await refresh()
            }}
          />
        ) : login ? (
          <SignIn path={login} finish={finish} />
        ) : (
          <div key={selected} className="oa-stack">
            {provider.oauth && (
              <div>
                <Button variant="quiet" disabled={request.busy} onClick={() => request.run(signIn)}>
                  <LogIn size={16} />
                  Sign in with {provider.name}
                </Button>
              </div>
            )}
            {/* Pi 1.10 exposes only OAuth for Codex. The provider wire format has no apiKey flag. */}
            {selected !== 'openai-codex' && (
              <form
                className="oa-stack"
                onSubmit={(event) => {
                  event.preventDefault()
                  const form = event.currentTarget
                  const key = new FormData(form).get('key')
                  void request.run(async () => {
                    setStatus('')
                    await post(path + '/key', { key })
                    form.reset()
                    setStatus('API key saved for ' + provider.name + '.')
                    await refresh()
                  })
                }}
              >
                <TextField
                  type="password"
                  label={provider.connected ? 'Replace credentials with an API key' : 'API key'}
                  name="key"
                  autoComplete="new-password"
                  pattern=".*\S.*"
                  disabled={request.busy}
                  required
                />
                <div>
                  <Button disabled={request.busy} type="submit">
                    <KeyRound size={15} />
                    {request.busy ? 'Working…' : 'Save key'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        ))}
      {(status || request.message) && (
        <div className="oa-stack" ref={provider?.local ? reveal : undefined}>
          {status && <p role="status">{status}</p>}
          {request.error}
        </div>
      )}
      <div className="oa-line">
        <strong className="oa-grow">
          {connected.some((p) => p.local) ? 'Configured providers' : 'Connected providers'}
        </strong>
        <Button
          variant="quiet"
          size="small"
          disabled={request.busy}
          onClick={() => request.run(refresh)}
        >
          Refresh
        </Button>
      </div>
      {!connected.length && (
        <p>
          {providers.length
            ? 'Connect a provider to see its models here.'
            : 'No providers available. Refresh to try again.'}
        </p>
      )}
      {connected.map((p) => {
        const options = models.filter((m) => m.provider === p.id)
        return (
          <div key={p.local?.revision ?? p.id} className="oa-item oa-stack">
            <div className="oa-line">
              <strong className="oa-grow">{p.local ? p.local.model : p.name}</strong>
              {!login && !request.busy && (
                <Remove
                  label="Disconnect"
                  warning={
                    p.local
                      ? 'Disconnect this model and remove its saved key? Rinks using it may lose access.'
                      : 'Remove saved credentials for ' +
                        p.name +
                        '? Rinks using this provider may lose access.'
                  }
                  remove={async () => {
                    await api(
                      'models/' + encodeURIComponent(p.id),
                      'DELETE',
                      p.local ? { revision: p.local.revision } : undefined,
                    )
                    setStatus(
                      p.local
                        ? 'Local model disconnected.'
                        : 'Saved credentials removed. Rinkie may still have access through its server settings.',
                    )
                    await refresh()
                  }}
                />
              )}
            </div>
            {p.local && <small>Local model · {p.local.address}</small>}
            {p.local?.restricted ? (
              <small>Finish setup on the computer running Rinkie.</small>
            ) : !options.length ? (
              <small>No models available.</small>
            ) : (
              <Disclosure summary={options.length === 1 ? '1 model' : options.length + ' models'}>
                {options.map((m) => (
                  <div key={m.id} className="oa-model">
                    <strong>{p.local && !p.local.managed ? 'Model ID' : m.name}</strong>
                    <small>{p.local && !p.local.managed ? m.name : m.id}</small>
                    <small>
                      {[
                        m.contextWindow ? m.contextWindow.toLocaleString() + ' tokens' : '',
                        p.local ? 'Reasoning ' + m.efforts.join(', ') : m.efforts.join(', '),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </div>
                ))}
              </Disclosure>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function LocalSetup({
  settings,
  connected,
  request,
  clear,
  saved,
  cancel,
  disconnect,
  onDraft,
}: {
  onDraft?: Props['onDraft']
  settings: LocalModel
  connected: boolean
  request: ReturnType<typeof useRequest>
  clear: () => void
  disconnect?: ReactNode
  cancel?: () => void
  saved: () => Promise<void>
}) {
  const [draft, edit] = useState<LocalModel>()
  const dirty = !!draft
  useEffect(() => {
    if (!dirty || !onDraft) return
    onDraft(true)
    return () => onDraft(false)
  }, [dirty, onDraft])
  const current = draft ?? settings
  const { revision, managed, address, model, loopback, hasKey, override } = current
  const changed = settings.revision !== revision
  const host =
    window.rinkieDesktop?.localInstance && window.rinkieDesktop.platform === 'darwin'
      ? 'this Mac'
      : 'the computer running Rinkie at ' + location.host
  const retain = !managed && hasKey && address === settings.address && !changed
  const { busy } = request
  const action =
    connected || settings.restricted
      ? managed
        ? 'Save key'
        : 'Save changes'
      : settings.model
        ? 'Reconnect'
        : 'Save model'
  function save(key?: FormDataEntryValue | null) {
    if (busy || changed) return
    void request.run(async () => {
      clear()
      await post('models/local', { revision, key, ...(managed ? {} : { address, model }) })
      edit(undefined)
      await saved()
    })
  }
  return (
    <form
      className="oa-stack"
      key={revision}
      onChange={() => {
        request.clearError()
        clear()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        save(new FormData(e.currentTarget).get('key'))
      }}
    >
      {managed ? (
        <small>
          {model} at {address}. Rinkie sets this address and model. A loopback address points to{' '}
          {host}.
        </small>
      ) : (
        <>
          <small>
            {loopback
              ? 'Enter the API address of your model server. Localhost means ' + host + '.'
              : 'Rinkie runs at ' +
                location.host +
                '. Use a public HTTPS model server or configure a private address in Rinkie.'}
          </small>
          {current.restricted && (
            <Problem>
              This address has to be set up on the computer that runs Rinkie. Ask the person who
              manages it, or enter a public HTTPS address.
            </Problem>
          )}
          <TextField
            label="Base URL"
            name="address"
            type="url"
            placeholder={loopback ? 'http://127.0.0.1:8080/v1' : 'https://example.com/v1'}
            autoComplete="off"
            spellCheck={false}
            required
            disabled={busy}
            value={address ?? ''}
            onChange={(e) => edit({ ...current, address: e.target.value })}
          />
          <TextField
            label="Model ID"
            name="model"
            placeholder="Exact ID from your server"
            autoComplete="off"
            spellCheck={false}
            required
            pattern=".*\S.*"
            disabled={busy}
            value={model ?? ''}
            onChange={(e) => edit({ ...current, model: e.target.value })}
          />
        </>
      )}
      <TextField
        type="password"
        name="key"
        key={address}
        autoComplete="new-password"
        disabled={busy}
        onChange={() => edit(current)}
        label={
          managed && connected ? (hasKey ? 'Replace API key' : 'API key') : 'API key (optional)'
        }
        required={managed && connected}
        placeholder={retain ? 'Leave blank to keep the saved key' : undefined}
      />
      <small>The model server receives conversation context and tool results.</small>
      {connected && !changed && (model !== settings.model || address !== settings.address) && (
        <small>Existing Rinks keep their selection. Choose the new model in chat or Setup.</small>
      )}
      {changed && !busy ? (
        <>
          <Problem>Local settings changed. Your edits are still here.</Problem>
          <div>
            <Button
              variant="quiet"
              onClick={() => {
                request.clearError()
                edit(undefined)
              }}
            >
              Load latest settings
            </Button>
          </div>
        </>
      ) : (
        <div className={cancel ? 'rk-connect-footer' : 'oa-line'}>
          {disconnect}
          {cancel && (
            <Button variant="quiet" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : cancel ? 'Save' : action}
          </Button>
          {managed && override && (
            <Button variant="quiet" disabled={busy} onClick={() => save()}>
              Use server settings
            </Button>
          )}
        </div>
      )}
    </form>
  )
}

export function SignIn({
  path,
  finish,
}: {
  path: string
  finish: (state: Login['state']) => Promise<void>
}) {
  const [login, setLogin] = useState<Login>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  const [sending, setSending] = useState(false)
  const complete = useRef(finish)
  useEffect(() => {
    complete.current = finish
  })
  useEffect(() => {
    if (sending) return
    const controller = new AbortController()
    let timer: number
    async function check() {
      try {
        const next = await api<Login>(path, 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        setLogin(next)
        if (next.state !== 'active') await complete.current(next.state)
        else timer = window.setTimeout(check, 1000)
      } catch (cause) {
        if (controller.signal.aborted) return
        if (cause instanceof RequestError && cause.status === 404) {
          await complete.current('failed').catch((reason) => setError(describe(reason)))
        } else setError(describe(cause))
      }
    }
    void check()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [path, revision, sending])
  const prompt = login?.prompt
  async function respond(answer?: string) {
    setSending(true)
    setError('')
    try {
      if (answer === undefined) await finish('active')
      else {
        await post(path, { answer })
        setLogin((previous) => previous && { ...previous, prompt: undefined })
      }
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="oa-stack">
      <div role="status" className="oa-stack">
        {!login && !error && 'Starting sign-in…'}
        {login?.events.map((event, i) => (
          <Notice event={event} key={i} />
        ))}
        {login && !prompt && login.state === 'active' && 'Waiting for the provider…'}
      </div>
      {prompt && (
        <form
          className="oa-stack"
          key={JSON.stringify(prompt)}
          onSubmit={(event) => {
            event.preventDefault()
            const answer = String(new FormData(event.currentTarget).get('answer'))
            if (prompt.type === 'select' && !answer) return
            void respond(answer)
          }}
        >
          {prompt.type === 'select' ? (
            <PromptChoice prompt={prompt} sending={sending} />
          ) : (
            <TextField
              label={prompt.message}
              name="answer"
              type={prompt.type === 'text' ? 'text' : 'password'}
              placeholder={prompt.placeholder}
              autoComplete="off"
              disabled={sending}
            />
          )}
          {prompt.type !== 'select' && (
            <div>
              <Button type="submit" disabled={sending}>
                Continue
              </Button>
            </div>
          )}
        </form>
      )}
      {error && <Problem>{error}</Problem>}
      <div className="oa-line">
        {error && (
          <Button
            variant="quiet"
            disabled={sending}
            onClick={() => {
              setError('')
              retry((n) => n + 1)
            }}
          >
            Retry
          </Button>
        )}
        <Button variant="quiet" disabled={sending} onClick={() => respond()}>
          Cancel sign-in
        </Button>
      </div>
    </div>
  )
}

function PromptChoice({
  prompt,
  sending,
}: {
  prompt: Extract<AuthPrompt, { type: 'select' }>
  sending: boolean
}) {
  const [answer, setAnswer] = useState('')
  return (
    <div className="oa-stack">
      <strong>{prompt.message}</strong>
      <ChoiceMenu
        label={prompt.message}
        disabled={sending}
        value={answer}
        onChange={setAnswer}
        placeholder="Choose an option"
        options={prompt.options.map((o) => [
          o.id,
          o.label + (o.description ? ' — ' + o.description : ''),
        ])}
      />
      <input type="hidden" name="answer" value={answer} />
      <div>
        <Button type="submit" disabled={sending || !answer}>
          Continue
        </Button>
      </div>
    </div>
  )
}

function AuthLink({ url, label }: { url: string; label?: string }) {
  const link = URL.parse(url)
  if (!link || !['https:', 'http:'].includes(link.protocol))
    return <Problem>Invalid sign-in address.</Problem>
  return (
    <a href={link.href} target="_blank" rel="noreferrer">
      {label || 'Open ' + link.host}
      <ArrowUpRight size={14} />
    </a>
  )
}

function Notice({ event }: { event: AuthEvent }) {
  switch (event.type) {
    case 'progress':
      return <small>{event.message}</small>
    case 'info':
      return (
        <>
          <p>{event.message}</p>
          {event.links?.map((link, i) => (
            <AuthLink key={i} {...link} />
          ))}
        </>
      )
    case 'auth_url':
      return (
        <>
          {event.instructions && <p>{event.instructions}</p>}
          <AuthLink url={event.url} />
        </>
      )
    case 'device_code':
      return (
        <>
          <Code value={event.userCode} copy={event.copyCodeOnConfirm} />
          <AuthLink url={event.verificationUri} />
          {event.expiresInSeconds != null && (
            <small>Code valid for {event.expiresInSeconds} seconds from issue.</small>
          )}
        </>
      )
  }
}
