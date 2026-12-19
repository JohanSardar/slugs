import { silentWave, wave } from '../../../packages/voice/wav.ts'

// Use the device's native recorder. Decode only after capture has stopped, so
// playback, Library and the optional speech model all receive the same WAV.
async function wav(blob: Blob) {
  if (!blob.size) throw Error('No audio was captured. Try recording again.')
  const rate = 16000
  const decoder = new OfflineAudioContext(1, 1, rate)
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer())
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i))
  const buffer = wave(channels, rate)
  const silent = silentWave(new Uint8Array(buffer))
  return { clip: new Blob([buffer], { type: 'audio/wav' }), silent }
}

export async function record(signal: AbortSignal, started: (stop: () => void) => void) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext)
    throw Error('Recording needs microphone support and a secure connection or a local Instance.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const release = () => stream.getTracks().forEach((track) => track.stop())
  const parts: Blob[] = []
  let stopped = false
  try {
    // A permission prompt can outlive this dialog. Release a late stream too.
    signal.throwIfAborted()
    const recorder = new MediaRecorder(stream)
    const stop = () => {
      stopped = true
      if (recorder.state !== 'inactive') recorder.stop()
      release()
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      await new Promise<void>((resolve) => {
        recorder.ondataavailable = (e) => parts.push(e.data)
        recorder.onstop = () => resolve()
        // Even on an error, MediaRecorder delivers its final data before stop.
        recorder.onerror = () => {
          stopped = false
        }
        recorder.start()
        started(stop)
      })
    } finally {
      signal.removeEventListener('abort', stop)
    }
  } finally {
    release()
  }
  signal.throwIfAborted()
  return { ...(await wav(new Blob(parts))), interrupted: !stopped }
}
