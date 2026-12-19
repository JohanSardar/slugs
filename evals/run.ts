// Run the real-model end-to-end checks.
//
//   npm run eval -- --model provider/model [--out DIR]
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values: opt } = parseArgs({ options: { model: { type: 'string' }, out: { type: 'string' } } })
if (!opt.model?.includes('/')) throw Error('Usage: npm run eval -- --model provider/model [--out DIR]')
const out = opt.out ?? join('reports/evals', new Date().toISOString().replace(/[:.]/g, '-'))
await mkdir(out, { recursive: true })

async function run(script: string, dir: string) {
  const child = spawn(process.execPath, [script, '--model', opt.model!, '--out', dir], { stdio: 'inherit' })
  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', (c) => resolve(c ?? 1))
  })
  if (code !== 0) process.exit(code)
}

await run('evals/core.ts', join(out, 'core'))
await run('evals/more.ts', join(out, 'more'))
