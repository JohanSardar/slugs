import { useState, type RefObject } from 'react'
import { Button, IconButton } from '@ghoul/ui'
import { X } from 'lucide-react'
import type { EditorView } from 'prosemirror-view'
import { describe, upload, useApp } from '../client.ts'
import { filePosition } from '../editor.ts'

type Attachment = {
  file: File
  id: string
  place: ReturnType<typeof filePosition>
}

export function useAttachments(view: RefObject<EditorView | null>, chat: string, rink: string) {
  const { refresh, toast } = useApp()
  const [uploads, uploading] = useState(0)
  const [failed, setFailed] = useState<(Attachment & { error: string })[]>([])
  const remove = (item: Attachment) => setFailed((list) => list.filter((f) => f.id !== item.id))
  async function attach(item: Attachment, voice = false) {
    const { file, id, place } = item
    uploading((n) => n + 1)
    try {
      const saved = await upload(file, chat, rink, { upload: id })
      if (view.current) {
        place.attach({
          type: 'file',
          ...saved,
          label: file.name,
          icon: file.type.startsWith('image/') ? 'image' : 'file',
        })
      } else toast(file.name + ' was added to the Library.')
      return true
    } catch (e) {
      const error = e instanceof TypeError ? 'Upload not confirmed' : describe(e)
      if (voice || !view.current) {
        place.release()
        if (!view.current) toast(file.name + ' · ' + error)
      } else setFailed((list) => [...list, { ...item, error }])
      return false
    } finally {
      uploading((n) => n - 1)
    }
  }
  async function files(items: File[], voiceUpload?: string) {
    const v = view.current
    if (!v || !items.length) return !items.length
    v.focus()
    const saved = await Promise.all(
      items.map((file) =>
        attach(
          {
            file,
            id: voiceUpload ?? crypto.randomUUID(),
            place: filePosition(v),
          },
          !!voiceUpload,
        ),
      ),
    )
    void refresh()
    return saved.every(Boolean)
  }
  const retries = failed.length > 0 && (
    <div className="rk-file-retries">
      {failed.map((item) => (
        <div className="rk-inline" key={item.id}>
          <span role="alert">
            {item.file.name} · {item.error}
          </span>
          <Button
            size="small"
            variant="quiet"
            aria-label={'Retry ' + item.file.name}
            onClick={() => {
              remove(item)
              view.current?.focus()
              void attach(item).then(refresh)
            }}
          >
            Retry
          </Button>
          <IconButton
            size="small"
            variant="quiet"
            label={'Dismiss ' + item.file.name}
            onClick={() => {
              item.place.release()
              remove(item)
              view.current?.focus()
            }}
          >
            <X size={14} />
          </IconButton>
        </div>
      ))}
    </div>
  )
  return { files, uploads, retries }
}
