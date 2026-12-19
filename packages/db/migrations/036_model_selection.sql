-- Models the owner authorized the Rink's primary model to choose from for each run.
-- An empty list keeps automatic selection off.
alter table rinks add column auto_models text[] not null default '{}';
