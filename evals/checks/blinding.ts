import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { briefText, hiddenText, loadSessions } from '../interactive.ts'
import { inputLeak, inputText, numbers, outputLeak, spans } from '../proxy.ts'

/**
 * Replays recorded model exchanges through the proxy's two blinding checks:
 * hidden text in a model input, and a hidden brief number in an output that its input never had.
 * The 14 December runs went through a manual relay, so their requests are what Rinkie sent and
 * their responses are what the relay wrote. The independent grading found one exact leak there.
 *
 *   node evals/checks/blinding.ts reports/next/evals/run1 reports/next/evals/run3
 */
type Request = { messages: { role: string; content?: unknown; tool_calls?: unknown }[] }
let failures = 0
for (const dir of process.argv.slice(2)) {
  const defs = existsSync(join(dir, 'sessions-v1.json'))
    ? join(dir, 'sessions-v1.json')
    : 'evals/sessions/commercial.json'
  const { sessions } = loadSessions(defs)
  const hidden = new Set(
    sessions.flatMap((s) => hiddenText(s as never)).flatMap((t) => [...spans(t)]),
  )
  const briefs = new Set(sessions.flatMap((s) => briefText(s)).flatMap((t) => [...numbers(t)]))
  const outputs: string[] = []
  let inputs = 0
  const flagged: string[] = []
  for (let n = 1; existsSync(join(dir, 'relay', `req-${n}.json`)); n++) {
    const req = JSON.parse(readFileSync(join(dir, 'relay', `req-${n}.json`), 'utf8')) as Request
    const res = JSON.parse(readFileSync(join(dir, 'relay', `res-${n}.json`), 'utf8')) as {
      content?: string
      tool_calls?: unknown
    }
    const input = inputText(req.messages)
    // Owner text is every user message Rinkie forwarded.
    const owner = req.messages.filter((m) => m.role === 'user').map((m) => inputText([m]))
    const leaked = inputLeak(input, hidden, [...owner, ...outputs])
    if (leaked.length) flagged.push(`req-${n} input: ${leaked[0]}`)
    const output = (res.content ?? '') + (res.tool_calls ? JSON.stringify(res.tool_calls) : '')
    const suspect = outputLeak(output, input, briefs)
    if (suspect.length) flagged.push(`res-${n} output states ${suspect.join(', ')} unprompted`)
    outputs.push(output)
    inputs++
  }
  console.log(`${dir}: ${inputs} exchanges, ${flagged.length} flagged (definitions ${defs})`)
  for (const f of flagged) console.log('  ' + f)
  failures += flagged.length
}
process.exitCode = failures ? 1 : 0
