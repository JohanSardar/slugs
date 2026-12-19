import type { CaseTrace } from './facts.ts'

const quote = (s: string) =>
  s
    .trim()
    .split('\n')
    .map((l) => '> ' + l)
    .join('\n')

export function caseReport(t: CaseTrace) {
  const out: string[] = []
  out.push(`## ${t.title}`, '')
  out.push(`\`${t.id}\` · ${t.domain} · model \`${t.model}\`${t.standIn ? ' (stand-in)' : ''}`)
  const list = (ids: string[]) => ids.map((s) => '`' + s + '`').join(', ')
  const { x, standards } = t.citations
  out.push('', x.length ? 'X evidence: ' + list(x) : 'Synthetic case: it cites no X evidence.')
  if (standards.length) out.push('', 'Standards: ' + list(standards))
  out.push('', '### Hard facts', '')
  for (const f of t.facts)
    out.push(`- ${f.pass ? 'PASS' : 'FAIL'} — ${f.name} (${f.source}): ${f.detail}`)
  out.push('', '### Judgement (fill in)', '', 'Verdict: pass / fail', '', 'Rubric:', '')
  for (const r of t.rubric) out.push(`- [ ] ${r}`)
  const seen = new Map<string, string>()
  const reviewed = new Set<string>()
  for (const s of t.steps) {
    const fresh = s.chat !== t.chat ? ' · new conversation' : ''
    out.push('', `### Step ${s.index} · simulated day ${s.simulatedDay}${fresh}`, '')
    out.push(
      `Wall clock ${s.wall.sent} → ${s.wall.settled} (not advanced for the simulated day). Outcome: ${s.outcome}${s.message ? ' — ' + s.message : ''}.`,
      '',
      '**Prompt**',
      '',
      quote(s.prompt),
      '',
    )
    if (s.expect.length || s.forbid.length) {
      out.push('**Reviewer evidence** (read the reply; nothing grades these as text)', '')
      for (const e of s.expect) out.push(`- [ ] Expect: ${e}`)
      for (const f of s.forbid) out.push(`- [ ] Forbid: ${f}`)
      out.push('')
    }
    out.push('**Replies**', '')
    if (!s.replies.length) out.push('_No reply in the conversation._', '')
    for (const r of s.replies) out.push(quote(r.body || '(no text)'), '')
    if (s.effects.length)
      out.push(
        '**Tools**: ' +
          s.effects
            .map((e) => `${e.tool} ${e.state}${e.outcome ? '/' + e.outcome : ''}`)
            .join(', '),
        '',
      )
    const open = s.decisions.filter((d) => !d.resolved)
    if (open.length)
      out.push(
        '**Open for the owner**: ' + open.map((d) => `${d.kind}: ${d.question}`).join('; '),
        '',
      )
    const failed = s.runs.filter((r) => r.run.state !== 'done')
    if (failed.length)
      out.push(
        '**Runs not done**: ' +
          failed
            .map((r) => `${r.run.kind} ${r.run.state}${r.run.error ? ': ' + r.run.error : ''}`)
            .join('; '),
        '',
      )
    const mem = s.after.memories.filter((m) => m.rink === t.rink)
    const rules = s.after.routines.filter((r) => r.rink === t.rink)
    const { skills } = s.after
    out.push(
      `After this step: ${mem.length} memories, ${rules.length} Routines, ${s.after.files.length} files, ` +
        `${skills.files.length} skills (Rink revision ${skills.revision}).`,
    )
    for (const m of mem) out.push(`- Memory: ${m.body}`)
    for (const r of rules)
      out.push(`- Routine: ${r.title} (${r.trigger}, ${r.zone}, next ${r.next_at ?? 'none'})`)
    // A fence longer than any backtick run in the skill shows its text unchanged.
    const show = (text: string) => {
      const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((r) => r.length + 1)))
      out.push('', fence + 'md', text.trimEnd(), fence, '')
    }
    for (const k of skills.files) {
      const changed = seen.get(k.path) !== k.sha256
      out.push(`- Skill: ${k.path} sha256 ${k.sha256.slice(0, 12)}${changed ? '' : ' (unchanged)'}`)
      if (changed) show(k.text)
      seen.set(k.path, k.sha256)
    }
    for (const k of skills.pending) {
      const first = !reviewed.has(k.decision + ' ' + k.path)
      out.push(
        `- Skill change awaiting review: ${k.path} sha256 ${k.sha256.slice(0, 12)}${first ? '' : ' (still open)'}`,
      )
      if (first && k.text.trim()) show(k.text)
      reviewed.add(k.decision + ' ' + k.path)
    }
    for (const path of seen.keys())
      if (!skills.files.some((k) => k.path === path)) {
        out.push(`- Skill removed: ${path}`)
        seen.delete(path)
      }
  }
  return out.join('\n')
}

export function runReport(
  meta: { started: string; finished: string; model: string; standIn: boolean; instance: string },
  traces: CaseTrace[],
) {
  const failed = traces.filter((t) => t.facts.some((f) => !f.pass))
  return [
    '# Rinkie evaluation run',
    '',
    `Started ${meta.started}, finished ${meta.finished} (wall clock). Instance: ${meta.instance}. Model: \`${meta.model}\`.`,
    '',
    meta.standIn
      ? '**Stand-in model.** Replies come from a scripted server. This run proves the runner and API plumbing only. It says nothing about answer quality.\n'
      : '',
    'Simulated days are labels from each case. The Instance clock was not moved, so scheduled work did not fire between steps.',
    '',
    `Hard facts: ${traces.length - failed.length} of ${traces.length} cases pass every fact. Judgement: pending for every case.`,
    '',
    traces.map(caseReport).join('\n\n'),
    '',
  ].join('\n')
}
