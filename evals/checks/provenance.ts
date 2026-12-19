import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eventsOf } from '../facts/records.ts'
import { briefText, loadSessions, unmatchedReplies, type SessionTrace } from '../interactive.ts'
import { decoded, inputText, numbers, outputLeak } from '../proxy.ts'

/**
 * Rechecks, from a finished run's files, that every Rink reply came from a recorded model
 * response, and that no response stated a hidden variant number its own request lacked. Logs written before tool arguments were decoded hold the text followed by raw JSON
 * arguments; split those back into text and argument strings first.
 *
 *   node evals/checks/provenance.ts reports/next/evals-real/runs/variant-0 ...
 */
function legacy(output: string) {
  for (let i = output.indexOf('{'); i >= 0; i = output.indexOf('{', i + 1)) {
    const objects = splitObjects(output.slice(i))
    if (objects) return [output.slice(0, i), ...objects.map(decoded)].join('\n')
  }
  return output
}
// Consecutive JSON objects with nothing between them, or undefined.
function splitObjects(text: string) {
  const out: string[] = []
  let depth = 0
  let start = 0
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
    } else if (c === '"') quoted = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) {
      out.push(text.slice(start, i + 1))
      start = i + 1
      if (start < text.length && text[start] !== '{') return
    }
  }
  if (depth || start !== text.length) return
  try {
    out.forEach((o) => JSON.parse(o))
  } catch {
    return
  }
  return out
}

let bad = 0
for (const dir of process.argv.slice(2)) {
  const log = readFileSync(join(dir, 'model.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'summary.json')) {
    const t = JSON.parse(readFileSync(join(dir, file), 'utf8')) as SessionTrace
    const output = log
      .filter((e) => e.session === t.id && e.status === 200)
      .map((e) => (e.output.includes('{') ? legacy(e.output) : e.output))
    const fallback = new Set(
      t.runs
        .filter((r) =>
          eventsOf(r).some((e) => e.kind === 'model.started' && e.data.model !== t.model),
        )
        .map((r) => r.run.id),
    )
    const replies = t.steps.flatMap((s) => s.replies.map((r) => ({ body: r.body, run: r.run })))
    const unmatched = unmatchedReplies(output, replies, fallback)
    bad += unmatched.length
    console.log(
      `${dir}/${t.id}: ${replies.length - unmatched.length}/${replies.length} replies match recorded output` +
        (fallback.size ? ` (${fallback.size} fallback runs exempt)` : ''),
    )
    for (const r of unmatched) console.log(`  run ${r.run}: ${r.body.slice(0, 100)}`)
    const session = loadSessions(t.file).sessions.find((s) => s.id === t.id)!
    const briefs = new Set(briefText(session).flatMap((b) => [...numbers(b)]))
    const answered = log.filter((e) => e.session === t.id && e.status === 200)
    const stated = answered.flatMap((e) => {
      const out = e.output.includes('{') ? legacy(e.output) : e.output
      const found = outputLeak(out, inputText(e.request.messages), briefs)
      return found.length ? [`${e.at}: ${found.join(', ')}`] : []
    })
    bad += stated.length
    console.log(
      `  ${answered.length - stated.length}/${answered.length} responses state no unseen variant number`,
    )
    for (const line of stated) console.log('  ' + line)
  }
}
process.exitCode = bad ? 1 : 0
