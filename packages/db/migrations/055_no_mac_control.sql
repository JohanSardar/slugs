-- Mac control had no screen to turn it on for a Slug.
alter table machines drop column if exists control_grants;
