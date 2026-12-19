import { EXEC_MARKER } from './common.ts'

/** A verified provider runtime exists, but connecting would wake it. */
export class ComputerSleepingError extends Error {}

// Look for descendants of Rinkie commands without returning process details.
// Run directly through the provider so the probe itself has no command marker.
export const checkCommands = `test -r /proc/self/environ && printf 'ok\\0' | grep -qzx ok || exit 1
for env in /proc/[0-9]*/environ; do
  if grep -qz '^${EXEC_MARKER}=' "$env" 2>/dev/null; then printf busy; exit 0; fi
done
printf idle`

// Recheck both the deadline and Run associations under the runtime lock. A Run
// may pick this Computer in advance or first use it through a tool. Include the
// end of the Run in the idle interval even when its last command ended earlier.
export const due = `c.mode='auto' and c.idle_seconds is not null and c.state='running'
  and c.control is null and c.external is not null and c.location<>'unconfigured'
  and (c.idle_since is null or extract(epoch from clock_timestamp()-c.idle_since)>=c.idle_seconds)`

export const noActiveWork = `not exists (
  select from runs r
  where (r.state in ('running','checking') or
    (r.updated>c.idle_since and extract(epoch from clock_timestamp()-r.updated)<c.idle_seconds))
  and (r.payload->>'computer'=c.id or exists (
    select from effects e where e.run=r.id and e.revision=r.revision and e.args->>'id'=c.id
      and (e.tool='harness' or (e.tool='computer' and e.args->>'target'='computer'))
  ))
)`
