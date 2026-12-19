-- A pending CLI command cannot inherit ordinary Computer access after its
-- separate grant is gone. Keep the historical question and outcome.
update decisions set action = (action - 'harness') || '{"grant":"revoked"}'::jsonb
where action->>'target' = 'computer' and action ? 'harness';
drop table harness_grants;
