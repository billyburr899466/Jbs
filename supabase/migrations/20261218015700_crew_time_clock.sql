begin;

create table public.jbs_clock_crew (
  email text primary key check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  active boolean not null default true
);

create table public.jbs_clock_shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  email text not null,
  name text not null,
  clock_in timestamptz not null default clock_timestamp(),
  clock_out timestamptz,
  check (clock_out is null or clock_out >= clock_in)
);
create unique index jbs_clock_one_open_shift on public.jbs_clock_shifts (user_id) where clock_out is null;
create index jbs_clock_user_history on public.jbs_clock_shifts (user_id, clock_in desc);
create index jbs_clock_company_history on public.jbs_clock_shifts (clock_in desc);

alter table public.jbs_clock_crew enable row level security;
alter table public.jbs_clock_shifts enable row level security;
revoke all on public.jbs_clock_crew, public.jbs_clock_shifts from public, anon, authenticated;
grant select, insert, update on public.jbs_clock_crew, public.jbs_clock_shifts to service_role;

commit;
