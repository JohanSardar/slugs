-- Rinkie account registry. Apply once to the dedicated Rinkie Supabase project
-- (SQL editor or `supabase db push`). Never to an Instance database, and never to
-- a project shared with another product.
--
-- The registry is a discovery list. An entry grants nothing: each Instance keeps
-- its own claim and authorizes devices itself. Instances learn who is signing in
-- only through single-use grants bound to their own address.

create table public.rinkie_instances (
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  -- Where the owner's devices reached it. Loopback means "only on that computer".
  address text check (
    address ~ '^https://[^/?#@[:space:]]+$'
    or address ~ '^http://(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?$'
  ),
  seen timestamptz not null default now(),
  primary key (owner, id)
);
alter table public.rinkie_instances enable row level security;
create policy rinkie_instances_owner on public.rinkie_instances
  for all to authenticated
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()));
revoke all on public.rinkie_instances from anon, authenticated;
grant select, insert, update, delete on public.rinkie_instances to authenticated;

create table public.rinkie_grants (
  digest text primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  email text,
  session uuid,
  address text not null,
  expires timestamptz not null
);
-- No policies: only the two functions below read or write grants.
alter table public.rinkie_grants enable row level security;
revoke all on public.rinkie_grants from anon, authenticated;

-- Called by a signed-in client for the exact Instance origin it is about to use.
create function public.rinkie_grant(address text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  code text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null then
    raise exception 'Sign in to your Rinkie account first.' using errcode = '28000';
  end if;
  delete from public.rinkie_grants where expires < now();
  insert into public.rinkie_grants(digest, owner, email, session, address, expires)
  values (
    encode(sha256(convert_to(code, 'UTF8')), 'hex'),
    auth.uid(),
    auth.jwt() ->> 'email',
    nullif(auth.jwt() ->> 'session_id', '')::uuid,
    address,
    now() + interval '2 minutes'
  );
  return code;
end $$;
revoke all on function public.rinkie_grant(text) from public, anon;
grant execute on function public.rinkie_grant(text) to authenticated;

-- Called by the Instance with the project's publishable key. Works once, only for
-- the address the grant was made for, and only before it expires.
create function public.rinkie_redeem(code text, address text)
returns table(owner uuid, email text, session uuid)
language sql security definer set search_path = '' as $$
  delete from public.rinkie_grants g
  where g.digest = encode(sha256(convert_to(rinkie_redeem.code, 'UTF8')), 'hex')
    and g.address = rinkie_redeem.address
    and g.expires > now()
  returning g.owner, g.email, g.session
$$;
revoke all on function public.rinkie_redeem(text, text) from public;
grant execute on function public.rinkie_redeem(text, text) to anon, authenticated;
