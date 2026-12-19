-- The provider's account label is for the owner's Connections screen only.
-- It is independent of the owner's nickname and of the identity comparison.
alter table connections add column provider_label text;

-- Preserve the order chosen at sign-in. Access to each individual action is
-- recorded separately in capabilities and may cover a subset of the apps.
alter table connections add column services text[];
update connections set services=array(select jsonb_array_elements_text(capabilities->0->'services'))
where jsonb_typeof(capabilities->0->'services')='array';
