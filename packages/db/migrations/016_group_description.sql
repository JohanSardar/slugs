-- Only an explicitly shared description may be used to choose a Group responder.
alter table rinks add column group_description text not null default '';
