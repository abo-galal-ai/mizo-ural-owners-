-- Add the initial Supabase-backed admin and listing schema.
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references auth.users(id) on delete cascade,
  seller_name text not null,
  phone text not null,
  title text not null,
  description text,
  price numeric(12,2),
  city text,
  image_urls text[] not null default '{}',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists listings_status_idx
  on public.listings(status);

create index if not exists listings_seller_idx
  on public.listings(seller_id);

alter table public.admin_users enable row level security;
alter table public.listings enable row level security;

drop policy if exists "Admin can view own record" on public.admin_users;
create policy "Admin can view own record"
  on public.admin_users
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Public view approved listings" on public.listings;
create policy "Public view approved listings"
  on public.listings
  for select
  to anon, authenticated
  using (
    status = 'approved'
    or seller_id = auth.uid()
    or exists (
      select 1
      from public.admin_users
      where user_id = auth.uid()
    )
  );

drop policy if exists "Seller submit listing" on public.listings;
create policy "Seller submit listing"
  on public.listings
  for insert
  to authenticated
  with check (
    seller_id = auth.uid()
    and status = 'pending'
  );

drop policy if exists "Admin update listings" on public.listings;
create policy "Admin update listings"
  on public.listings
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.admin_users
      where user_id = auth.uid()
    )
  );

drop policy if exists "Admin delete listings" on public.listings;
create policy "Admin delete listings"
  on public.listings
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where user_id = auth.uid()
    )
  );

grant select on public.admin_users to authenticated;
grant select on public.listings to anon, authenticated;
grant insert on public.listings to authenticated;
grant update on public.listings to authenticated;
grant delete on public.listings to authenticated;
