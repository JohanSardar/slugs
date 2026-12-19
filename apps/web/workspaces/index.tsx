import { useState, type ReactNode } from 'react'
import { ActionMenu, Button, Dialog, TextField } from '@ghoul/ui'
import { Check, ChevronDown, Ellipsis, Plus, UserRoundPlus } from 'lucide-react'
import type { Chat } from '../../../packages/contracts/index.ts'
import { api, post, useApp } from '../client.ts'
import { Code, Remove, useRequest } from '../accounts/common.tsx'
import { rinkName } from '../profile/types.ts'
import { Mark } from '../Mark.tsx'
import { Select } from '../Select.tsx'
import { Welcome } from '../Setup.tsx'
import { usePlace, workspaceRinkName, type Role, type WorkspaceSummary } from './place.tsx'
import '../accounts/accounts.css'
import './workspaces.css'

const roleName = (role: Role) => (role === 'owner' ? 'Owner' : 'Member')
const people = (count: number) => (count === 1 ? '1 person' : count + ' people')

/** The current Workspace name in the sidebar, once there is more than one to choose from. */
export function WorkspaceSwitch() {
  const place = usePlace()
  const { open } = useApp()
  return (
    <ActionMenu
      label="Switch Workspace"
      variant="quiet"
      size="small"
      iconOnly={false}
      trigger={
        <span className="rk-workspace-trigger">
          <span>{place.current.name}</span>
          <ChevronDown size={14} aria-hidden />
        </span>
      }
      items={[
        ...place.workspaces.map((w) => ({
          label: w.name,
          detail: w.personal ? 'Only you' : people(w.members.length),
          selected: w.id === place.current.id,
          onSelect: () => place.choose(w.id),
        })),
        {
          label: 'Workspace settings',
          separator: true,
          onSelect: () => open('workspaces'),
        },
      ]}
    />
  )
}

export function Workspaces() {
  const place = usePlace()
  const { refresh } = useApp()
  const w = place.current
  const request = useRequest()
  return (
    <div className="oa rk-workspaces">
      {w.personal ? (
        <div className="oa-stack">
          <strong>{w.name}</strong>
          <p>
            Only you can open {w.name}. Its Rinks, conversations, memories, Library and accounts
            stay private. To work with other people, create a Workspace and share a Rink into it.
          </p>
        </div>
      ) : (
        <Shared key={w.id} workspace={w} />
      )}
      <section className="oa-stack oa-item" aria-label="All Workspaces">
        <strong>All Workspaces</strong>
        <div role="list">
          {place.workspaces.map((each) => (
            <button
              key={each.id}
              role="listitem"
              type="button"
              className="rk-row"
              aria-current={each.id === w.id ? 'true' : undefined}
              onClick={() => place.choose(each.id)}
            >
              <span>{each.name}</span>
              <small>
                {each.personal
                  ? 'Only you'
                  : roleName(each.role) + ' · ' + people(each.members.length)}
              </small>
              {each.id === w.id && <Check size={15} aria-label="Current" />}
            </button>
          ))}
        </div>
        <form
          className="oa-line"
          onSubmit={(event) => {
            event.preventDefault()
            const form = event.currentTarget
            const name = String(new FormData(form).get('name')).trim()
            void request.run(async () => {
              const { id } = await post<{ id: string }>('workspaces', { name })
              form.reset()
              await refresh()
              place.choose(id)
            })
          }}
        >
          <TextField
            label="New Workspace"
            name="name"
            placeholder="Family"
            required
            pattern=".*\S.*"
            disabled={request.busy}
          />
          <Button type="submit" size="small" variant="quiet" disabled={request.busy}>
            <Plus size={15} /> Create
          </Button>
        </form>
        {request.error}
      </section>
    </div>
  )
}

function Shared({ workspace: w }: { workspace: WorkspaceSummary }) {
  const place = usePlace()
  const { refresh, open } = useApp()
  const owner = w.role === 'owner'
  const [renaming, rename] = useState(false)
  const [sharing, share] = useState<{ copy?: string }>()
  const [invited, setInvited] = useState<{ name: string; role: Role; code: string }>()
  const [inviteRole, setInviteRole] = useState<Role>('member')
  const request = useRequest()
  const members = (role: Role) => w.members.filter((m) => m.role === role).length
  async function change(path: string, method: string, body?: unknown) {
    await api('workspaces/' + encodeURIComponent(w.id) + path, method, body)
    await refresh()
  }
  const rinks = place.all.rinks.filter((r) => r.workspace === w.id)
  return (
    <>
      <div className="oa-stack">
        {renaming ? (
          <form
            className="oa-line"
            onSubmit={(event) => {
              event.preventDefault()
              const name = String(new FormData(event.currentTarget).get('name')).trim()
              void request.run(async () => {
                await change('', 'PATCH', { name })
                rename(false)
              })
            }}
          >
            <TextField label="Workspace name" name="name" defaultValue={w.name} required />
            <Button type="submit" size="small" disabled={request.busy}>
              Save
            </Button>
            <Button size="small" variant="quiet" onClick={() => rename(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <div className="oa-line">
            <strong className="oa-grow">{w.name}</strong>
            {owner && (
              <Button size="small" variant="quiet" onClick={() => rename(true)}>
                Rename
              </Button>
            )}
          </div>
        )}
        <p>
          Everyone here can open its Rinks, conversations, shared memories and files.{' '}
          {owner
            ? 'Owners invite people, change roles and set up its Rinks.'
            : 'Owners invite people and set up its Rinks.'}
        </p>
        {request.error}
      </div>

      <section className="oa-stack" aria-label="People">
        <strong>People</strong>
        {w.members.map((m) => {
          const me = m.person === place.person
          const only = m.role === 'owner' && members('owner') === 1
          return (
            <div key={m.person} className="oa-item oa-line">
              <div className="oa-grow">
                <span>{me ? 'You' : m.name}</span>
                <small>{roleName(m.role)}</small>
              </div>
              {owner && !me && (
                <ActionMenu
                  label={'Manage ' + m.name}
                  size="small"
                  variant="quiet"
                  trigger={<Ellipsis size={16} />}
                  items={[
                    {
                      label: m.role === 'owner' ? 'Make member' : 'Make owner',
                      disabled: only,
                      onSelect: () =>
                        void request.run(() =>
                          change('/members/' + encodeURIComponent(m.person), 'PATCH', {
                            role: m.role === 'owner' ? 'member' : 'owner',
                          }),
                        ),
                    },
                    {
                      label: 'Remove from ' + w.name,
                      onSelect: () =>
                        void request.run(() =>
                          change('/members/' + encodeURIComponent(m.person), 'DELETE'),
                        ),
                    },
                  ]}
                />
              )}
              {me && !only && (
                <Remove
                  label="Leave"
                  warning={
                    'Leave ' +
                    w.name +
                    '? You’ll lose access to its Rinks and conversations until an owner invites you again.'
                  }
                  remove={async () => {
                    await change('/members/' + encodeURIComponent(m.person), 'DELETE')
                    place.choose('')
                  }}
                />
              )}
            </div>
          )
        })}
        {w.invites?.map((i) => (
          <div key={i.id} className="oa-item oa-line">
            <div className="oa-grow">
              <span>{i.name}</span>
              <small>Invited as {roleName(i.role).toLowerCase()} · Code not used yet</small>
            </div>
            <Remove
              label="Cancel invitation"
              warning={'Cancel the invitation for ' + i.name + '? Their code stops working.'}
              remove={() => change('/invites/' + i.id, 'DELETE')}
            />
          </div>
        ))}
        {owner &&
          (invited ? (
            <div className="oa-stack">
              <strong>Invite {invited.name}</strong>
              <p>
                On their device, open {location.origin} and enter this single-use code. They join{' '}
                {w.name} as {roleName(invited.role).toLowerCase()} and get their own private
                Workspace. Anyone with the code can join.
              </p>
              <Code value={invited.code} />
              <div className="oa-line">
                <Button size="small" variant="quiet" onClick={() => setInvited(undefined)}>
                  Hide code
                </Button>
              </div>
            </div>
          ) : (
            <form
              className="oa-line rk-invite"
              onSubmit={(event) => {
                event.preventDefault()
                const data = new FormData(event.currentTarget)
                const name = String(data.get('name')).trim()
                const role = inviteRole
                void request.run(async () => {
                  const { code } = await post<{ code: string }>(
                    'workspaces/' + encodeURIComponent(w.id) + '/invites',
                    { name, role },
                  )
                  setInvited({ name, role, code })
                  await refresh()
                })
              }}
            >
              <TextField label="Name" name="name" placeholder="Sam" required pattern=".*\S.*" />
              <Select
                label="Role"
                size="small"
                value={inviteRole}
                options={[
                  { value: 'member', label: 'Member' },
                  { value: 'owner', label: 'Owner' },
                ]}
                onChange={setInviteRole}
              />
              <Button type="submit" size="small" variant="quiet" disabled={request.busy}>
                <UserRoundPlus size={15} /> Invite
              </Button>
            </form>
          ))}
      </section>

      <section className="oa-stack" aria-label="Rinks">
        <strong>Rinks</strong>
        {rinks.map((r) => {
          const original = place.all.rinks.find((s) => s.id === r.shared_from)
          return (
            <div key={r.id} className="oa-item oa-line">
              <Mark rink={r} size={18} decorative />
              <div className="oa-grow">
                <span>{rinkName(r, rinks)}</span>
                <small>
                  {original
                    ? 'Shared from your ' +
                      workspaceRinkName(original, place.all) +
                      ' · Its own memory and Computer'
                    : r.shared_from
                      ? 'Shared by another person · Its own memory and Computer'
                      : 'Made in this Workspace'}
                </small>
              </div>
              {owner && original && (
                <Button size="small" variant="quiet" onClick={() => share({ copy: r.id })}>
                  Share more
                </Button>
              )}
            </div>
          )
        })}
        {!rinks.length && <p>No Rinks yet.</p>}
        {owner && (
          <div className="oa-line">
            <Button size="small" variant="quiet" onClick={() => share({})}>
              Share a Rink
            </Button>
            <Button size="small" variant="quiet" onClick={() => open('create')}>
              New Rink
            </Button>
          </div>
        )}
      </section>

      {owner && !rinks.length && (
        <Remove
          label="Delete Workspace"
          warning={'Delete ' + w.name + '? Everyone here loses access to it.'}
          remove={async () => {
            await change('', 'DELETE')
            place.choose('')
          }}
        />
      )}
      {sharing && (
        <ShareRink
          workspace={w}
          copy={sharing.copy}
          close={() => share(undefined)}
          done={async () => {
            share(undefined)
            await refresh()
          }}
        />
      )}
    </>
  )
}

/**
 * Brings an existing private Rink into a Workspace as a separate Rink there, or shares
 * more of the original with that copy. Nothing is chosen until the owner chooses it.
 */
export function ShareRink({
  workspace,
  copy,
  close,
  done,
}: {
  workspace: WorkspaceSummary
  copy?: string
  close(): void
  done(rink: string, chat?: string): Promise<void> | void
}) {
  const place = usePlace()
  const { all } = place
  const mine = new Set(place.workspaces.filter((w) => w.role === 'owner').map((w) => w.id))
  const existing = all.rinks.find((r) => r.id === copy)
  const sources = all.rinks.filter(
    (r) => r.workspace !== workspace.id && mine.has(r.workspace ?? 'personal'),
  )
  const [source, pick] = useState(existing?.shared_from ?? sources[0]?.id ?? '')
  const rink = all.rinks.find((r) => r.id === source)
  const chats = all.chats.filter(
    (c): c is Chat =>
      c.members.length === 1 &&
      c.members[0] === source &&
      (c.kind === 'main' || c.kind === 'chat') &&
      !c.temporary,
  )
  const memories = all.memories.filter((m) => m.rink === source)
  const files = Object.keys(rink?.mind ?? {}).filter((k) => k !== 'SOUL.md')
  const [picked, set] = useState<Set<string>>(
    () => new Set(copy ? memories.filter((m) => m.readers.includes(copy)).map((m) => m.id) : []),
  )
  const request = useRequest()
  const toggle = (key: string, on: boolean) =>
    set((now) => {
      const next = new Set(now)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  const chosen = (key: string) => picked.has(key)
  const box = (key: string, label: string, detail?: string) => (
    <label key={key} className="oa-line rk-share-choice">
      <input
        type="checkbox"
        checked={chosen(key)}
        onChange={(e) => toggle(key, e.target.checked)}
      />
      <span className="oa-grow">
        {label}
        {detail && <small>{detail}</small>}
      </span>
    </label>
  )
  const title = existing
    ? 'Share more with ' + existing.name
    : 'Share a Rink with ' + workspace.name
  return (
    <Dialog open title={title} onClose={close}>
      <form
        className="oa rk-share"
        onSubmit={(event) => {
          event.preventDefault()
          if (!rink) return
          void request.run(async () => {
            const body = {
              chats: chats.filter((c) => chosen(c.id)).map((c) => c.id),
              memories: memories.filter((m) => chosen(m.id)).map((m) => m.id),
            }
            const base = 'workspaces/' + encodeURIComponent(workspace.id) + '/rinks'
            if (existing) {
              await post(base + '/' + encodeURIComponent(existing.id), body)
              await done(existing.id)
            } else {
              const made = await post<{ rink: string; chat: string }>(base, {
                ...body,
                source: rink.id,
                mind: files.filter((f) => chosen('mind:' + f)),
              })
              await done(made.rink, made.chat)
            }
          })
        }}
      >
        {!existing &&
          (sources.length ? (
            <div className="oa-line">
              <span className="oa-grow">Rink</span>
              <Select
                label="Rink"
                size="small"
                value={source}
                options={sources.map((r) => ({
                  value: r.id,
                  label: rinkName(r, sources),
                  icon: <Mark rink={r} size={16} decorative />,
                }))}
                onChange={(id) => {
                  pick(id)
                  set(new Set())
                }}
              />
            </div>
          ) : (
            <p>You have no Rinks in another Workspace you own.</p>
          ))}
        {rink && (
          <>
            <p>
              {existing
                ? workspaceRinkName(existing, all) +
                  ' in ' +
                  workspace.name +
                  ' reads what you choose here.'
                : 'Everyone in ' +
                  workspace.name +
                  ' can talk to ' +
                  rinkName(rink, sources) +
                  ' there. It keeps the same name, personality and models, with its own memory and its own Computer.'}{' '}
              Nothing else is shared: your other conversations, memories, Library files and
              signed-in accounts stay private.
            </p>
            <fieldset className="oa-stack">
              <legend>{existing ? 'Copy more conversations' : 'Conversations to copy'}</legend>
              {chats.length ? (
                <>
                  <small>Each is copied as it is now. Files in it stay in your Library.</small>
                  {chats.map((c) => box(c.id, c.kind === 'main' ? 'Main chat' : c.title))}
                </>
              ) : (
                <small>No conversations to share.</small>
              )}
            </fieldset>
            <fieldset className="oa-stack">
              <legend>Memories to share</legend>
              {memories.length ? (
                memories.map((m) => box(m.id, m.body))
              ) : (
                <small>No memories saved yet.</small>
              )}
              {!!memories.length && (
                <small>Shared memories stay live. Clear one here later to stop sharing it.</small>
              )}
            </fieldset>
            {!existing && !!files.length && (
              <fieldset className="oa-stack">
                <legend>Instructions to include</legend>
                <small>SOUL.md, its personality, always comes along.</small>
                {files.map((f) => box('mind:' + f, f))}
              </fieldset>
            )}
          </>
        )}
        {request.error}
        <footer>
          <Button type="submit" disabled={!rink || request.busy}>
            {request.busy ? 'Sharing…' : existing ? 'Save sharing' : 'Share ' + (rink?.name ?? '')}
          </Button>
        </footer>
      </form>
    </Dialog>
  )
}

/** A shared Workspace before it has Rinks. Outside the conversation shell. */
export function EmptyWorkspace({
  refresh,
  create,
}: {
  refresh: () => Promise<unknown>
  create: ReactNode
}) {
  const place = usePlace()
  const w = place.current
  const [sharing, share] = useState(false)
  const [making, make] = useState(false)
  const owner = w.role === 'owner'
  return (
    <Welcome>
      <h1>{w.name}</h1>
      <p>
        {owner
          ? 'Share one of your Rinks here or create a new one. Everyone in this Workspace can talk to its Rinks.'
          : 'No Rinks here yet. An owner of this Workspace can share one.'}
      </p>
      {making ? (
        create
      ) : (
        <div className="rk-workspace-start">
          {owner && <Button onClick={() => share(true)}>Share a Rink</Button>}
          {owner && (
            <Button variant="quiet" onClick={() => make(true)}>
              New Rink
            </Button>
          )}
        </div>
      )}
      <nav aria-label="Workspaces" className="rk-workspace-start">
        {place.workspaces
          .filter((other) => other.id !== w.id)
          .map((other) => (
            <Button key={other.id} variant="quiet" onClick={() => place.choose(other.id)}>
              Open {other.name}
            </Button>
          ))}
      </nav>
      {sharing && (
        <ShareRink
          workspace={w}
          close={() => share(false)}
          done={async () => {
            share(false)
            await refresh()
          }}
        />
      )}
    </Welcome>
  )
}
