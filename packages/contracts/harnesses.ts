export const harnesses = ['pi', 'claude', 'codex', 'opencode', 'ozi'] as const
export type Harness = (typeof harnesses)[number]
export const harnessName: Record<Harness, string> = {
  pi: 'Pi',
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  ozi: 'Ozi',
}
export type HarnessGrant = { rink: string; cli: Harness }
