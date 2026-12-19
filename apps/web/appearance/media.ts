import { useEffect, useState } from 'react'

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg'])
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'ogg'])

export function classifyMediaFile(file: { name: string; type: string }): 'image' | 'video' | null {
  const mime = file.type.toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  return null
}

// randomUUID exists only in secure contexts. An Instance on a LAN address is plain HTTP.
export const createWallpaperId = () =>
  crypto.randomUUID?.() ?? `wp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

/** Runs one request against this device's saved backgrounds. */
async function store<T>(
  mode: IDBTransactionMode,
  run: (wallpapers: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  // Former name, kept so saved backgrounds stay.
  const open = indexedDB.open('rinkie-appearance', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('wallpapers')
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
    open.onblocked = () => reject(new Error('IndexedDB open blocked'))
  })
  try {
    const tx = db.transaction('wallpapers', mode)
    const request = run(tx.objectStore('wallpapers'))
    return await new Promise<T>((resolve, reject) => {
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export const saveWallpaperBlob = (id: string, blob: Blob) =>
  store('readwrite', (s) => s.put(blob, id))
export const deleteWallpaperBlob = (id: string) => store('readwrite', (s) => s.delete(id))
export const clearAllWallpaperBlobs = () => store('readwrite', (s) => s.clear())

export function useMediaUrl(id?: string) {
  const [media, setMedia] = useState<{ id: string; url: string }>()
  useEffect(() => {
    if (!id) return
    let cancelled = false
    let url: string | undefined
    store('readonly', (s) => s.get(id) as IDBRequest<unknown>)
      .then((blob) => {
        if (cancelled || !(blob instanceof Blob)) return
        url = URL.createObjectURL(blob)
        setMedia({ id, url })
      })
      .catch(() => setMedia(undefined))
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [id])
  return media && media.id === id ? media.url : null
}
