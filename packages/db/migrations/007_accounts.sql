-- Sealed OAuth refresh token and access token expiry. Both stay null for entered tokens.
alter table connections add column refresh text, add column expires timestamptz;
