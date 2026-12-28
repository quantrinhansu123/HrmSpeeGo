-- Complete installations that deployed the approval RPC before the team leader flag.
alter table public.users
  add column if not exists is_team_leader boolean not null default false;
