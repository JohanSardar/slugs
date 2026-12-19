// Mono, signed 16-bit PCM in a standard RIFF/WAVE container, playable in the
// browser and directly readable by whisper.cpp.
export function wave(channels: Float32Array[], rate: number) {
  const bytes = channels[0].length * 2
  const buffer = new ArrayBuffer(44 + bytes)
  const view = new DataView(buffer)
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  tag(0, 'RIFF')
  view.setUint32(4, 36 + bytes, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // linear PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, bytes, true)
  for (let i = 0; i < channels[0].length; i++) {
    let sample = 0
    for (const channel of channels) sample += channel[i]
    const value = Math.round((sample / channels.length) * 32768)
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, value)), true)
  }
  return buffer
}

// Whisper can invent words for digital silence. Check only linear 16-bit PCM,
// with no amplitude threshold or assumptions about what speech sounds like.
// Walk the RIFF chunks: other writers put LIST or fact chunks before the data.
export function silentWave(bytes: Uint8Array) {
  if (bytes.length < 12) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return false
  let pcm16 = false
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true)
    const body = at + 8
    if (tag(at) === 'fmt ' && body + 16 <= bytes.length)
      pcm16 = view.getUint16(body, true) === 1 && view.getUint16(body + 14, true) === 16
    else if (tag(at) === 'data')
      return pcm16 && !bytes.subarray(body, Math.min(body + size, bytes.length)).some(Boolean)
    at = body + size + (size % 2)
  }
  return false
}
