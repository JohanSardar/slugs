import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { z } from 'zod'

const text = z.string().trim().min(1)
// The shared case format. `expect` and `forbid` guide a reviewer; nothing grades them as text.
export const evalCase = z.strictObject({
  id: text.regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, digits and hyphens.'),
  domain: text,
  title: text,
  steps: z
    .array(
      z.strictObject({
        day: z.number().nonnegative(),
        prompt: text,
        expect: z.array(text),
        forbid: z.array(text).optional(),
        // 'new' sends this step in a new conversation with the same Rink, without the chat history.
        chat: z.literal('new').optional(),
      }),
    )
    .min(1),
  rubric: z.array(text),
  sources: z.array(text).optional(),
})
// `x` lists cited X posts, `standards` cited external documents. A case that cites no X post is synthetic.
export type Citations = { x: string[]; standards: string[] }
export type EvalCase = z.infer<typeof evalCase> & { file: string; citations: Citations }

export function caseFiles(target: string) {
  const path = resolve(target)
  if (!existsSync(path)) return []
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => join(path, f))
}

// docs/evals/sources.json keeps verified X posts in `sources`, keyed by status id, and the external
// standards that cases cite in `standards`, keyed by the exact URL.
const xHost = /^https:\/\/(?:x|twitter)\.com\//
const catalogueFormat = z.object({
  sources: z.array(z.object({ id: text.regex(/^\d+$/, 'Use the X status id.'), url: text })),
  standards: z.array(
    z.strictObject({
      id: z
        .url({ protocol: /^https$/, error: 'Use the exact https URL that cases cite.' })
        .refine((u) => !xHost.test(u), 'X posts belong in sources.'),
      title: text,
      publisher: text,
    }),
  ),
})

function catalogueIds(catalogue: string, problems: string[]) {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(catalogue, 'utf8'))
  } catch (error) {
    problems.push(`${catalogue}: ${(error as Error).message}`)
    return
  }
  const parsed = catalogueFormat.safeParse(data)
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      problems.push(`${catalogue}: ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    return
  }
  const x = new Set<string>()
  const standards = new Set<string>()
  for (const s of parsed.data.sources) {
    if (!xHost.test(s.url) || !s.url.endsWith('/status/' + s.id))
      problems.push(`${catalogue}: source ${s.id}: url ${s.url} is not that X status`)
    if (x.has(s.id)) problems.push(`${catalogue}: source ${s.id} is listed twice`)
    x.add(s.id)
  }
  for (const s of parsed.data.standards) {
    if (standards.has(s.id)) problems.push(`${catalogue}: standard ${s.id} is listed twice`)
    standards.add(s.id)
  }
  return { x, standards }
}

export function loadCases(target: string, catalogue: string) {
  const problems: string[] = []
  const cases: EvalCase[] = []
  const known = catalogueIds(catalogue, problems)
  const seen = new Map<string, string>()
  const files = caseFiles(target)
  if (!files.length) problems.push('No case files at ' + target)
  for (const file of files) {
    const name = basename(file)
    let data: unknown
    try {
      data = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      problems.push(`${name}: not valid JSON (${(error as Error).message})`)
      continue
    }
    if (!Array.isArray(data)) {
      problems.push(`${name}: expected an array of cases`)
      continue
    }
    // Check each case on its own, so one malformed case does not hide problems in the others.
    const valid = data.flatMap((item, i) => {
      const parsed = evalCase.safeParse(item)
      if (parsed.success) return [parsed.data]
      for (const issue of parsed.error.issues)
        problems.push(`${name}: ${[i, ...issue.path].join('.')}: ${issue.message}`)
      return []
    })
    for (const c of valid) {
      const where = `${name}: ${c.id}`
      if (seen.has(c.id)) problems.push(`${where}: id already used in ${seen.get(c.id)}`)
      seen.set(c.id, name)
      c.steps.forEach((s, i) => {
        if (i && s.day < c.steps[i - 1].day)
          problems.push(
            `${where}: step ${i} is on simulated day ${s.day}, before the step above it`,
          )
      })
      const citations: Citations = { x: [], standards: [] }
      for (const s of c.sources ?? [])
        if (known?.x.has(s)) citations.x.push(s)
        else if (known?.standards.has(s)) citations.standards.push(s)
        else if (known)
          problems.push(
            `${where}: source "${s}" is neither an X post nor a standard in ${catalogue}`,
          )
      cases.push({ ...c, file, citations })
    }
  }
  return { cases, problems, catalogue }
}

// Case-specific hard-fact checks live beside the cases: cases/ pairs with facts/.
export function factsDir(target: string) {
  const path = resolve(target)
  const dir = existsSync(path) && statSync(path).isDirectory() ? path : dirname(path)
  return join(dirname(dir), 'facts')
}
