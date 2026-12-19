import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Dialog, IconButton } from '@ghoul/ui'
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react'
import type { Memory, Rink } from '../../../packages/contracts/index.ts'
import { api, describe, post, RequestError, useApp } from '../client.ts'
import { SearchField } from '../SearchField.tsx'
import { formatStamp } from './types.ts'
import { ProfileNotice } from './Feedback.tsx'

export type MemoryViewProps = {
  rink: Rink
}

export function MemoryView({ rink }: MemoryViewProps) {
  const app = useApp()
  const filter = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [newBody, setNewBody] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editBody, setEditBody] = useState('')
  const [forgetTarget, setForgetTarget] = useState<Memory | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const messageMap = useMemo(
    () => new Map(app.state.messages.map((m) => [m.id, m])),
    [app.state.messages],
  )
  const chatMap = useMemo(() => new Map(app.state.chats.map((c) => [c.id, c])), [app.state.chats])

  const ownMemories = useMemo(
    () => app.state.memories.filter((m) => m.rink === rink.id),
    [app.state.memories, rink.id],
  )

  const visible = useMemo(
    () => ownMemories.filter((m) => m.body.toLowerCase().includes(query.trim().toLowerCase())),
    [ownMemories, query],
  )

  // Let the dialog close before focusing the list. The opener may have gone
  // away after replacement in another window or Forget.
  const dialogId = forgetTarget?.id
  const previousDialog = useRef<string | undefined>(undefined)
  useEffect(() => {
    const closed = previousDialog.current
    previousDialog.current = dialogId
    if (closed && !dialogId && !visible.some((m) => m.id === closed)) filter.current?.focus()
  }, [dialogId, visible])

  async function save(memory?: Memory) {
    const body = (memory ? editBody : newBody).trim()
    if (!body) return
    if (memory && body === memory.body) return setEditingId(null)
    setBusy(true)
    setError(null)
    try {
      await post('memories', { rink: rink.id, body, replaces: memory?.id })
      await app.refresh()
      if (memory) setEditingId(null)
      else {
        setNewBody('')
        setAdding(false)
      }
      app.toast(memory ? 'Updated memory.' : 'Saved to memory.')
    } catch (cause) {
      if (memory && cause instanceof RequestError && cause.status === 409) await app.refresh()
      else setError(describe(cause))
    } finally {
      setBusy(false)
    }
  }

  function editor(memory?: Memory) {
    const body = memory ? editBody : newBody
    const change = memory ? setEditBody : setNewBody
    return (
      <form
        className="rk-pr-form"
        onSubmit={(event) => {
          event.preventDefault()
          void save(memory)
        }}
      >
        <label className="rk-pr-field">
          {!memory && <>New memory for {rink.name}</>}
          <textarea
            aria-label={memory ? 'Memory text' : undefined}
            className="rk-pr-textarea"
            placeholder={memory ? undefined : 'Preference, fact, or ongoing context to remember…'}
            value={body}
            onChange={(e) => change(e.target.value)}
            autoFocus
          />
        </label>
        <div className="rk-pr-inline">
          <Button size="small" type="submit" disabled={busy || !body.trim()}>
            {busy ? 'Saving…' : memory ? 'Save' : 'Save memory'}
          </Button>
          <Button
            variant="quiet"
            size="small"
            disabled={busy}
            onClick={() => {
              if (memory) setEditingId(null)
              else {
                setAdding(false)
                setNewBody('')
              }
            }}
          >
            Cancel
          </Button>
        </div>
      </form>
    )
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

        {adding && editor()}

        {visible.length === 0 ? (
          <div className="rk-pr-empty">
            {query.trim()
              ? 'No memories match your filter.'
              : `${rink.name} has no saved memories yet.`}
          </div>
        ) : (
          <div className="rk-pr-list" role="list" aria-label="Memories">
            {visible.map((mem) => {
              const sourceMsg = mem.source ? messageMap.get(mem.source) : undefined
              const sourceChat = sourceMsg ? chatMap.get(sourceMsg.chat) : undefined
              const isEditing = editingId === mem.id

              return (
                <div key={mem.id} className="rk-pr-item rk-pr-memory" role="listitem">
                  <div className="rk-pr-item-main">
                    {isEditing ? (
                      editor(mem)
                    ) : (
                      <>
                        <div className="rk-pr-item-body">{mem.body}</div>
                        <div className="rk-pr-inline rk-pr-meta rk-pr-memory-meta">
                          <span>{formatStamp(mem.created)}</span>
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

                  {!isEditing && (
                    <div className="rk-pr-item-actions">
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
        <div className="rk-pr-forget">
          {forgetTarget && (
            <p className="rk-pr-forget-text" dir="auto">
              {forgetTarget.body}
            </p>
          )}
          <p className="rk-pr-forget-help">
            Forgetting removes this fact from {rink.name}. The original conversation and earlier
            replies remain.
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
