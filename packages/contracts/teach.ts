// Only the owner's approval view receives this snapshot. Never put it in tool feedback.
export type RinkProposal = {
  target: 'rink'
  subject: { name: string; mark: number } & (
    { kind: 'new'; model: string } | { kind: 'edit'; id: string; revision: number }
  )
  rename?: string
  files: { file: string; before?: string; after: string; mode: 'replace' | 'append' }[]
}
