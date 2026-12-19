import { useSyncExternalStore } from 'react'

// One message reads aloud at a time in this window. Live voice and dictation
// cancel it before using the microphone, so speech is never recorded.
let current: { id: string; utterance: SpeechSynthesisUtterance } | undefined
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

/** The ID of the message reading aloud in this window, if any. */
export function useReadingAloud() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current?.id,
  )
}

export function readAloud(id: string, text: string, failed: () => void) {
  const synth = window.speechSynthesis
  stopReading()
  const utterance = new SpeechSynthesisUtterance(text)
  const voices = synth.getVoices()
  utterance.voice = voices.find((v) => v.default && v.localService) ?? null
  utterance.onend = utterance.onerror = (event: SpeechSynthesisEvent) => {
    if (current?.utterance !== utterance) return
    current = undefined
    notify()
    if ('error' in event && event.error !== 'interrupted' && event.error !== 'canceled') failed()
  }
  current = { id, utterance }
  notify()
  synth.speak(utterance)
}

export function stopReading() {
  const was = current
  current = undefined
  window.speechSynthesis?.cancel()
  if (was) notify()
}
