import { compareImport, compareRead } from './evidence.ts'
import { registerWeb } from '../tools/web.ts'
import { registerWorkspace } from '../tools/workspace.ts'
import { setupRequest } from './setup.ts'
import { registerFind } from './find.ts'
import { registerTeach } from './teach.ts'
import { registerPlugins } from '../extensions/chat.ts'
import { registerMemory } from './memory.ts'
import { peerChat, requireExchange } from './peers.ts'
import { canWait } from './joins.ts'
import { harness, prepareHarness } from '../harnesses/index.ts'
import { harnessName } from '../contracts/harnesses.ts'
import { remote, remoteAction } from '../tools/remote.ts'
import { registerCapabilities, type CapabilityContext } from '../tools/capabilities.ts'
import { z } from 'zod'
import { type DB, id, Problem } from '../db/index.ts'
import type { Chat, ModelOption, Rink, Rule } from '../contracts/index.ts'
import { readFileVersion, saveFile } from '../library/index.ts'
import { saveRule } from '../routines/index.ts'
import { inspect, prepareGoogle } from '../tools/connections.ts'
import { cardRefs } from '../contracts/cards.ts'
import { card, ref } from '../tools/cards.ts'
import { assessment } from './review.ts'
import { registry, reserveWrite } from './effects.ts'
import { enqueue, redirect, returnedResult, type Job } from './work.ts'
import { answerDecision, ask, requestApproval } from './decisions.ts'

const text = z.string().min(1)
export function makeTools(
  db: DB,
  j: Job,
  rink: Rink,
  chat: Chat,
  available: {
    zone: string
    work: { id: string; revision: number; kind: string }[]
    accounts: unknown[]
    machines: unknown[]
    screens: { id: string; harnesses: string[]; harnessReceipts?: { resume: string }[] }[]
    receipts?: { receipt?: number; importReceipt?: number }[]
    questions?: { id: string; kind: string }[]
    capabilities?: CapabilityContext
  },
  modelOptions: () => Promise<ModelOption[]>,
  memoryRoom: () => number,
) {
  const { tools, add } = registry(db, j)
  const local = chat.temporary || (chat.kind !== 'main' && chat.kind !== 'chat')
  const delegated = j.kind === 'helper' || j.kind === 'peer'
  const scope = { chat: j.chat, rink: j.rink }
  const canSchedule = !local && (j.kind === 'chat' || j.kind === 'routine')
  registerFind(add, j, rink, local, memoryRoom, canSchedule ? modelOptions : undefined)
  add(
    'read_file',
    'Open a Library version as text or an image. Use the file ID and version from find. If missing, look it up again.',
    ref,
    async (tx, f) => {
      const file = await readFileVersion(tx, f, scope, true).catch((error) => {
        if (error instanceof Problem && error.status === 404)
          throw new Problem(
            'This exact Library version is unavailable. If you used a name, use find in library to check the file ID and version. A copy is a separate file.',
            404,
          )
        throw error
      })
      if (file.mime.startsWith('image/'))
        return {
          value: file.name,
          image: { mimeType: file.mime, data: Buffer.from(file.bytes).toString('base64') },
        }
      try {
        return {
          value: {
            name: file.name,
            content: new TextDecoder('utf-8', { fatal: true }).decode(file.bytes),
          },
        }
      } catch {
        throw new Problem('Binary file. Transfer it to a Computer for processing.')
      }
    },
  )
  if (j.kind === 'check') {
    if (available.receipts?.some((r) => r.importReceipt !== undefined))
      add(
        'compare_import',
        'Verify the source of a listed Library import. Supply its importReceipt number, account ID and the exact WebDAV path, Microsoft source (drive, item and eTag) or Google source. For Google Drive give the file ID and Drive version string, plus exportMimeType only for an export. For Gmail give the message ID and exact MIME part ID. Read access is sufficient. An unavailable result cannot distinguish a mismatched claim from a change in access.',
        z.strictObject({
          receipt: z.int(),
          account: text,
          path: text.optional(),
          microsoft: z.strictObject({ drive: text, item: text, eTag: text }).optional(),
          google: z
            .union([
              z.strictObject({ id: text, version: text, exportMimeType: text.optional() }),
              z.strictObject({ messageId: text, partId: z.string() }),
            ])
            .optional(),
        }),
        async (tx, v) => ({ value: await compareImport(tx, j, v) }),
      )
    if (available.receipts?.some((r) => r.receipt !== undefined))
      add(
        'compare_read',
        'Compare a numbered read receipt with the exact path and complete text. Reports a final LF or CRLF separately. This checks the recorded read, never the live file.',
        z.object({ receipt: z.number().int(), path: text, text: z.string() }),
        async (tx, v) => ({ value: await compareRead(tx, j, v) }),
      )
    add(
      'review',
      'Judge the requested outcome. Chat attachments are published after the Check. An unfulfilled request is incomplete even when the report accurately describes a denial or failure. Cite evidence and gaps.',
      assessment,
      async () => ({}),
    )
    return tools
  }
  registerWeb(add)
  registerWorkspace(add, j.rink, local ? j.chat : undefined)
  add(
    'save_file',
    'Save UTF-8 text to the Library. Rinkie attaches it automatically. Supply base only to revise that exact version. For a Page, save self-contained .html. Preview supports inline CSS, SVG, native controls (:has, :checked), Ghoul variables (--gh-ink, --gh-bg, --gh-surface, --gh-muted, --gh-edge, --gh-accent) with fallbacks and label.gh-switch around a checkbox. No scripts, links, network or submissions in Preview.' +
      (j.payload.joinRevision ? ' Give the ID and version in plain text.' : ''),
    z.object({
      name: text,
      content: z.string(),
      mime: z.string().optional(),
      base: ref.optional(),
    }),
    async (tx, v) => {
      const result = await saveFile(tx, {
        ...scope,
        name: v.name,
        mime: v.mime ?? 'text/plain',
        base: v.base,
        bytes: Buffer.from(v.content),
        run: j.id,
        revision: j.revision,
      })
      return { value: result, part: { type: 'file', ...result } }
    },
  )
  add(
    'delegate',
    'Start independent work while we chat. Keep the owner’s scope and requested deliverables. Include needed evidence and file references. Helpers can ask for missing details. Peers receive only the title and brief. Their private files stay in their chat. ' +
      (delegated
        ? 'Your reply gets an independent Check automatically. No need to delegate that Check.'
        : 'Each result gets an independent Check automatically.'),
    z.object({
      title: text
        .trim()
        .min(1)
        .describe(
          'First live activity, starting with an -ing verb, e.g. “Building the comparison chart”. Put the assignment in brief.',
        ),
      brief: text,
      peer: z
        .string()
        .optional()
        .describe('Omit for a local Helper. Use a listed peers[].id for a peer Rink.'),
      fork: z.boolean().optional(),
      messages: z.array(text).optional(),
      ...(canWait(j)
        ? {
            wait: z
              .boolean()
              .optional()
              .describe(
                'Resume here after all jobs marked wait in this turn finish their independent Checks. Other jobs follow up in chat.',
              ),
          }
        : {}),
    }),
    async (tx, v) => {
      let target = scope,
        kind: 'helper' | 'peer' = 'helper'
      if (v.peer && v.peer !== j.rink) {
        target = { chat: await peerChat(tx, j, v.peer), rink: v.peer }
        kind = 'peer'
        if (!v.wait || target.chat !== j.chat) {
          await tx.all("insert into messages(id,chat,role,body,run) values($1,$2,'event',$3,$4)", [
            id(),
            target.chat,
            rink.name + ' asked for ' + v.title + '\n' + v.brief,
            j.id,
          ])
          tx.emit('message.created', { chat: target.chat })
        }
      }
      const child = await enqueue(
        tx,
        {
          ...target,
          kind,
          title: v.title,
          input: v.brief,
          model: kind === 'peer' ? null : rink.helper_model,
          payload: {
            delegatedBy: j.rink,
            joinRevision: v.wait ? j.revision : undefined,
            fork: kind === 'helper' && v.fork,
            refs: kind === 'helper' ? v.messages : undefined,
          },
        },
        j,
      )
      return v.wait
        ? { waitFor: [child.id], value: { run: child.id, returns: 'here in joined after Checks' } }
        : { value: { run: child.id, submitted: true, returns: 'automatically' } }
    },
  )
  if (canWait(j) && j.revision > 1 && j.joined?.length)
    add(
      'wait_for',
      'Select earlier jobs from joined for their checked reports, including paused or finished jobs.',
      z.object({ runs: z.array(text).min(1) }),
      async (tx, { runs }) => {
        for (const id of runs) {
          const child = j.joined?.find((c) => c.id === id)
          if (!child) throw new Problem('Select runs from joined.')
          if (child.kind === 'peer') await requireExchange(tx, j, child)
        }
        await tx.all(
          `update runs set payload=jsonb_set(payload,'{joinRevision}',to_jsonb($2::integer))
           where parent=$1 and id=any($3) and payload ? 'joinRevision'`,
          [j.id, j.revision, runs],
        )
        return { waitFor: runs, value: { runs, returns: 'here in joined after Checks' } }
      },
    )
  const canSetup = !local && j.kind === 'chat' && !j.parent
  const ownerAnswer = available.questions?.some((q) => q.kind === 'answer')
  add(
    'ask',
    delegated
      ? 'Wait for missing information from the requesting Rink. Only ask keeps a question pending. A final reply ends this job.'
      : ownerAnswer
        ? 'Ask for new missing information. For answers in chat use respond.'
        : 'Ask the owner in Needs you and wait. A chat answer may cover multiple questions. Resume only your own job.',
    z.object({
      question: text,
      ...(canSetup
        ? {
            setup: text
              .optional()
              .describe(
                'Show setup and resume on success. Use an app name or catalog ID, a listed account or Machine ID, "mcp" for a custom server, "webdav", "machine" for a folder or "computer" for a desktop. The owner enters connection details privately.',
              ),
            write: z
              .boolean()
              .optional()
              .describe('True when the requested operation needs write access.'),
          }
        : {}),
    }),
    async (tx, v, call) =>
      ask(
        tx,
        j,
        call,
        v.question,
        typeof v.setup === 'string'
          ? await setupRequest(tx, j, v.setup, v.write === true)
          : undefined,
      ),
  )
  add(
    'progress',
    'Update live Activity as the work changes. Start with an -ing verb and name the specific subject, e.g. “Checking tuition at Rutgers”.',
    z.object({ update: text }),
    async (tx, v) => {
      await tx.all('update runs set progress=$2,updated=now() where id=$1', [j.id, v.update])
      tx.emit('run.progress', j, { update: v.update })
      return {}
    },
  )
  if (!delegated) {
    const ids = available.questions?.map((q) => q.id) ?? []
    const internal = available.questions?.some((q) => q.kind === 'internal')
    const batch = ownerAnswer && !internal && ids.length > 1
    if (ids.length)
      add(
        'respond',
        ownerAnswer
          ? 'Apply the owner’s chat answer to the matching Needs you question' +
              (batch ? 's in one call.' : '.') +
              ' Keep combined replies together. Needs you saves the exact message with this Rink here without forwarding it to Helpers or peers. Cannot approve actions.'
          : 'Send only the relevant answer to the waiting Helper or peer. Keep unrelated details private. Call ask if you need the owner’s answer first.',
        z.object({
          decision: batch
            ? z.array(z.enum(ids)).min(1).describe('All matching questions[].id')
            : z.enum(ids),
          ...(internal
            ? {
                answer: ownerAnswer
                  ? text.optional().describe('Only for internal Helper questions.')
                  : text,
              }
            : {}),
          ...(ownerAnswer
            ? {
                finish: z
                  .boolean()
                  .optional()
                  .describe(
                    'True if this only answers questions. The jobs will reply. Otherwise handle the separate request here.',
                  ),
              }
            : {}),
        }),
        async (tx, v) => {
          const selected = [...new Set(Array.isArray(v.decision) ? v.decision : [v.decision])]
          // A combined answer can span nested jobs. Lock only its Runs, in
          // Stop's order (parents before children, then seq within each level).
          if (selected.length > 1)
            await tx.all(
              `with recursive path as (
                 select id target,parent,0 depth from runs
                   where id in (select run from decisions where id=any($1))
                 union all
                 select p.target,r.parent,p.depth+1 from path p join runs r on r.id=p.parent
               )
               select r.id from path p join runs r on r.id=p.target
                 where p.parent is null order by p.depth,r.seq for update of r`,
              [selected],
            )
          const alreadyAnswered: string[] = []
          for (const id of selected) {
            const kind = await answerDecision(
              tx,
              id,
              typeof v.answer === 'string' ? v.answer : undefined,
              j,
            )
            if (kind === 'already_answered') alreadyAnswered.push(id)
          }
          return available.questions?.some((q) => q.kind === 'answer' && selected.includes(q.id))
            ? {
                finish: v.finish === true || undefined,
                value: {
                  relayed: selected.length > alreadyAnswered.length,
                  alreadyAnswered: alreadyAnswered.length ? alreadyAnswered : undefined,
                  delivery: 'The original jobs report their own results.',
                },
              }
            : {}
        },
      )
    const activeChat = available.work.some((w) => w.kind === 'chat')
    add(
      'manage',
      'Redirect, pause, resume or stop work by work[].id. A reply identifies its work. Steering supersedes pending questions and approvals.' +
        (activeChat
          ? ' Chat jobs are your own earlier turns, still working. Use steer for changes so that turn continues with its results. Do unrelated work here.'
          : '') +
        (j.joined?.length
          ? ' Preserve pauses while waiting unless the owner explicitly asks to resume.'
          : ''),
      z.object({
        run: text,
        action: z.enum(['steer', 'stop', 'pause', 'resume']),
        instruction: z.string().optional(),
        ...(activeChat
          ? {
              finish: z
                .boolean()
                .optional()
                .describe(
                  'True when this only redirects an earlier chat turn. It will reply itself.',
                ),
            }
          : {}),
        title: text
          .trim()
          .min(1)
          .optional()
          .describe('On steer, name the new activity with an -ing verb if the work changed.'),
      }),
      async (tx, v) => {
        const revision = available.work.find((job) => job.id === v.run)?.revision
        const job = await tx.one(
          `select kind from runs where id=$1 and chat=$2 and rink=$3 and
             (kind in ('helper','routine') or (kind='chat' and $4 and parent is null and origin is not null))`,
          [v.run, j.chat, j.rink, revision !== undefined],
        )
        await redirect(tx, v.run, v.action, {
          instruction: v.instruction,
          by: j,
          title: v.title,
          revision,
        })
        if (v.action === 'steer' && job.kind === 'chat')
          return { value: { updated: v.run, continuesInThisChat: true }, finish: v.finish === true }
        return {}
      },
    )
    add(
      'present',
      'Show a comparison, chart, choice, story, estimate, places, interactive HTML widget, audio memo, draft or booking card. For a finished answer call this alone with lead and card. Keep ordinary answers in prose.',
      z.object({
        lead: z
          .string()
          .optional()
          .describe(
            'Your reply above the card. The reader sees every field. Omit to keep working.',
          ),
        card,
      }),
      async (tx, v) => {
        for (const image of cardRefs(v.card)) await readFileVersion(tx, image, scope, true)
        // Also support open windows whose Story renderer expects a body.
        const part = v.card.type === 'story' ? { ...v.card, body: v.card.body ?? '' } : v.card
        return { value: 'Shown.', part }
      },
    )
    if (!local) {
      registerMemory(add, j)
      registerTeach(add, j, rink, chat, ask)
      registerPlugins(add, j, chat, ask)
      add(
        'schedule',
        'Save an authorized cron, one-time or event schedule in its IANA zone (defaults to saved zone or current zone). Use one recurring or event schedule with the requested dates. Omit unchanged dates and overrides. Use null to clear. If asked only to watch, schedule without checking now. Respect alert conditions in the setup reply too.',
        z.object({
          id: text
            .optional()
            .describe(
              'Omit when creating. To edit, copy the exact id and version from find in routines.',
            ),
          version: z.int().optional(),
          starts_at: text
            .nullish()
            .describe(
              'Only for an explicit start. Otherwise omit so the next occurrence counts, including today. First local day (YYYY-MM-DD) or inclusive ISO datetime. Use an offset for repeated hours.',
            ),
          ends_at: text
            .nullish()
            .describe(
              'Cron or event only. Through the entire last local day (YYYY-MM-DD) or stop at this ISO datetime (exclusive). Use an offset for repeated hours.',
            ),
          title: text,
          instruction: text.describe(
            'What to do each time. Resolve relative schedule limits like “starting tomorrow” into the date fields. Leave setup timing out of this instruction.',
          ),
          trigger: text.describe(
            'Raw cron such as 0 9 * * * (no cron: prefix), once:ISO-time or event:name.',
          ),
          zone: text.optional(),
          model: text
            .nullish()
            .describe(
              'Requested override. Use find in models by full name for IDs and reasoning efforts.',
            ),
          effort: text.nullish(),
          enabled: z.boolean(),
        }),
        async (tx, v) => {
          const old = v.id
            ? await tx.one<Pick<Rule, 'zone' | 'model' | 'effort'>>(
                'select zone,model,effort from routines where id=$1 and chat=$2 and rink=$3 for update',
                [v.id, j.chat, j.rink],
              )
            : undefined
          // An offline provider must not prevent unrelated edits to a saved routine.
          if ((v.model && v.model !== old?.model) || (v.effort && v.effort !== old?.effort)) {
            const key = (v.model === undefined ? old?.model : v.model) ?? rink.model
            const choice = (await modelOptions()).find((m) => m.id === key)
            if (!choice)
              throw new Problem('Model unavailable. Check the exact ID with find in models.')
            if (v.effort && !choice.efforts.includes(v.effort))
              throw new Problem(
                `Unsupported effort for ${key}. Choose ${choice.efforts.join(', ') || 'the model default'}.`,
              )
          }
          return {
            value: await saveRule(tx, {
              ...scope,
              ...v,
              zone: v.zone ?? old?.zone ?? available.zone,
              computer: v.id ? undefined : j.payload.computer,
            }),
          }
        },
      )
    }
  }
  if (j.kind === 'routine') {
    add(
      'save_routine_note',
      'Leave comparison data for the next check of this routine. A new note replaces the previous one.',
      z.object({ note: text }),
      async () => ({ value: { saved: true } }),
    )
  }
  if (j.kind === 'routine' || returnedResult(j)) {
    add(
      'stay_quiet',
      j.kind === 'routine'
        ? 'Complete this check without a chat message if nothing warrants an update.'
        : 'Finish without another message if this result is already covered in chat or no longer wanted. Deliver requested files and any new findings.',
      z.object({ reason: text }),
      async () => ({ value: { quiet: true } }),
    )
  }
  if (available.accounts.length) {
    const account = text.describe(
      'Exact account id from context or find in accounts, not its name.',
    )
    add(
      'describe',
      'Load the input schema and access for one connected tool.',
      z.object({ account, tool: text }),
      async (tx, v) => ({ value: (await inspect(tx, j, v.account, v.tool)).cap }),
    )
    add(
      'use',
      'Run the named tool on the selected account using its schema. The approval control handles confirmation, including in Ask mode.',
      z.object({
        account,
        tool: text,
        args: z.record(z.string(), z.unknown()),
        review: z.boolean().optional(),
      }),
      async (tx, v, call, prepared: Awaited<ReturnType<typeof prepareGoogle>>) => {
        const { a, cap, attachments, upload } = await inspect(
          tx,
          j,
          v.account,
          v.tool,
          v.args,
          prepared,
        )
        const action = {
          account: a.id,
          label: a.name,
          version: a.grant_version,
          tool: v.tool,
          args: v.args,
          attachments,
          upload,
          google: prepared && 'google' in prepared ? prepared.google : undefined,
        }
        if (!cap.readOnly) await reserveWrite(tx, j, call, a.grant_version)
        if (!cap.readOnly && (a.mode === 'ask' || a.ask_first || v.review))
          return requestApproval(tx, j, call, action)
        return { action }
      },
      (_, v, signal) => prepareGoogle(db, j, v, signal),
    )
  }
  const computers = available.screens.filter((c) => c.harnesses.length)
  if (computers.length) {
    const hasPrevious = computers.some((c) => c.harnessReceipts?.length)
    const options = harness.extend({
      id: z.enum(computers.map((c) => c.id)),
      cli: z.enum(
        harness.shape.cli.options.filter((cli) => computers.some((c) => c.harnesses.includes(cli))),
      ),
    })
    add(
      'harness',
      'Run a coding assistant with this Computer’s files, tools and account. Send the full prompt and check the result.' +
        (hasPrevious
          ? ' For follow-ups, set resume to the replyTarget receipt or find the matching receipt by prompt. Use new for a separate task.'
          : ''),
      // Ask the model to choose explicitly when it has saved work. Keep the
      // parser compatible with earlier calls that had no resume argument.
      hasPrevious ? options.meta({ required: ['id', 'cli', 'prompt', 'resume'] }) : options,
      async (tx, v, call) => {
        const { action, review } = await prepareHarness(tx, j, v)
        return review
          ? ask(
              tx,
              j,
              call,
              (action.args.op === 'resume' ? 'Continue ' : 'Run ') +
                harnessName[v.cli] +
                ' on ' +
                action.label +
                '?',
              action,
            )
          : { action }
      },
    )
  }
  if (available.screens.length || available.machines.length)
    add(
      'computer',
      'Use an authorized Computer or linked Machine. Import to the Library or export an exact version. Machine paths are relative to the shared folder. List "." for its root.',
      remote,
      async (tx, v, call) => {
        const { action, review } = await remoteAction(tx, j, v)
        if (review) return requestApproval(tx, j, call, action)
        return { action }
      },
    )
  registerCapabilities(add, j, available.capabilities, requestApproval)
  return tools
}
