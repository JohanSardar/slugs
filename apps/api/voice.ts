import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, constants, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { Problem } from '../../packages/db/index.ts'
import { silentWave } from '../../packages/voice/wav.ts'
import type { App } from './models.ts'

async function whisper() {
  const { RINKIE_WHISPER_CLI: cli, RINKIE_WHISPER_MODEL: model } = process.env
  if (!cli || !model || !isAbsolute(cli) || !isAbsolute(model)) return
  try {
    await access(cli, constants.X_OK)
    await access(model, constants.R_OK)
    if ((await stat(cli)).isFile() && (await stat(model)).isFile()) return { cli, model }
  } catch {
    // A missing model or executable must not prevent recording or attaching audio.
  }
}

export function voiceRoutes(app: App) {
  app.get('/api/voice', async (c) => c.json({ configured: !!(await whisper()) }))
  app.post('/api/voice', async (c) => {
    const { signal } = c.req.raw
    const config = await whisper()
    if (!config) throw new Problem('Dictation needs whisper.cpp and a model on this Instance.', 503)
    if (c.req.header('Content-Type')?.split(';')[0].toLowerCase() !== 'audio/wav')
      throw new Problem('Choose a WAV recording.', 415)
    const audio = Buffer.from(await c.req.arrayBuffer())
    if (audio.toString('latin1', 0, 4) !== 'RIFF' || audio.toString('latin1', 8, 12) !== 'WAVE')
      throw new Problem('Could not read the WAV recording.', 400)
    if (silentWave(audio))
      throw new Problem('The recording contains no sound. Check your microphone.', 422)

    // Pipe audio and text only. A non-dash output base keeps whisper.cpp 1.9's
    // normal stdout enabled for stdin input. No file output mode is selected.
    try {
      signal.throwIfAborted()
      const child = spawn(
        config.cli,
        ['-m', config.model, '-l', 'auto', '-np', '-nt', '-of', 'transcript', '-f', '-'],
        { signal, env: {}, stdio: ['pipe', 'pipe', 'ignore'] },
      )
      let transcript = ''
      child.stdout.setEncoding('utf8').on('data', (text) => (transcript += text))
      // A cancelled or failed recognizer can close the pipe before the last write.
      child.stdin.on('error', () => child.kill())
      child.stdin.end(audio)
      const [code] = await once(child, 'close')
      if (code !== 0) throw Error()
      const text = transcript.trim()
      if (!text)
        return c.json({ error: 'Whisper returned no text. Listen back or try again.' }, 422)
      return c.json({ text })
    } catch {
      if (signal.aborted) return c.body(null, 204)
      throw new Problem(
        'Whisper could not transcribe this recording. Check the local model and try again.',
        422,
      )
    }
  })
}
