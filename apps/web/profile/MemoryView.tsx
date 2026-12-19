import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button, Dialog, IconButton } from '@ghoul/ui'
import { CircleAlert, ExternalLink, Pencil, Plus, Share2, Trash2 } from 'lucide-react'
import type { Memory, Rink } from '../../../packages/contracts/index.ts'
import { api, describe, post, RequestError, useApp } from '../client.ts'
import { Mark } from '../Mark.tsx'
import { SearchField } from '../SearchField.tsx'
import { Segmented } from '../ghoul/index.ts'
import { formatStamp, rinkName } from './types.ts'
import { OpenView, ProfileNotice } from './Feedback.tsx'

export type MemoryViewProps = {
  rink: Rink
}

export function MemoryView({ rink }: MemoryViewProps) {
  const app = useApp()
  const filter = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'own' | 'all' | 'individual'>('all')
  const [sharingId, setSharingId] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [newBody, setNewBody] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editBody, setEditBody] = useState('')
  const [forgetTarget, setForgetTarget] = useState<Memory | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rinkMap = useMemo(() => new Map(app.state.rinks.map((r) => [r.id, r])), [app.state.rinks])
  const messageMap = useMemo(
    () => new Map(app.state.messages.map((m) => [m.id, m])),
    [app.state.messages],
  )
  const chatMap = useMemo(() => new Map(app.state.chats.map((c) => [c.id, c])), [app.state.chats])

  const inboundIds = useMemo(
    () =>
      new Set(
        app.state.rinks
          .filter((other) => other.id !== rink.id && other.shares.includes(rink.id))
          .map((other) => other.id),
      ),
    [app.state.rinks, rink.id],
  )

  const ownMemories = useMemo(
    () => app.state.memories.filter((m) => m.rink === rink.id),
    [app.state.memories, rink.id],
  )

  const sharedMemories = useMemo(
    () => app.state.memories.filter((m) => inboundIds.has(m.rink) || m.readers.includes(rink.id)),
    [app.state.memories, inboundIds, rink.id],
  )

  const individual = useMemo(() => ownMemories.filter((m) => m.readers.length), [ownMemories])
  const names = (ids: string[]) =>
    ids
      .map((id) => {
        const peer = rinkMap.get(id)
        return peer ? rinkName(peer, app.state.rinks) : id
      })
      .join(', ')

  const visible = useMemo(() => {
    const base =
      scope === 'individual'
        ? individual
        : scope === 'own'
          ? ownMemories
          : [...ownMemories, ...sharedMemories]
    const q = query.trim().toLowerCase()
    if (!q) return base
    return base.filter((m) => {
      const ownerName = rinkMap.get(m.rink)?.name.toLowerCase() ?? ''
      return m.body.toLowerCase().includes(q) || ownerName.includes(q)
    })
  }, [scope, individual, ownMemories, sharedMemories, query, rinkMap])

  // Let the dialog close before focusing the list. The opener may have gone
  // away after a revoke, replacement in another window or Forget.
  const dialogId = sharingId ?? forgetTarget?.id
  const previousDialog = useRef<string | undefined>(undefined)
  useEffect(() => {
    const closed = previousDialog.current
    previousDialog.current = dialogId
    if (closed && !dialogId && !visible.some((m) => m.id === closed)) filter.current?.focus()
  }, [dialogId, visible])

  async function handleAdd() {
    const body = newBody.trim()
    if (!body) return
    setBusy(true)
    setError(null)
    try {
      await post<{ id: string }>('memories', { rink: rink.id, body })
      await app.refresh()
      setNewBody('')
      setAdding(false)
      app.toast('Saved to memory.')
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveEdit(mem: Memory) {
    const body = editBody.trim()
    if (!body) return
    if (body === mem.body) {
      setEditingId(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await post('memories', { rink: rink.id, body, replaces: mem.id })
      await app.refresh()
      setEditingId(null)
      app.toast('Updated memory.')
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 409) await app.refresh()
      else setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }

  async function handleForget() {
    if (!forgetTarget) return
    setBusy(true)
    setError(null)
    try {
      await api('memories/' + encodeURIComponent(forgetTarget.id), 'DELETE')
      await app.refresh()
      setForgetTarget(null)
      app.toast('Forgot memory.')
    } catch (cause) {
      setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rk-pr-body">
      <div className="rk-pr-toolbar rk-pr-memory-tools">
        <div className="rk-pr-toolbar-group rk-pr-grow">
          <SearchField
            label="Search memories"
            inputRef={filter}
            value={query}
            onChange={setQuery}
          />
          {(sharedMemories.length > 0 || individual.length > 0 || scope !== 'all') && (
            <Segmented
              label="Memory scope"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all', label: `All (${ownMemories.length + sharedMemories.length})` },
                ...(sharedMemories.length > 0 || scope === 'own'
                  ? [{ value: 'own' as const, label: `Own (${ownMemories.length})` }]
                  : []),
                ...(individual.length > 0 || scope === 'individual'
                  ? [{ value: 'individual' as const, label: `Shared (${individual.length})` }]
                  : []),
              ]}
            />
          )}
        </div>

        <Button
          variant="quiet"
          size="small"
          onClick={() => {
            setAdding((v) => !v)
            setError(null)
          }}
        >
          <Plus size={14} aria-hidden /> Add
        </Button>
      </div>

      {error && !forgetTarget && (
        <ProfileNotice message={error}>
          <Button variant="quiet" size="small" onClick={() => setError(null)}>
            Dismiss
          </Button>
        </ProfileNotice>
      )}

      <div className="rk-pr-scroll">
        <div className="rk-pr-section-head">
          <span className="rk-pr-hint">
            {rink.shares.length
              ? `All of ${rink.name}’s memories shared with ${names(rink.shares)}`
              : individual.length
                ? 'Only selected memories shared'
                : sharedMemories.length
                  ? 'No outgoing shares'
                  : `Private to ${rink.name}`}
          </span>
          <OpenView onClick={() => app.open('rink', rink.id + '/settings/sharing')}>
            Sharing settings
          </OpenView>
        </div>

        {editingId && !busy && !ownMemories.some((m) => m.id === editingId) && (
          <div className="rk-pr-form">
            <label className="rk-pr-field">
              This memory changed or was forgotten. Your edit wasn’t saved.
              <textarea className="rk-pr-textarea" value={editBody} readOnly />
            </label>
            <Button variant="quiet" size="small" onClick={() => setEditingId(null)}>
              Dismiss draft
            </Button>
          </div>
        )}

        {adding && (
          <form
            className="rk-pr-form"
            onSubmit={(e) => {
              e.preventDefault()
              void handleAdd()
            }}
          >
            <div className="rk-pr-field">
              <label htmlFor="rk-pr-memory-new" className="rk-pr-label-text">
                New memory for {rink.name}
              </label>
              <textarea
                id="rk-pr-memory-new"
                className="rk-pr-textarea"
                placeholder="Preference, fact, or ongoing context to remember…"
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                autoFocus
              />
            </div>
            <div className="rk-pr-inline">
              <Button variant="solid" size="small" type="submit" disabled={busy || !newBody.trim()}>
                {busy ? 'Saving…' : 'Save memory'}
              </Button>
              <Button
                variant="quiet"
                size="small"
                disabled={busy}
                onClick={() => {
                  setAdding(false)
                  setNewBody('')
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}

        {visible.length === 0 ? (
          <div className="rk-pr-empty">
            {query.trim()
              ? 'No memories match your filter.'
              : scope === 'individual'
                ? 'No individual shares.'
                : `${rink.name} has no saved memories yet.`}
          </div>
        ) : (
          <div className="rk-pr-list" role="list" aria-label="Memories">
            {visible.map((mem) => {
              const isOwn = mem.rink === rink.id
              const ownerName = names([mem.rink])
              const sourceMsg =
                mem.source && (isOwn || inboundIds.has(mem.rink))
                  ? messageMap.get(mem.source)
                  : undefined
              const sourceChat = sourceMsg ? chatMap.get(sourceMsg.chat) : undefined
              const isEditing = editingId === mem.id

              return (
                <div key={mem.id} className="rk-pr-item rk-pr-memory" role="listitem">
                  <div className="rk-pr-item-main">
                    {isEditing ? (
                      <div className="rk-pr-form">
                        <textarea
                          aria-label="Memory text"
                          className="rk-pr-textarea"
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          autoFocus
                        />
                        {mem.readers.length > 0 && (
                          <span className="rk-pr-hint">
                            Editing ends individual sharing with {names(mem.readers)}.
                            {rink.shares.length > 0 &&
                              ` ${names(rink.shares)} can read all updates.`}
                          </span>
                        )}
                        <div className="rk-pr-inline">
                          <Button
                            variant="solid"
                            size="small"
                            disabled={busy || !editBody.trim()}
                            onClick={() => void handleSaveEdit(mem)}
                          >
                            {busy ? 'Saving…' : 'Save'}
                          </Button>
                          <Button
                            variant="quiet"
                            size="small"
                            disabled={busy}
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="rk-pr-item-body">{mem.body}</div>
                        <div className="rk-pr-inline rk-pr-meta rk-pr-memory-meta">
                          <span>{formatStamp(mem.created)}</span>
                          {isOwn && mem.readers.length > 0 && (
                            <span>Shared with {names(mem.readers)}</span>
                          )}
                          {!isOwn &&
                            (rinkMap.has(mem.rink) ? (
                              <span>
                                Shared from{' '}
                                <OpenView onClick={() => app.open('rink', mem.rink + '/settings/memory')}>
                                  {ownerName}
                                </OpenView>
                              </span>
                            ) : (
                              <span>Shared from a private Rink</span>
                            ))}
                          {sourceMsg && (
                            <span>
                              Source{' '}
                              <Button
                                variant="quiet"
                                size="small"
                                onClick={() => app.goChat(sourceMsg.chat, sourceMsg.id)}
                              >
                                {sourceChat?.title ?? 'Conversation'}{' '}
                                <ExternalLink
                                  size={11}
                                  aria-hidden="true"
                                  style={{ verticalAlign: '-1px' }}
                                />
                              </Button>
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {isOwn && !isEditing && (
                    <div className="rk-pr-item-actions">
                      <IconButton
                        label="Share memory"
                        title="Share memory"
                        aria-haspopup="dialog"
                        variant="quiet"
                        size="small"
                        onClick={() => setSharingId(mem.id)}
                      >
                        <Share2 size={13} aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        label="Edit memory"
                        variant="quiet"
                        size="small"
                        onClick={() => {
                          setEditingId(mem.id)
                          setEditBody(mem.body)
                        }}
                      >
                        <Pencil size={13} aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        label="Forget memory"
                        variant="quiet"
                        size="small"
                        onClick={() => {
                          setError(null)
                          setForgetTarget(mem)
                        }}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </IconButton>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {sharingId && (
        <MemorySharing
          rink={rink}
          memory={ownMemories.find((m) => m.id === sharingId)}
          onClose={() => setSharingId(undefined)}
        />
      )}

      <Dialog
        open={forgetTarget !== null}
        initialFocus="content"
        title="Forget this memory?"
        onClose={() => {
          if (!busy) {
            setError(null)
            setForgetTarget(null)
          }
        }}
      >
        <div className="rk-pr-sharing">
          {forgetTarget && (
            <p className="rk-pr-share-text" dir="auto">
              {forgetTarget.body}
            </p>
          )}
          <p className="rk-pr-share-help">
            Forgetting removes this fact from {rink.name} and ends access to it in memory. The
            original conversation and earlier replies remain.
          </p>
          {error && <ProfileNotice message={error} />}
        </div>
        <footer>
          <Button
            variant="quiet"
            size="small"
            disabled={busy}
            onClick={() => {
              setError(null)
              setForgetTarget(null)
            }}
          >
            Cancel
          </Button>
          <Button variant="solid" size="small" disabled={busy} onClick={() => void handleForget()}>
            {busy ? 'Forgetting…' : 'Forget'}
          </Button>
        </footer>
      </Dialog>
    </div>
  )
}

function MemorySharing({
  rink,
  memory,
  onClose,
}: MemoryViewProps & { memory?: Memory; onClose: () => void }) {
  const { state } = useApp()
  const peers = state.rinks.filter((r) => r.id !== rink.id)
  return (
    <Dialog open initialFocus="content" title="Share this memory" onClose={onClose}>
      {!memory ? (
        <div className="rk-pr-sharing">
          <ProfileNotice message="This memory changed or was forgotten. Check the list before sharing." />
        </div>
      ) : (
        <div className="rk-pr-sharing">
          <p className="rk-pr-share-text" dir="auto">
            {memory.body}
          </p>
          <div className="rk-pr-readers">
            {peers.length === 0 && <p>No other Rinks in this Workspace yet.</p>}
            {peers.map((peer) => (
              <Reader
                key={peer.id}
                memory={memory}
                peer={peer}
                all={rink.shares.includes(peer.id)}
              />
            ))}
          </div>
          <p className="rk-pr-share-help">
            The chat stays private. Editing or forgetting this memory ends individual shares.
            Earlier replies remain.
          </p>
        </div>
      )}
    </Dialog>
  )
}

// Each recipient has an independent revision and can be changed while another request is in flight.
function Reader({ memory, peer, all }: { memory: Memory; peer: Rink; all: boolean }) {
  const { state, refresh } = useApp()
  const name = rinkName(peer, state.rinks)
  const shared = memory.readers.includes(peer.id)
  const revision = memory.reader_revisions[peer.id] ?? null
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<{ wanted: boolean; message: string; retry: boolean }>()
  const error = !pending && failure?.wanted !== shared ? failure : undefined
  const note = useId()
  useEffect(() => {
    // An intermediate snapshot can show the requested state just before a concurrent reversal.
    if (!pending && failure?.wanted === shared) setFailure(undefined)
  }, [pending, failure, shared])

  async function change() {
    if (pending) return
    setPending(true)
    setFailure(undefined)
    try {
      await post('memories/' + encodeURIComponent(memory.id) + '/sharing', {
        rink: memory.rink,
        recipient: peer.id,
        shared: !shared,
        revision,
      })
    } catch (cause) {
      setFailure({
        wanted: !shared,
        message:
          cause instanceof RequestError
            ? cause.message
            : shared
              ? 'Couldn’t confirm that sharing stopped.'
              : 'Couldn’t confirm sharing.',
        retry: !(cause instanceof RequestError),
      })
    } finally {
      await refresh()
      setPending(false)
    }
  }

  const action = all
    ? shared
      ? 'Remove individual share'
      : 'Share separately'
    : shared
      ? 'Stop sharing'
      : 'Share'
  const status = all
    ? shared
      ? 'Has access individually and through all memories'
      : 'Has access to all memories'
    : shared
      ? 'Shared'
      : ''
  return (
    <div className="rk-pr-reader">
      <Mark rink={peer} size={19} decorative />
      <div className="rk-pr-reader-info">
        <span>{peer.name}</span>
        {name !== peer.name && (
          <span dir="ltr" className="rk-pr-peer-id">
            {peer.id}
          </span>
        )}
        <span id={note} role="status">
          {status}
        </span>
        {error && (
          <span role="alert" id={note + '-error'}>
            <CircleAlert size={14} aria-hidden />
            {error.message}
          </span>
        )}
      </div>
      <Button
        variant="quiet"
        size="small"
        aria-label={(error?.retry ? 'Retry · ' : '') + action + ' · ' + name}
        aria-describedby={error ? note + ' ' + note + '-error' : note}
        aria-disabled={pending}
        onClick={() => void change()}
      >
        {pending ? 'Updating…' : error?.retry ? 'Retry' : action}
      </Button>
    </div>
  )
}
