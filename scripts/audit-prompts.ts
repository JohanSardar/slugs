import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface ThreadSummary {
  threadId: string
  title: string
  itemCount: number
  createdAt: string
  updatedAt: string
}

interface ThreadItem {
  position: number
  itemId: string
  runId?: string
  createdBy?: string
  type?: string
  text?: string
  textTruncated?: boolean
  nextTextOffset?: number | null
  updatedAt?: string
}

interface PromptEntry {
  threadId: string
  position: number
  updatedAt: string
  prompt: string
  priorAssistantContext: string
}

function callT3(tool: string, args: Record<string, unknown>): unknown {
  const nodeBin = process.env.T3_ACP_MCP_NODE
  if (!nodeBin) throw new Error('T3_ACP_MCP_NODE is not set')
  const entry = process.env.T3_ACP_MCP_ENTRYPOINT
  const cliArgs = entry ? [entry, 'acp-mcp-call', tool, JSON.stringify(args)] : ['acp-mcp-call', tool, JSON.stringify(args)]
  const out = execFileSync(nodeBin, cliArgs, {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  })
  const parsed = JSON.parse(out) as { structuredContent?: unknown }
  return parsed.structuredContent ?? parsed
}

function readFullText(threadId: string, item: ThreadItem): string {
  let text = item.text ?? ''
  let offset = item.nextTextOffset ?? null
  while (item.textTruncated && typeof offset === 'number' && offset > 0) {
    const page = callT3('t3_thread_read', {
      threadId,
      view: 'messages',
      itemId: item.itemId,
      textOffset: offset,
      maxCharsPerItem: 15000,
    }) as { items?: ThreadItem[] }
    const next = page.items?.[0]
    if (!next?.text) break
    text += next.text
    offset = next.nextTextOffset ?? null
    if (!next.textTruncated) break
  }
  return text
}

function listAllProjectThreads(): ThreadSummary[] {
  const seen = new Map<string, ThreadSummary>()
  for (const settled of [false, true]) {
    let cursor: number | undefined
    while (true) {
      const res = callT3('t3_thread_list', {
        includeSubagents: false,
        settled,
        limit: 100,
        ...(cursor !== undefined ? { cursor } : {}),
      }) as { threads?: ThreadSummary[]; nextCursor?: number | null }
      for (const t of res.threads ?? []) seen.set(t.threadId, t)
      if (res.nextCursor == null) break
      cursor = res.nextCursor
    }
  }
  return [...seen.values()]
}

function extractUserPrompts(threadId: string): PromptEntry[] {
  const allItems: ThreadItem[] = []
  let afterPosition = -1
  let pages = 0
  while (pages < 500) {
    pages++
    const res = callT3('t3_thread_read', {
      threadId,
      view: 'messages',
      afterPosition,
      limit: 100,
      maxCharsPerItem: 6000,
    }) as { items?: ThreadItem[]; nextPosition?: number | null; hasMore?: boolean }
    const batch = res.items ?? []
    if (batch.length === 0) break
    allItems.push(...batch)
    if (!res.hasMore || res.nextPosition == null || res.nextPosition <= afterPosition) break
    afterPosition = res.nextPosition
  }

  const entries: PromptEntry[] = []
  let lastAssistant = ''
  for (const item of allItems) {
    const isUser = item.createdBy === 'user' || item.type === 'user_message'
    const text = (item.text ?? '').trim()
    if (!isUser) {
      if (text) lastAssistant = text.slice(0, 600)
      continue
    }
    if (!text) continue
    // Skip internal T3 Code delegated-agent inter-thread messages
    if (text.startsWith('[T3 Code: the agent in T3 thread')) continue
    if (item.itemId?.includes('message%3Amcp%3A') || (item as { messageId?: string }).messageId?.startsWith('message:mcp:')) continue
    const full = item.textTruncated ? readFullText(threadId, item).trim() : text
    entries.push({
      threadId,
      position: item.position,
      updatedAt: item.updatedAt ?? '',
      prompt: full,
      priorAssistantContext: lastAssistant,
    })
  }
  return entries
}

function main() {
  const outDir = join(process.cwd(), 'reports/next/prompt-audit')
  mkdirSync(outDir, { recursive: true })

  const threads = listAllProjectThreads()
  console.log(`Found ${threads.length} top-level thread(s) in this project.`)

  const allEntries: PromptEntry[] = []
  for (const t of threads) {
    console.log(`Reading thread ${t.threadId} (${t.title}, ~${t.itemCount} items)...`)
    const prompts = extractUserPrompts(t.threadId)
    console.log(`  -> extracted ${prompts.length} real user prompts`)
    allEntries.push(...prompts)
  }

  writeFileSync(join(outDir, 'all-prompts.json'), JSON.stringify({ threads, prompts: allEntries }, null, 2))

  const mdLines: string[] = [
    '# Complete User Prompt Ledger (All Sessions)',
    '',
    `Generated: ${new Date().toISOString()}`,
    `Threads scanned: ${threads.length}`,
    `Total user prompts: ${allEntries.length}`,
    '',
  ]
  for (let i = 0; i < allEntries.length; i++) {
    const e = allEntries[i]!
    mdLines.push(`## #${i + 1} — pos ${e.position} (${e.updatedAt})`)
    if (e.priorAssistantContext) {
      mdLines.push(`> **Prior context:** ${e.priorAssistantContext.replace(/\n+/g, ' ').slice(0, 300)}`)
      mdLines.push('')
    }
    mdLines.push(e.prompt)
    mdLines.push('')
  }
  writeFileSync(join(outDir, 'all-prompts.md'), mdLines.join('\n'))
  console.log(`Wrote ${join(outDir, 'all-prompts.md')} (${allEntries.length} prompts).`)
}

main()
