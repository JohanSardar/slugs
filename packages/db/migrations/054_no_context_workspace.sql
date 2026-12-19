-- Owner, Dec 19: "Remove Context's 'Dynamic workspace data' panel, which shows raw data."
-- Nothing else read the workspace data saved with each model call.
alter table contexts drop column dynamic_context;
