import type { Job } from '../agent/work.ts'
import type { Harness } from '../contracts/harnesses.ts'
import { NotSent, type Query } from '../db/index.ts'
import { z } from 'zod'

const uuid = z.uuid()
const openId = z.string().regex(/^ses_[a-zA-Z0-9]+$/)
// Ozi thread IDs are opaque, such as ozi-main or a UUID.
const oziThread = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$/)

export function sessionId(cli: Harness, value: unknown) {
  return (cli === 'opencode' ? openId : cli === 'ozi' ? oziThread : uuid).safeParse(value).data
}

export type Session = { id: string; grant: string; access: string }

// A peer's work can run in its own main chat but report to a different audience.
// The same Run can be corrected. Only direct owner messages in the same chat
// and Rink can pick up one another's saved sessions.
export const savedSessions = `select active.id as job, e.finished, e.args->>'prompt' prompt,
    e.receipt#>>'{details,value,resume}' ref, e.receipt#>>'{details,session,id}' session,
    c.id computer, g.cli, g.id as grant_id, c.access_grants->>r.rink as access_id,
    exists(select from messages m join messages parent on parent.id=m.reply
      where m.id=active.origin and parent.chat=r.chat
        and (parent.id=r.origin or parent.run=r.id)) reply_target
  from runs active join runs r on r.chat=active.chat and r.rink=active.rink
    and (r.id=active.id or (r.kind='chat' and r.origin is not null and r.parent is null
      and active.kind='chat' and active.origin is not null and active.parent is null))
  join effects e on e.run=r.id and e.tool='harness' and e.state in ('done','delivered')
  join computers c on c.id=e.args->>'id' and c.access_grants->>r.rink=e.receipt#>>'{details,session,access}'
  join harness_grants g on g.computer=c.id and g.rink=r.rink and g.cli=e.args->>'cli'
    and g.id=e.receipt#>>'{details,session,grant}'
  where e.receipt#>>'{details,value,resume}' is not null and e.receipt#>>'{details,value,exitCode}'='0'
    and (active.payload->>'computer' is null or active.payload->>'computer'=c.id)`

// Only the worker resolves a Rinkie reference to a CLI ID. Resolve again
// after the owner answers, with the grants saved on the approved action.
export async function source(
  db: Query,
  j: Job,
  receipt: string,
  computer: string,
  cli: Harness,
  grant: string,
  access?: string,
) {
  const row = await db.first<{ session: string; prompt: string }>(
    `select session,prompt from (${savedSessions}) s
     where job=$1 and ref=$2 and computer=$3 and cli=$4 and grant_id=$5 and access_id=$6`,
    [j.id, receipt, computer, cli, grant, access],
  )
  if (!row || !sessionId(cli, row.session))
    throw new NotSent(
      'No matching coding session with the original access in this conversation. Nothing was sent.',
      403,
    )
  return row
}

const quote = (data: string) => "'" + data.replaceAll("'", "'\\''") + "'"

export function harnessCommand(cli: Harness, prompt: string, session?: string) {
  const stdin = `printf '%s' ${quote(prompt)} |`
  const ref = session && quote(session)
  switch (cli) {
    case 'pi':
      return stdin + ' pi --print --mode json' + (ref ? ' --session ' + ref : '')
    case 'claude':
      return stdin + ' claude --print --output-format json' + (ref ? ' --resume ' + ref : '')
    case 'codex':
      return stdin + (ref ? ' codex exec resume --json ' + ref + ' -' : ' codex exec --json -')
    case 'opencode': {
      // OpenCode 2 can create a missing session. Identify the version on both
      // calls so an upgrade cannot silently turn a follow-up into new work.
      const check = `case "$(opencode --version </dev/null)" in 1.*) echo opencode-v1 ;; *) ${ref ? 'exit 1' : ':'} ;; esac`
      const flags = ref
        ? '--format json --session ' + ref
        : `$(opencode run --help </dev/null 2>&1 | grep -q -- '--standalone' && printf %s --standalone) --format json`
      return `${check}; ${stdin} opencode run ${flags}`
    }
    case 'ozi':
      return oziCommand(quote(prompt), ref)
  }
}

// Ozi runs as a server. `say` and `steer` take the text as one argument after `--`
// and return at once, so wait until the thread is idle and print its projection.
// The 60-second wait only paces the loop: it repeats until Ozi is idle or fails.
function oziCommand(text: string, thread?: string) {
  const fail = `{ printf '%s\\n' "$s"; exit 1; }`
  const send = thread
    ? // A follow-up steers the thread's active turn, or starts a new turn on it.
      `s=$(ozi steer --json --thread ${thread} -- ${text}) || case "$s" in *'no active turn to steer'*) s=$(ozi thread ${thread} --json --message=${text}) || ${fail} ;; *) ${fail} ;; esac`
    : `s=$(ozi say --json -- ${text}) || ${fail}`
  const wait = `until s=$(ozi wait thread ${thread ?? 'ozi-main'} idle --json --timeout 60); do case "$s" in *'"TimeoutError"'*) ;; *) ${fail} ;; esac; done`
  return `${send}; ${wait}; printf '%s\\n' "$s"`
}
