-- shop-019: one account for siccycles.com and RIDE.
--   * A customer's siccycles.com store account and their RIDE account are the same
--     account, joined by email. When someone makes a store account (or pays an
--     order while signed in), the shop server's webhook
--     (supabase/functions/shopify-orders-paid) makes their RIDE login if they have
--     none yet and links the two here (ride_link_store_customer).
--   * Rewards points live only in RIDE. Besides Dollars for Dads gifts and ManUp
--     merch (shop-016), an order's other store lines can earn points too
--     (kind 'store', 1 point per $1), when the server has STORE_POINTS=on.
--   * Points from an order that came in before the customer had a RIDE account are
--     kept (ride_dads_orders_held) and move onto the account as soon as it exists:
--     when the store links it, and whenever the rider opens their profile.
--   * Points carried over from another rewards app (LoyaltyLion) are added once per
--     email by staff (ride_carry_points) and move onto the RIDE account the same way.
--   * Riders see only their own link. Only the server links accounts.
-- Needs shop-001 and shop-016. Additive and safe to re-run.

-- 1. Store points are a kind of point ------------------------------------------------
alter table public.ride_dads_points drop constraint if exists ride_dads_points_kind_check;
alter table public.ride_dads_points add constraint ride_dads_points_kind_check
  check (kind in ('donation','merch','store','adjust'));
alter table public.ride_dads_orders_held add column if not exists store numeric(10,2) not null default 0;
alter table public.ride_dads_orders_held add column if not exists customer_id text;

-- 2. Store customer <-> RIDE account -------------------------------------------------
create table if not exists public.ride_store_customers (
  customer_id text primary key check (customer_id ~ '^[0-9]{1,20}$'),  -- Shopify customer id
  user_id uuid not null,
  email text not null,
  linked_at timestamptz not null default now()
);
create index if not exists ride_store_customers_user_idx on public.ride_store_customers (user_id);
alter table public.ride_store_customers enable row level security;
drop policy if exists "Riders see their own store link" on public.ride_store_customers;
create policy "Riders see their own store link" on public.ride_store_customers for select using (user_id = auth.uid());
drop policy if exists "Staff see all store links" on public.ride_store_customers;
create policy "Staff see all store links" on public.ride_store_customers for select using (public.shop_has_staff_access());
revoke all on public.ride_store_customers from anon, authenticated;
grant select on public.ride_store_customers to authenticated;

-- 2b. Points carried over from another rewards app, once per email ------------------
create table if not exists public.ride_points_carried (
  email text primary key check (email = lower(email) and length(email) between 3 and 200),
  points integer not null check (points between 1 and 100000),
  note text not null check (length(note) between 1 and 300),
  added_at timestamptz not null default now(),
  added_by uuid,
  user_id uuid,
  moved_at timestamptz
);
alter table public.ride_points_carried enable row level security;
drop policy if exists "Staff see carried points" on public.ride_points_carried;
create policy "Staff see carried points" on public.ride_points_carried for select using (public.shop_has_staff_access());
revoke all on public.ride_points_carried from anon, authenticated;
grant select on public.ride_points_carried to authenticated;

-- 3. Move held "no RIDE account yet" orders onto a rider (internal) -----------------
-- Only orders held for that one reason move; test and foreign-currency orders stay
-- held for staff. Matches the rider's confirmed email, or a linked store customer.
create or replace function public.ride_dads_claim(p_user uuid)
returns int
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_auto constant uuid := '00000000-0000-0000-0000-000000000000';
  v_email text; h record; v_pts int := 0; v_one int;
begin
  select lower(email) into v_email from auth.users where id = p_user and email_confirmed_at is not null;
  if v_email is null then return 0; end if;
  for h in
    select * from ride_dads_orders_held o
    where o.status = 'held' and o.reason = 'No RIDE account for this order'
      and (lower(o.email) = v_email
           or o.customer_id in (select c.customer_id from ride_store_customers c where c.user_id = p_user))
    order by o.received_at
    for update skip locked
  loop
    v_one := 0;
    if h.donation > 0 then
      insert into ride_dads_points (user_id, kind, amount, points, source, order_id, order_name, created_by)
      values (p_user, 'donation', h.donation, floor(h.donation)::int, 'shopify', h.order_id, h.order_name, v_auto)
      on conflict do nothing;
      v_one := v_one + floor(h.donation)::int;
    end if;
    if h.merch > 0 then
      insert into ride_dads_points (user_id, kind, amount, points, source, order_id, order_name, created_by)
      values (p_user, 'merch', h.merch, floor(h.merch)::int, 'shopify', h.order_id, h.order_name, v_auto)
      on conflict do nothing;
      v_one := v_one + floor(h.merch)::int;
    end if;
    if h.store > 0 then
      insert into ride_dads_points (user_id, kind, amount, points, source, order_id, order_name, created_by)
      values (p_user, 'store', h.store, floor(h.store)::int, 'shopify', h.order_id, h.order_name, v_auto)
      on conflict do nothing;
      v_one := v_one + floor(h.store)::int;
    end if;
    update ride_dads_orders_held set status = 'handled', handled_by = v_auto, handled_at = now(),
      handled_note = 'Moved onto the RIDE account when it was made or linked'
    where order_id = h.order_id;
    insert into shop_audit_log (table_name, row_id, action, actor, detail)
    values ('ride_dads_points', h.order_id, 'claim', v_auto, jsonb_build_object('user_id', p_user, 'points', v_one));
    v_pts := v_pts + v_one;
  end loop;
  for h in
    select * from ride_points_carried c where c.email = v_email and c.user_id is null for update skip locked
  loop
    insert into ride_dads_points (user_id, kind, amount, points, source, note, created_by)
    values (p_user, 'adjust', 0, h.points, 'staff', h.note, coalesce(h.added_by, v_auto));
    update ride_points_carried set user_id = p_user, moved_at = now() where email = h.email;
    insert into shop_audit_log (table_name, row_id, action, actor, detail)
    values ('ride_dads_points', p_user::text, 'claim', v_auto, jsonb_build_object('carried', h.points, 'note', h.note));
    v_pts := v_pts + h.points;
  end loop;
  return v_pts;
end $$;
revoke all on function public.ride_dads_claim(uuid) from public, anon, authenticated;

-- 4. Link a store customer to their RIDE account (server only) ----------------------
-- p_customer: {customer_id, email}. Answers {status: 'linked', claimed} or
-- {status: 'no_account'} so the webhook knows to make the RIDE login first.
create or replace function public.ride_link_store_customer(p_customer jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_cid text := btrim(coalesce(p_customer->>'customer_id', ''));
  v_email text := lower(left(nullif(btrim(coalesce(p_customer->>'email', '')), ''), 200));
  v_user uuid; v_claimed int;
begin
  if v_cid !~ '^[0-9]{1,20}$' then raise exception 'invalid customer id'; end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid email'; end if;
  select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null;
  if v_user is null then
    if exists (select 1 from auth.users where lower(email) = v_email) then
      return jsonb_build_object('customer_id', v_cid, 'status', 'unconfirmed');
    end if;
    return jsonb_build_object('customer_id', v_cid, 'status', 'no_account');
  end if;
  insert into ride_store_customers (customer_id, user_id, email) values (v_cid, v_user, v_email)
  on conflict (customer_id) do update set user_id = excluded.user_id, email = excluded.email, linked_at = now()
    where ride_store_customers.user_id is distinct from excluded.user_id or ride_store_customers.email is distinct from excluded.email;
  v_claimed := ride_dads_claim(v_user);
  return jsonb_build_object('customer_id', v_cid, 'status', 'linked', 'claimed_points', v_claimed);
end $$;
revoke all on function public.ride_link_store_customer(jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ride_link_store_customer(jsonb) to service_role';
  end if;
end $$;

-- 5. Standing counts store points ----------------------------------------------------
create or replace function public.ride_dads_standing(p_user uuid)
returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  with t as (
    select coalesce(sum(points), 0)::int as points,
           coalesce(sum(amount) filter (where kind = 'donation'), 0) as donated,
           coalesce(sum(amount) filter (where kind = 'merch'), 0) as merch,
           coalesce(sum(amount) filter (where kind = 'store'), 0) as store
    from ride_dads_points where user_id = p_user
  )
  select jsonb_build_object(
    'points', t.points, 'donated', t.donated, 'merch', t.merch, 'store', t.store,
    'store_linked', exists (select 1 from ride_store_customers c where c.user_id = p_user),
    'tiers', coalesce((select jsonb_agg(jsonb_build_object(
        'min', r.min_donated, 'name', r.name, 'gift', r.gift,
        'earned', t.donated >= r.min_donated,
        'given', exists (select 1 from ride_dads_gifts_given g where g.user_id = p_user and g.min_donated = r.min_donated))
        order by r.min_donated) from ride_dads_tiers r), '[]'::jsonb))
  from t
$$;
revoke all on function public.ride_dads_standing(uuid) from public, anon, authenticated;

-- 6. The rider's own points: first pick up any orders waiting for this account -----
create or replace function public.ride_my_dads()
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not signed in'; end if;
  perform ride_dads_claim(v_uid);
  return ride_dads_standing(v_uid) || jsonb_build_object('history', coalesce((
    select jsonb_agg(jsonb_build_object('at', h.created_at, 'kind', h.kind, 'amount', h.amount,
                                         'points', h.points, 'order_name', h.order_name, 'note', h.note) order by h.created_at desc)
    from (select * from ride_dads_points where user_id = v_uid order by created_at desc limit 20) h), '[]'::jsonb));
end $$;
revoke all on function public.ride_my_dads() from public, anon;
grant execute on function public.ride_my_dads() to authenticated;

-- 7. Record one paid order: adds store lines and the store customer -----------------
-- p_order: {order_id, order_name, email, customer_id, ride_member, donation, merch,
--           store, currency, test}. store is 0 unless the server has STORE_POINTS=on.
create or replace function public.ride_record_dads_order(p_order jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_auto constant uuid := '00000000-0000-0000-0000-000000000000';  -- "Shopify (automatic)"
  v_order_id text := btrim(coalesce(p_order->>'order_id', ''));
  v_name text := left(nullif(btrim(coalesce(p_order->>'order_name', '')), ''), 40);
  v_email text := lower(left(nullif(btrim(coalesce(p_order->>'email', '')), ''), 200));
  v_cid text := nullif(btrim(coalesce(p_order->>'customer_id', '')), '');
  v_member text := lower(btrim(coalesce(p_order->>'ride_member', '')));
  v_cur text := upper(left(nullif(btrim(coalesce(p_order->>'currency', '')), ''), 8));
  v_don numeric; v_merch numeric; v_store numeric; v_user uuid; v_reason text; v_pts int := 0;
begin
  if v_order_id !~ '^[0-9]{1,20}$' then raise exception 'invalid order id'; end if;
  if v_cid is not null and v_cid !~ '^[0-9]{1,20}$' then v_cid := null; end if;
  if exists (select 1 from ride_dads_points where order_id = v_order_id)
     or exists (select 1 from ride_dads_orders_held where order_id = v_order_id) then
    return jsonb_build_object('order_id', v_order_id, 'duplicate', true);
  end if;
  begin v_don := round(coalesce((p_order->>'donation')::numeric, 0), 2); exception when others then v_don := null; end;
  begin v_merch := round(coalesce((p_order->>'merch')::numeric, 0), 2); exception when others then v_merch := null; end;
  begin v_store := round(coalesce((p_order->>'store')::numeric, 0), 2); exception when others then v_store := null; end;
  if v_don is null or v_merch is null or v_store is null or least(v_don, v_merch, v_store) < 0
     or greatest(v_don, v_merch, v_store) > 100000 then
    raise exception 'invalid amount';
  end if;
  if v_don = 0 and v_merch = 0 and v_store = 0 then
    return jsonb_build_object('order_id', v_order_id, 'status', 'ignored', 'reason', 'Nothing for rewards in this order');
  end if;

  if v_member ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_user from auth.users where id = v_member::uuid;
  end if;
  if v_user is null and v_cid is not null then
    select user_id into v_user from ride_store_customers where customer_id = v_cid;
  end if;
  if v_user is null and v_email is not null then
    select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null;
  end if;

  if coalesce((p_order->>'test')::boolean, false) then v_reason := 'Test order';
  elsif coalesce(v_cur, '') <> 'USD' then v_reason := 'Not paid in US dollars';
  elsif v_user is null then v_reason := 'No RIDE account for this order';
  end if;

  if v_reason is not null then
    insert into ride_dads_orders_held (order_id, order_name, email, customer_id, donation, merch, store, reason)
    values (v_order_id, v_name, v_email, v_cid, v_don, v_merch, v_store, v_reason);
    return jsonb_build_object('order_id', v_order_id, 'status', 'held', 'reason', v_reason);
  end if;

  if v_don > 0 then
    insert into ride_dads_points (user_id, kind, amount, points, source, order_id, order_name, created_by)
    values (v_user, 'donation', v_don, floor(v_don)::int, 'shopify', v_order_id, v_name, v_auto);
    v_pts := v_pts + floor(v_don)::int;
  end if;
  if v_merch > 0 then
    insert into ride_dads_points (user_id, kind, amount, points, source, order_id, order_name, created_by)
    values (v_user, 'merch', v_merch, floor(v_merch)::int, 'shopify', v_order_id, v_name, v_auto);
    v_pts := v_pts + floor(v_merch)::int;
  end if;
  if v_store > 0 then
    insert into ride_dads_points (user_id, kind, amount, points, source, order_id, order_name, created_by)
    values (v_user, 'store', v_store, floor(v_store)::int, 'shopify', v_order_id, v_name, v_auto);
    v_pts := v_pts + floor(v_store)::int;
  end if;
  insert into shop_audit_log (table_name, row_id, action, actor, detail)
  values ('ride_dads_points', v_order_id, 'insert', v_auto,
          jsonb_build_object('user_id', v_user, 'donation', v_don, 'merch', v_merch, 'store', v_store, 'points', v_pts));
  return jsonb_build_object('order_id', v_order_id, 'status', 'credited', 'points', v_pts);
end $$;
revoke all on function public.ride_record_dads_order(jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ride_record_dads_order(jsonb) to service_role';
  end if;
end $$;

-- 8. Staff: carry a member's points over from another rewards app (once per email).
--    Lands now if the RIDE account exists, or when it is made.
create or replace function public.ride_carry_points(p_email text, p_points int, p_note text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_user uuid; v_moved int := 0; v_claims text;
begin
  -- Staff in the app, the server, or someone in the server's SQL editor (no app login at all).
  v_claims := nullif(current_setting('request.jwt.claims', true), '');
  if not (shop_has_staff_access() or v_claims is null or (v_claims::jsonb ->> 'role') = 'service_role') then
    raise exception 'not authorized';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid email'; end if;
  if p_points is null or p_points < 1 or p_points > 100000 then raise exception 'invalid points'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Say where these points came from'; end if;
  if exists (select 1 from ride_points_carried where email = v_email) then
    return jsonb_build_object('email', v_email, 'status', 'already carried');
  end if;
  insert into ride_points_carried (email, points, note, added_by) values (v_email, p_points, left(btrim(p_note), 300), v_uid);
  insert into shop_audit_log (table_name, row_id, action, actor, detail)
  values ('ride_points_carried', v_email, 'insert', coalesce(v_uid, '00000000-0000-0000-0000-000000000000'::uuid),
          jsonb_build_object('points', p_points, 'note', p_note));
  select id into v_user from auth.users where lower(email) = v_email and email_confirmed_at is not null;
  if v_user is not null then v_moved := ride_dads_claim(v_user); end if;
  return jsonb_build_object('email', v_email, 'status', case when v_user is null then 'waiting for account' else 'added' end);
end $$;
revoke all on function public.ride_carry_points(text, int, text) from public, anon;
grant execute on function public.ride_carry_points(text, int, text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.ride_carry_points(text, int, text) to service_role';
  end if;
end $$;
