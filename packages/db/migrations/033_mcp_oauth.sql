-- Sealed MCP authorization server details and client registration for renewing sign-in.
alter table connections add column oauth_client text;
