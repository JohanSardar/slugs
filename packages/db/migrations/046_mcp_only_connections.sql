-- Apps connect only as remote MCP servers. Native Google, GitHub, Slack, Microsoft
-- and WebDAV rows stay so the owner can see and disconnect them; Rinkie no longer
-- uses them. Their identity columns have no reader left.
alter table connections drop column provider_id, drop column provider_label, drop column services;
