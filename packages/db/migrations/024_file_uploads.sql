-- An upload identifies one immutable version. File names and folders can change later.
alter table versions add column upload_id uuid, add column upload_metadata text;
create unique index version_upload on versions(upload_id) where upload_id is not null;
