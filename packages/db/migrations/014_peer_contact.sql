-- A memory reader is not automatically a recipient of private requests.
alter table rinks add column contacts text[] not null default '{}';
