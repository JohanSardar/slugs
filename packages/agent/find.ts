import { z } from 'zod'
import { catalog } from '../connectors/catalog.ts'
import { categories, catalogSearch } from '../connectors/catalog-types.ts'
import { approvalReceipts } from './receipts.ts'
import { page } from './memory.ts'
import type { ModelOption, Rink } from '../contracts/index.ts'
import { type FileRef, listFiles, searchContents } from '../library/index.ts'
import { allowed } from '../tools/connections.ts'
import type { registry } from './effects.ts'
import type { Job } from './work.ts'

const key = ({ file, version }: FileRef) => file + ':' + version
const query = z.string().optional()
const areas = [
  'conversation',
  'library',
  'memory',
  'accounts',
  'routines',
  'work',
  'skills',
] as const

export function registerFind(
  add: ReturnType<typeof registry>['add'],
  j: Job,
  rink: Rink,
  local: boolean,
  memoryRoom: () => number,
  modelOptions?: () => Promise<ModelOption[]>,
) {
  const scope = { chat: j.chat, rink: j.rink }
  const direct = j.kind === 'chat' && !!j.origin && !j.parent
  const sources = modelOptions ? ([...areas, 'models'] as const) : areas
  const searchable = direct && !local ? ([...sources, 'apps'] as const) : sources
  add(
    'find',
    'Omit query to list everything in scope. Use a distinctive word or literal phrase (case-insensitive). For a correction, look up the old memory by a distinctive name or list memories without a query. Library searches names and supported text across versions. Use read_file with file and version to verify. Search accounts for connector tool names, then describe before use.' +
      (direct
        ? ' Search receipts for prior approvals, declines and actual tool results in this chat.' +
          (!local ? ' Apps lists the sign-in catalog.' : '')
        : ''),
    z.object({
      where: z.enum(direct ? ([...searchable, 'receipts'] as const) : searchable),
      query,
      after: z
        .string()
        .optional()
        .describe('Memory only: continue a memory listing from the next value find returned.'),
    }),
    async (
      tx,
      { where, query, after },
      _call,
      scan: Awaited<ReturnType<typeof searchContents>> | undefined,
    ) => {
      const q = query?.toLowerCase() ?? ''
      switch (where) {
        case 'conversation':
          return {
            value: await tx.all(
              `select m.id,m.chat,m.rink,m.role,m.body,m.parts,m.created
       from messages m join chats c on m.chat=c.id where (c.id=$1 or ($2 and c.kind in ('main','chat') and not c.temporary and $3=any(c.members)))
       and strpos(lower(m.body),$4)>0 order by m.seq`,
              [j.chat, !local, j.rink, q],
            ),
          }
        case 'library': {
          // Recheck access after the scan. Only join hits to the exact version searched.
          const rows = await listFiles(tx, scope)
          const latest = new Map(rows.map((row) => [row.file, row.version]))
          const hits = new Map(scan?.matches.map((row) => [key(row), row.terms]))
          const unavailable = new Set(scan?.unavailable.map(key))
          const files = []
          for (const { file, version, name, mime, bytes } of rows) {
            const ref = { file, version }
            const contentTerms = hits.get(key(ref))
            const unreadable = unavailable.has(key(ref))
            const lower = name.toLowerCase()
            if (
              !contentTerms &&
              !unreadable &&
              !lower.includes(q) &&
              !lower.replaceAll('-', ' ').includes(q.replaceAll('-', ' '))
            )
              continue
            files.push({
              file,
              version,
              name,
              mime,
              bytes,
              latest: q ? latest.get(file) : undefined,
              contentTerms,
              unavailable: unreadable || undefined,
            })
          }
          return { value: files }
        }
        case 'apps':
          return {
            value: catalog
              .filter(catalogSearch(q))
              .map(({ id, name, category }) => ({ id, name, category: categories[category] })),
          }
        case 'accounts':
          return {
            value: (await allowed(tx, j)).map((a) => ({
              account: a.id,
              label: a.name,
              apps: a.apps.length ? a.apps : undefined,
              problem: a.error ?? undefined,
              tools: a.capabilities
                .filter(
                  (c) =>
                    a.id.toLowerCase() === q ||
                    a.name.toLowerCase().includes(q) ||
                    a.apps.some((name) => name.toLowerCase().includes(q)) ||
                    a.kind.toLowerCase().includes(q) ||
                    (c.name + ' ' + c.description).toLowerCase().includes(q),
                )
                .map((c) => c.name),
            })),
          }
        case 'receipts':
          return { value: await approvalReceipts(tx, j, q) }
        case 'work':
          return {
            value: await tx.all(
              `select id,kind,title,progress,state,result,revision from runs where chat=$1 and rink=$2 and kind<>'chat'
        and strpos(lower(title),$3)>0 order by seq desc`,
              [j.chat, j.rink, q],
            ),
          }
        case 'models': {
          const matches = (await modelOptions!()).filter(({ id, name }) =>
            (id + ' ' + name).toLowerCase().includes(q),
          )
          // Many provider IDs share one set of supported levels.
          const groups = Map.groupBy(matches, (m) => JSON.stringify(m.efforts))
          return {
            value: {
              defaults: { model: rink.model, effort: rink.effort },
              selected: { model: j.model, effort: j.effort },
              matches: Array.from(groups.values(), (group) => ({
                efforts: group[0].efforts,
                ids: group.map((m) => m.id),
              })),
            },
          }
        }
        case 'routines':
          return {
            value: await tx.all(
              `select * from routines where rink=$1 and chat=$2 and strpos(lower(title||instruction),$3)>0`,
              [j.rink, j.chat, q],
            ),
          }
        case 'memory': {
          if (local) return { value: [] }
          const { memories, more, next } = await page(tx, j.rink, q, memoryRoom(), after)
          if (more)
            return {
              value: {
                memories,
                more,
                next,
                ...(!memories.length && { note: 'No context room is left for more memories.' }),
              },
            }
          return { value: memories }
        }
        case 'skills': {
          const files = Object.keys(rink.mind)
          const resources = files.filter((file) => file.startsWith('skill-resources/'))
          const skills = files.filter((k) => k.startsWith('skills/') && k.toLowerCase().includes(q))
          const matches = skills.map((key) => {
            const prefix =
              'skill-resources/' + key.slice('skills/'.length).replace(/\.md$/, '') + '/'
            const paths = resources.filter((file) => file.startsWith(prefix))
            return paths.length
              ? [key, rink.mind[key], { resources: paths }]
              : [key, rink.mind[key]]
          })
          // Skills refer to supporting files by relative path or filename.
          // Resolve every matching file so ambiguous names remain visible.
          if (q)
            for (const path of resources) {
              const name = path.toLowerCase()
              if (name === q || name.endsWith('/' + q)) matches.push([path, rink.mind[path]])
            }
          return { value: matches }
        }
      }
    },
    async (db, { where, query }, signal) =>
      where === 'library' && query
        ? searchContents(db, query, signal, scope, 'literal')
        : undefined,
  )
}
