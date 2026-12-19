// Permissioned control of the Mac that shared a folder. Nothing here runs unless
// the owner turned the capability on for this Machine on the Mac itself and then
// allowed the individual request on the Mac. The Instance can only ask.
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

export const capabilities = ['screen', 'clipboard', 'apps', 'shell'] as const
export type Capability = (typeof capabilities)[number]

const rect = z.strictObject({
  x: z.int().min(0),
  y: z.int().min(0),
  width: z.int().min(1),
  height: z.int().min(1),
})
export const controlAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('screenshot'), region: rect.optional() }),
  // The owner selects a region on the Mac and the pointer position comes with it.
  z.strictObject({ kind: z.literal('point'), prompt: z.string().trim().min(1).optional() }),
  z.strictObject({ kind: z.literal('clipboard-read') }),
  z.strictObject({ kind: z.literal('clipboard-write'), text: z.string() }),
  z.strictObject({ kind: z.literal('open'), app: z.string().trim().min(1).max(255) }),
  z.strictObject({ kind: z.literal('shell'), command: z.string().min(1) }),
])
export type ControlAction = z.infer<typeof controlAction>
/** The body the Instance sends. `from` is the Instance's own label for the asker. */
export const controlRequest = z.strictObject({ action: controlAction, from: z.string().optional() })

export type ControlResult =
  | { kind: 'screenshot'; png: string }
  | { kind: 'point'; png: string; pointer: { x: number; y: number } }
  | { kind: 'clipboard-read'; text: string }
  | { kind: 'clipboard-write' }
  | { kind: 'open' }
  | { kind: 'shell'; exitCode: number | null; stdout: string; stderr: string }

export type Approval = { capability: Capability; message: string; detail: string }
export type ControlPolicy = {
  /** Capabilities the owner turned on for this Machine on the Mac. */
  enabled(capability: Capability): boolean
  /** Ask the owner on the Mac. Resolves false when declined or cancelled. */
  approve(approval: Approval, signal: AbortSignal): Promise<boolean>
  /** Working directory for shell commands: the shared folder. */
  cwd: string
  platform?: Platform
}

export const capabilityOf: Record<ControlAction['kind'], Capability> = {
  screenshot: 'screen',
  point: 'screen',
  'clipboard-read': 'clipboard',
  'clipboard-write': 'clipboard',
  open: 'apps',
  shell: 'shell',
}
export const capabilityLabel: Record<Capability, string> = {
  screen: 'Screenshots',
  clipboard: 'Clipboard',
  apps: 'Open apps',
  shell: 'Shell commands',
}

/** What the owner reads before allowing a request. Show the exact command or text. */
export function describe(action: ControlAction, from?: string): Approval {
  const who = from ? from + ' wants to ' : 'Your Instance wants to '
  const capability = capabilityOf[action.kind]
  switch (action.kind) {
    case 'screenshot':
      return {
        capability,
        message:
          who +
          (action.region
            ? 'take a screenshot of part of this screen.'
            : 'take a screenshot of this screen.'),
        detail: action.region
          ? `Region ${action.region.width}×${action.region.height} at ${action.region.x}, ${action.region.y}. The image is sent to the Instance.`
          : 'The whole main display is sent to the Instance.',
      }
    case 'point':
      return {
        capability,
        message: who + 'see what you point at.',
        detail:
          (action.prompt ? '“' + action.prompt + '”\n\n' : '') +
          'After you allow, drag over the part of the screen to share. Press Escape to cancel.',
      }
    case 'clipboard-read':
      return {
        capability,
        message: who + 'read your clipboard.',
        detail: 'The current clipboard text is sent to the Instance.',
      }
    case 'clipboard-write':
      return { capability, message: who + 'replace your clipboard.', detail: action.text }
    case 'open':
      return { capability, message: who + 'open an app.', detail: action.app }
    case 'shell':
      return {
        capability,
        message: who + 'run a shell command in the shared folder.',
        detail: action.command,
      }
  }
}

export class ControlRefused extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export type Platform = {
  screenshot(region: z.infer<typeof rect> | undefined, signal: AbortSignal): Promise<string>
  point(signal: AbortSignal): Promise<{ png: string; pointer: { x: number; y: number } }>
  clipboardRead(signal: AbortSignal): Promise<string>
  clipboardWrite(text: string, signal: AbortSignal): Promise<void>
  open(app: string, signal: AbortSignal): Promise<void>
  shell(
    command: string,
    cwd: string,
    signal: AbortSignal,
  ): Promise<{ exitCode: number | null; stdout: string; stderr: string }>
}

function run(file: string, args: string[], signal: AbortSignal, input?: string, cwd?: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(file, args, { cwd, signal, stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (b: Buffer) => out.push(b))
    child.stderr.on('data', (b: Buffer) => err.push(b))
    child.on('error', reject)
    child.on('close', (code) =>
      resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      }),
    )
    child.stdin.end(input)
  })
}

async function capture(args: string[], signal: AbortSignal) {
  const dir = await mkdtemp(join(tmpdir(), 'rinkie-control-'))
  try {
    const file = join(dir, 'screen.png')
    const { code } = await run(
      '/usr/sbin/screencapture',
      [...args, '-x', '-t', 'png', file],
      signal,
    )
    const png = await readFile(file).catch(() => undefined)
    // An interactive capture cancelled with Escape writes no file.
    if (!png?.length)
      throw new ControlRefused(
        code === 0 ? 409 : 503,
        code === 0
          ? 'cancelled on the Mac'
          : 'macOS refused the screenshot. Check Screen Recording for Rinkie in System Settings',
      )
    return png.toString('base64')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// NSEvent reports the pointer from the bottom-left of the main display.
const pointerScript =
  'ObjC.import("AppKit");var p=$.NSEvent.mouseLocation;var h=$.NSScreen.screens.objectAtIndex(0).frame.size.height;JSON.stringify({x:Math.round(p.x),y:Math.round(h-p.y)})'

export const macPlatform: Platform = {
  screenshot: (region, signal) =>
    capture(
      region ? ['-R', [region.x, region.y, region.width, region.height].join(',')] : ['-m'],
      signal,
    ),
  async point(signal) {
    const png = await capture(['-i', '-s'], signal)
    const { stdout } = await run(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', pointerScript],
      signal,
    )
    return { png, pointer: JSON.parse(stdout) }
  },
  async clipboardRead(signal) {
    return (await run('/usr/bin/pbpaste', [], signal)).stdout
  },
  async clipboardWrite(text, signal) {
    const { code } = await run('/usr/bin/pbcopy', [], signal, text)
    if (code !== 0) throw new ControlRefused(503, 'macOS refused the clipboard change')
  },
  open: (app, signal) =>
    new Promise((resolve, reject) =>
      // The name is an argument, never a shell string.
      execFile('/usr/bin/open', ['-a', app], { signal }, (error) =>
        error ? reject(new ControlRefused(404, 'macOS could not open “' + app + '”')) : resolve(),
      ),
    ),
  async shell(command, cwd, signal) {
    const { code, stdout, stderr } = await run('/bin/zsh', ['-c', command], signal, undefined, cwd)
    return { exitCode: code, stdout, stderr }
  },
}

/** Check, ask, then act. Each step can refuse; nothing runs before the owner allows it. */
export async function control(
  policy: ControlPolicy,
  input: z.infer<typeof controlRequest>,
  signal: AbortSignal,
): Promise<ControlResult> {
  const { action } = input
  const approval = describe(action, input.from)
  if (!policy.enabled(approval.capability))
    throw new ControlRefused(
      403,
      capabilityLabel[approval.capability] +
        ' is off for this Machine. Turn it on in Rinkie on the Mac',
    )
  if (!(await policy.approve(approval, signal))) {
    signal.throwIfAborted()
    throw new ControlRefused(403, 'Declined on the Mac. Nothing ran')
  }
  // The owner may have turned the capability off while the question was open.
  if (!policy.enabled(approval.capability))
    throw new ControlRefused(
      403,
      capabilityLabel[approval.capability] + ' was turned off on the Mac. Nothing ran',
    )
  signal.throwIfAborted()
  const p = policy.platform ?? macPlatform
  switch (action.kind) {
    case 'screenshot':
      return { kind: 'screenshot', png: await p.screenshot(action.region, signal) }
    case 'point':
      return { kind: 'point', ...(await p.point(signal)) }
    case 'clipboard-read':
      return { kind: 'clipboard-read', text: await p.clipboardRead(signal) }
    case 'clipboard-write':
      await p.clipboardWrite(action.text, signal)
      return { kind: 'clipboard-write' }
    case 'open':
      await p.open(action.app, signal)
      return { kind: 'open' }
    case 'shell':
      return { kind: 'shell', ...(await p.shell(action.command, policy.cwd, signal)) }
  }
}
