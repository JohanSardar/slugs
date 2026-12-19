drop table orders, merchants, calls, meetings;
delete from rink_addresses where channel = 'phone';
alter table rink_addresses drop constraint rink_addresses_channel_check,
  add check (channel in ('email', 'whatsapp'));
