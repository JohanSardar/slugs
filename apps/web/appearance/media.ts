import { useEffect, useState } from 'react'
const DB_NAME = 'rinkie-appearance' // Former name, kept so saved backgrounds stay.
const DB_VERSION = 1
const STORE_NAME = 'wallpapers'

const memoryCache = new Map<string, Blob>()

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

export function createWallpaperId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `wp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null)
  }
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (error) {
      reject(error)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'))
    request.onblocked = () => reject(new Error('IndexedDB open blocked'))
  })
}

export function getCachedWallpaperBlob(id: string): Blob | null {
  return memoryCache.get(id) ?? null
}

export async function saveWallpaperBlob(id: string, blob: Blob): Promise<void> {
  memoryCache.set(id, blob)
  const db = await openDb()
  if (!db) return
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(blob, id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Could not save wallpaper'))
      tx.onabort = () => reject(tx.error ?? new Error('Wallpaper save aborted'))
    })
  } finally {
    db.close()
  }
}

export async function loadWallpaperBlob(id: string): Promise<Blob | null> {
  const cached = memoryCache.get(id)
  if (cached) return cached
  const db = await openDb()
  if (!db) return null
  try {
    const result = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(id)
      req.onsuccess = () => {
        const value = req.result
        resolve(value instanceof Blob ? value : null)
      }
      req.onerror = () => reject(req.error ?? new Error('Could not load wallpaper'))
    })
    if (result) {
      memoryCache.set(id, result)
    }
    return result
  } finally {
    db.close()
  }
}

export async function deleteWallpaperBlob(id: string): Promise<void> {
  memoryCache.delete(id)
  const db = await openDb()
  if (!db) return
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Could not delete wallpaper'))
      tx.onabort = () => reject(tx.error ?? new Error('Wallpaper delete aborted'))
    })
  } finally {
    db.close()
  }
}

export async function clearAllWallpaperBlobs(): Promise<void> {
  memoryCache.clear()
  const db = await openDb()
  if (!db) return
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Could not clear wallpapers'))
      tx.onabort = () => reject(tx.error ?? new Error('Wallpaper clear aborted'))
    })
  } finally {
    db.close()
  }
}

export function useMediaUrl(id?: string) {
  const [media, setMedia] = useState<{ id: string; url: string }>()
  useEffect(() => {
    if (!id) return
    let cancelled = false
    let url: string | undefined
    loadWallpaperBlob(id)
      .then((blob) => {
        if (cancelled || !blob) return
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
