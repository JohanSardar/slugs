import { createContext, useCallback, useContext, useState } from 'react'
import { rinkName } from '../../../packages/contracts/identity.ts'
import { readLocal, writeLocal } from '../instance.ts'
import type { InstanceState, Message, Rink } from '../../../packages/contracts/index.ts'

export type Role = 'owner' | 'member'
export type WorkspaceSummary = {
  id: string
  name: string
  personal: boolean
  role: Role
  members: { person: string; name: string; role: Role }[]
  invites?: { id: string; name: string; role: Role; created: string }[]
}
/** The snapshot also says who is signed in and which Workspaces they belong to. */
export type PeopleState = Omit<InstanceState, 'rinks' | 'messages'> & {
  person?: string
  workspaces?: WorkspaceSummary[]
  rinks: (Rink & { workspace?: string; shared_from?: string | null })[]
  messages: (Message & { author?: string | null })[]
}
// Voice and Workspace settings can show a Rink outside the active Workspace.
export function workspaceRinkName(rink: PeopleState['rinks'][number], all: PeopleState) {
  return rinkName(
    rink,
    all.rinks.filter((item) => item.workspace === rink.workspace),
  )
}

export type Place = {
  /** Every Workspace this person can open, before filtering to the current one. */
  all: PeopleState
  current: WorkspaceSummary
  workspaces: WorkspaceSummary[]
  person: string
  instanceOwner: boolean
  choose(workspace: string): void
}
export const PlaceContext = createContext<Place | null>(null)
export function usePlace() {
  const place = useContext(PlaceContext)
  if (!place) throw new Error('Open a Workspace first.')
  return place
}
export const workspaceKey = (device: string) => 'rk:' + device + ':workspace'
/** The Workspace this device last chose. Other windows keep their own until they reload. */
export function useSavedWorkspace(device?: string) {
  const [chosen, set] = useState<Record<string, string>>({})
  const key = workspaceKey(device ?? '')
  const saved = chosen[key] ?? (device ? readLocal(key, '') : '')
  const choose = useCallback(
    (workspace: string) => {
      writeLocal(key, workspace)
      set((now) => ({ ...now, [key]: workspace }))
    },
    [key],
  )
  return [saved, choose] as const
}

const fallback: WorkspaceSummary = {
  id: 'personal',
  name: 'Personal',
  personal: true,
  role: 'owner',
  members: [],
}

/** The Workspace this window shows: the saved choice, else Personal, else the first with Rinks. */
export function currentWorkspace(state: PeopleState, saved: string) {
  const list = state.workspaces?.length ? state.workspaces : [fallback]
  const holds = (w: WorkspaceSummary) =>
    state.rinks.some((r) => (r.workspace ?? 'personal') === w.id)
  const personal = list.find((w) => w.personal) ?? list[0]
  return (
    list.find((w) => w.id === saved) ??
    (holds(personal) ? personal : (list.find(holds) ?? personal))
  )
}

/** The same snapshot narrowed to one Workspace, so every view switches together. */
export function inWorkspace(state: PeopleState, workspace: string): PeopleState {
  const rinks = state.rinks.filter((r) => (r.workspace ?? 'personal') === workspace)
  const ids = new Set(rinks.map((r) => r.id))
  const chats = state.chats.filter((c) => c.members.every((m) => ids.has(m)))
  const open = new Set(chats.map((c) => c.id))
  const inChat = (row: { chat: string }) => open.has(row.chat)
  const messages = state.messages.filter(inChat)
  const files = state.files.filter(inChat)
  // Don't copy message text into configuration, search indexes or alerts.
  // Deleting a message also removes its preview from the navigation.
  const untitled = new Set(chats.filter((c) => c.automatic_title).map((c) => c.id))
  const labels = new Map<string, string>()
  for (const m of messages) {
    if (!untitled.size) break
    if (m.role !== 'user' || !untitled.has(m.chat)) continue
    const part = m.parts.find((p) => p.type === 'file')
    const label =
      m.body.trim() ||
      (part && files.find((f) => f.file === part.file && f.version === part.version)?.name)
    if (label) {
      labels.set(m.chat, label)
      untitled.delete(m.chat)
    }
  }
  const runs = state.runs.filter(inChat)
  const runIds = new Set(runs.map((r) => r.id))
  return {
    ...state,
    rinks,
    chats: chats.map((c) => {
      const owner = c.kind === 'main' && rinks.find((r) => r.id === c.members[0])
      const title = owner && c.title === owner.name ? rinkName(owner, rinks) : labels.get(c.id)
      return title && title !== c.title ? { ...c, title } : c
    }),
    messages,
    runs,
    decisions: state.decisions.filter((d) => runIds.has(d.run)),
    files,
    memories: state.memories.filter((m) => ids.has(m.rink) || m.readers.some((r) => ids.has(r))),
    routines: state.routines.filter(inChat),
    notices: state.notices.filter(inChat),
    computers: state.computers.filter((c) => ids.has(c.owner) || c.members.some((r) => ids.has(r))),
  }
}

/** Who wrote a request: “You”, or the person’s name in a shared Workspace. */
export function useAuthor(message: Message & { author?: string | null }) {
  const place = useContext(PlaceContext)
  if (!place || !message.author || message.author === place.person) return 'You'
  for (const w of place.workspaces)
    for (const m of w.members) if (m.person === message.author) return m.name
  return 'Former member'
}
