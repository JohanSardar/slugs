-- Manual Machines have neither field. The sealed selection survives Stop.
-- Only the desktop launch that actually owns the listener may use its address.
alter table machines add column desktop_folder text, add column desktop_run uuid;
