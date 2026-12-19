-- A retry of a completed start can still arrive after a rename or deletion.
create table computer_starts (
  request uuid primary key,
  settings text not null,
  computer text references computers(id) on delete set null
);
