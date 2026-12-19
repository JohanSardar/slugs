-- Installed skill text and its references already live in Rink revisions.
-- Retire outstanding requests without applying changes or stranding a waiting run.
with retired as (
  update decisions set resolved=now(), answer='decline'
  where resolved is null and action->>'target'='plugin'
  returning run,revision
)
update runs r set state='queued',updated=now()
from retired d where r.id=d.run and r.revision=d.revision and r.state='waiting'
and not exists (
  select from decisions other where other.run=r.id and other.revision=r.revision
  and other.resolved is null and other.action->>'target' is distinct from 'plugin'
);

drop table plugin_proposals, plugin_marketplaces, extensions;
