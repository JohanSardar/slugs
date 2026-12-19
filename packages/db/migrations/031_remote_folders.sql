-- A folder shared from a Mac with a remote Instance. link_secret is the digest
-- of the credential that only the running desktop app holds. It is cleared when
-- the link stops. url is the current loopback relay, empty while the Mac is offline.
alter table machines add column link_secret text, add column link_device text;
