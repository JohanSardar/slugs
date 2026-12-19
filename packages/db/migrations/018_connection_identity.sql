-- Only the connector service reads this provider-qualified identity digest.
-- Existing accounts have no verified identity until their credentials can be checked.
alter table connections add column provider_id text;
