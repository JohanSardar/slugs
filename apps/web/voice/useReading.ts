import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Message } from '../../../packages/contracts/index.ts'

// Only committed assistant messages from this live exchange reach this hook.
// Never read historical replies on enabling sound or replay them after reconnect.
export function useReading(replies: Message[], busy: boolean) {
  const synth = window.speechSynthesis
  const [voice, setVoice] = useState<SpeechSynthesisVoice>()
  const [enabled, enable] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, fail] = useState('')
  const current = useRef<SpeechSynthesisUtterance>(null)
  const seen = useRef(new Set<string>())

  function stop() {
    if (!current.current) return
    current.current = null
    synth.cancel()
    setReading(false)
  }
  useLayoutEffect(() => {
    if (!synth) return
    const update = () => setVoice(synth.getVoices().find((v) => v.default && v.localService))
    update()
    synth.addEventListener('voiceschanged', update)
    return () => {
      synth.removeEventListener('voiceschanged', update)
      stop()
    }
  }, [synth])

  useEffect(() => {
    if (!enabled) {
      for (const m of replies) seen.current.add(m.id)
      return
    }
    if (!voice || busy || current.current) return
    const next = replies.find((m) => m.body && !seen.current.has(m.id))
    if (!next) return
    seen.current.add(next.id)
    const utterance = new SpeechSynthesisUtterance(next.body)
    utterance.voice = voice
    utterance.onend = utterance.onerror = (event: SpeechSynthesisEvent) => {
      if (current.current !== utterance) return
      current.current = null
      setReading(false)
      if ('error' in event && event.error !== 'interrupted' && event.error !== 'canceled')
        fail('Could not read aloud. The reply is in chat.')
    }
    current.current = utterance
    setReading(true)
    fail('')
    synth.speak(utterance)
  }, [replies, enabled, voice, busy, synth])

  return {
    enabled,
    available: !!voice,
    reading,
    error,
    stop,
    toggle() {
      if (enabled) stop()
      fail('')
      enable(!enabled)
    },
  }
}
