import { slugNameById } from '../profile/types.ts'
import { conversationKind } from '../conversationKind.ts'
import { useState } from 'react'
import { Button, Dialog } from '@ghoul/ui'
import type { Chat, LibraryFile, Ref } from '../../../packages/contracts/index.ts'
import { describe, post, useApp } from '../client.ts'

type Copy = { row: LibraryFile; selection?: string; destination: Chat }

export function useLibraryAttachment() {
  const app = useApp()
  const [copy, setCopy] = useState<Copy>()
  function attach(row: LibraryFile, selection?: string) {
    const destination = app.active
    const source = app.state.chats.find((chat) => chat.id === row.chat)
    const ordinary = (chat?: Chat) =>
      !!chat && !chat.temporary && (chat.kind === 'main' || chat.kind === 'chat')
    if (
      row.chat === destination.id ||
      (ordinary(source) && ordinary(destination) && destination.members.includes(row.slug))
    ) {
      app.attach({ file: row.file, version: row.version }, selection)
    } else {
      setCopy({ row, selection, destination })
    }
  }
  return { attach, dialog: copy && <CopyDialog {...copy} close={() => setCopy(undefined)} /> }
}

function CopyDialog({ row, selection, destination, close }: Copy & { close(): void }) {
  const app = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { id: chat, members, title } = destination
  const kind = conversationKind(destination)
  const audience = members.map((id) => slugNameById(id, app.state.slugs) ?? id).join(', ')
  async function confirm() {
    setBusy(true)
    try {
      const ref = await post<Ref>('files/' + encodeURIComponent(row.file) + '/copy', {
        version: row.version,
        chat,
        slug: members[0],
        members,
      })
      app.attach(ref, selection, { chat, name: row.name, mime: row.mime })
      close()
      void app.refresh().catch((cause) => app.toast(describe(cause)))
    } catch (cause) {
      setError(describe(cause))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      title="Attach a copy?"
      onClose={() => {
        if (!busy) close()
      }}
    >
      <p className="rk-lib-copy">
        <strong>{title}</strong> · {kind}
      </p>
      <p className="rk-lib-copy">
        <strong>{audience}</strong> will immediately have access to the full file{' '}
        <strong>{row.name}</strong> (v{row.version})
        {kind === 'main' || kind === 'chat' ? ' across ordinary chats' : ' in this conversation'},
        even if you discard the draft. The original and its history stay where they are.
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button variant="quiet" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button variant="solid" disabled={busy} onClick={confirm}>
          {busy ? 'Copying…' : 'Copy and attach'}
        </Button>
      </footer>
    </Dialog>
  )
}
