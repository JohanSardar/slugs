import { z } from 'zod'
import type { Chat, Rink } from '../contracts/index.ts'
import type { RinkProposal } from '../contracts/teach.ts'
import { Problem, type Tx } from '../db/index.ts'
import { saveProfile } from '../db/workspace.ts'
import type { ask } from './decisions.ts'
import type { registry } from './effects.ts'
import type { Job } from './work.ts'

type Profile = Pick<Rink, 'id' | 'name' | 'mark' | 'revision' | 'mode' | 'contacts' | 'mind'>

const text = z.string().trim().min(1)
const change = z.strictObject({
  target: text.describe('new, self or a listed peer ID'),
  name: text.optional().describe('For creation or a requested rename only'),
  files: z
    .array(
      z.strictObject({
        file: text,
        mode: z.enum(['append', 'replace']).describe('Append adds text without reading the file.'),
        text: z
          .string()
          .describe(
            'For SOUL.md and AGENTS.md, the owner’s brief or selected template, without your own inherited rules. For a skill, the complete reusable procedure.',
          ),
      }),
    )
    .optional(),
  review: z
    .boolean()
    .optional()
    .describe('For self edits, request a preview when asked or uncertain in Auto.'),
})

// Serialize with manual edits and contact revocations. A contact allows a blind
// proposal only. Do not let the model probe a file's contents or existence.
async function profiles(tx: Tx, j: Job, id = j.rink) {
  if (j.kind !== 'chat' || j.parent || !j.origin) return
  const rows = await tx.all<Profile>(
    `select r.id,r.name,r.mark,r.revision,r.mode,r.contacts,r.mind
       from rinks r join chats c on c.id=$2 and c.members=array[$1::text]
       join messages m on m.chat=c.id and m.id=$3 and m.role='user'
       where c.kind in ('main','chat') and not c.temporary and r.id=any($4)
       order by r.id for update of r for share of c`,
    [j.rink, j.chat, j.origin, [j.rink, id]],
  )
  const author = rows.find((r) => r.id === j.rink)
  const target = rows.find((r) => r.id === id)
  if (author && target && (id === j.rink || author.contacts.includes(id))) return { author, target }
}

const stale = 'The profile or its access changed. Nothing was saved.'

async function save(tx: Tx, j: Job, proposal: RinkProposal, current: Profile) {
  const { subject, files, rename } = proposal
  const create = subject.kind === 'new'
  const mind = create ? {} : { ...current.mind }
  // Replacing a file with nothing removes it, so a removed skill is no longer offered.
  for (const f of files)
    if (f.after.trim()) mind[f.file] = f.after
    else delete mind[f.file]
  await saveProfile(
    tx,
    j.id,
    create
      ? { name: subject.name, model: subject.model, mark: subject.mark, mind }
      : { name: rename ?? current.name, mind },
    create ? undefined : current.id,
  )
  return {
    saved: create
      ? 'Created with a main chat and no account or contact grants. The owner can open it from the sidebar.'
      : 'Changes already applied to the Rink.',
  }
}

export async function approveRink(tx: Tx, j: Job, proposal: RinkProposal) {
  const { subject } = proposal
  const live = await profiles(tx, j, subject.kind === 'edit' ? subject.id : undefined)
  if (!live || (subject.kind === 'edit' && live.target.revision !== subject.revision))
    return { error: stale }
  return save(tx, j, proposal, live.target)
}

export function registerTeach(
  add: ReturnType<typeof registry>['add'],
  j: Job,
  rink: Rink,
  chat: Chat,
  request: typeof ask,
) {
  if (
    j.kind !== 'chat' ||
    j.parent ||
    !j.origin ||
    chat.temporary ||
    (chat.kind !== 'main' && chat.kind !== 'chat')
  )
    return
  add(
    'configure_rink',
    'Create a named Rink with SOUL.md (voice) and AGENTS.md (instructions) from a description or template. Rename, edit or teach skills/name.md. Append preserves existing text. Replace overwrites the whole file; empty text removes it. When the owner corrects a skill, read it with find and replace it with the whole corrected procedure instead of appending a contradiction. The owner reviews creation and peer edits. Self edits follow your mode. Permissions are outside this tool.',
    change,
    async (tx, v, call) => {
      const peer = v.target !== 'new' && v.target !== 'self' ? v.target : undefined
      if (peer && !rink.contacts.includes(peer))
        throw new Problem('Use new, self or a listed peer ID.')
      if (v.target === 'new' && !v.name) throw new Problem('Provide a name for the new Rink.')
      const live = await profiles(tx, j, peer)
      if (!live || live.author.revision !== rink.revision) throw new Problem(stale, 409)
      const { target } = live
      const subject: RinkProposal['subject'] =
        v.target === 'new'
          ? {
              kind: 'new',
              name: v.name!,
              ...(await tx.one<{ model: string; mark: number }>(
                'select model, (count(*) over ())::int % 5 mark from rinks order by created limit 1',
              )),
            }
          : {
              kind: 'edit',
              id: target.id,
              name: target.name,
              mark: target.mark,
              revision: target.revision,
            }
      const files: RinkProposal['files'] = []
      for (const { file, text, mode } of v.files ?? []) {
        if (
          !['SOUL.md', 'AGENTS.md'].includes(file) &&
          !(file.startsWith('skills/') && file.slice('skills/'.length).trim())
        )
          throw new Problem('Use SOUL.md, AGENTS.md or skills/<name>.')
        if (files.some((f) => f.file === file)) throw new Problem('Combine edits to the same file.')
        const before = subject.kind === 'edit' ? target.mind[file] : undefined
        const after =
          mode === 'append' && before
            ? before + (before.endsWith('\n') || text.startsWith('\n') ? '' : '\n') + text
            : text
        files.push({ file, before, after, mode })
      }
      const proposal: RinkProposal = {
        target: 'rink',
        subject,
        rename: subject.kind === 'edit' && v.name !== subject.name ? v.name : undefined,
        files,
      }
      if (subject.kind === 'edit' && !proposal.rename && !files.length)
        throw new Problem('Supply a new name or changed files. This tool cannot grant access.')
      if (v.target !== 'self' || live.author.mode === 'ask' || v.review) {
        const question =
          subject.kind === 'new' ? 'Create ' + subject.name + '?' : 'Apply these changes?'
        return request(tx, j, call, question, proposal)
      }
      return { value: await save(tx, j, proposal, target) }
    },
  )
}
