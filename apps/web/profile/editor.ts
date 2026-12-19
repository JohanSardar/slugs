import { useState, useSyncExternalStore } from 'react'
import type { Rink } from '../../../packages/contracts/index.ts'
import { api, describe, RequestError, type Workspace } from '../client.ts'

type Status = { base: Rink; saving: boolean; error: string | null; conflict: boolean }

// Inspector routes remount. Keep one in-window edit per device and Slug so a
// response always updates the draft it belongs to, even after a tab switch.
export function profileEditor<T extends object>(dirty: (draft: T & Status) => boolean) {
  type State = T & Status
  const pending = new Map<string, ReturnType<typeof start>>()
  function start(key: string, base: Rink, initial: T) {
    let state: State = { ...initial, base, saving: false, error: null, conflict: false }
    const listeners = new Set<() => void>()
    const editor = {
      read: () => state,
      subscribe(notify: () => void) {
        listeners.add(notify)
        return () => {
          listeners.delete(notify)
        }
      },
      update(changes: Partial<State>) {
        state = { ...state, ...changes }
        if (state.saving || dirty(state)) pending.set(key, editor)
        else pending.delete(key)
        for (const notify of listeners) notify()
      },
    }
    return editor
  }
  return function useEditor(app: Workspace, rink: Rink, initial: () => T) {
    const key = app.state.device + '/' + rink.id
    const [editor] = useState(() => pending.get(key) ?? start(key, rink, initial()))
    const state = useSyncExternalStore(editor.subscribe, editor.read)
    return { ...editor, state, isDirty: dirty(state) }
  }
}

export async function latestProfile(app: Workspace, id: string) {
  return (await app.refresh())?.rinks.find((r) => r.id === id)
}

export async function saveProfile(
  app: Workspace,
  base: Rink,
  change: Partial<Rink>,
  matches: (current: Rink) => boolean,
  uncertain = 'Couldn’t confirm the save. Your changes are still here.',
) {
  let saved: Rink
  try {
    const result = await api<{ rink: Rink }>('rinks/' + encodeURIComponent(base.id), 'PATCH', {
      revision: base.revision,
      ...change,
    })
    saved = result.rink
  } catch (cause) {
    // If a reply was lost, read back the exact values before reporting success.
    if (cause instanceof TypeError || cause instanceof SyntaxError) {
      const current = await latestProfile(app, base.id)
      if (current && current.revision > base.revision && matches(current)) return current
      throw new Error(uncertain)
    }
    throw cause
  }
  await app.refresh()
  return saved
}

export function saveFailure(cause: unknown) {
  return {
    saving: false,
    error: describe(cause),
    conflict: cause instanceof RequestError && cause.status === 409,
  }
}
