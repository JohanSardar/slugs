// A delivered decision only means the worker picked it up. Show the actual
// tool outcome in Activity, the transcript and subsequent receipt lookups.
// e = effect, d = decision, r = originating run.
export const effectOutcome = `case
  when e.receipt->>'isError'='true' and e.receipt#>>'{details,value,sent}'='false' then 'not_sent'
  when e.receipt->>'isError'='true' and e.receipt#>>'{details,value,unconfirmed}'='true' then 'unknown'
  when e.receipt->>'isError'='true' or e.state='error' then 'error'
  when d.answer='superseded' and (d.kind='approval' or r.revision<>e.revision or r.state='stopped') then 'superseded'
  when d.kind='approval' and d.answer='decline' then 'declined'
  when d.kind='approval' and d.answer='approve' and e.state='waiting' then
    case when r.revision<>e.revision or r.state='stopped' then 'superseded' else 'approved' end
  when d.kind='approval' and e.state='delivered' then
    case when d.answer='approve' and e.receipt is not null and not (e.receipt->'details' ? 'waiting')
         then 'done' else 'unknown' end
  when e.state='sending' and (r.revision<>e.revision or r.state<>'running') then 'unknown'
  else e.state end`
