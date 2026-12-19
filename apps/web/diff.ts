import diffSequence from '@jest/diff-sequences'

export type DiffLine = {
  type: 'same' | 'add' | 'remove'
  text: string
  before?: number
  after?: number
}

/** Shared, linear-space line comparison for Mind and Library revisions. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  function common(count: number, startA: number, startB: number) {
    while (i < startA) lines.push({ type: 'remove', text: a[i], before: ++i })
    while (j < startB) lines.push({ type: 'add', text: b[j], after: ++j })
    while (count-- > 0) lines.push({ type: 'same', text: a[i], before: ++i, after: ++j })
  }
  diffSequence(a.length, b.length, (x, y) => a[x] === b[y], common)
  common(0, a.length, b.length)
  return lines
}
