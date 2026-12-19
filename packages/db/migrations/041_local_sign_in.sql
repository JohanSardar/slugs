-- Owner-managed sign-in on this Instance: passkeys, single-use recovery codes
-- (digests only), linked OIDC subjects and the owner's handle. Each one only
-- creates a device, as redeeming a pairing code does.
-- "if not exists": Instances that ran the earlier build created it at runtime.
create table if not exists local_sign_in (
  kind text not null, key text not null, value jsonb not null default '{}',
  created timestamptz not null default now(), primary key(kind,key)
);
