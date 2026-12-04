-- Undo shop-019 (one account for siccycles.com and RIDE).
-- Deletes the store links and every store-spend point (kind 'store'). Points for
-- gifts and ManUp merch stay. Carried-over points already moved onto accounts stay. Orders already moved onto accounts stay there.
-- AFTER this, run 2026-11-27-shop-016-dads-points.sql again: it puts back its own
-- versions of ride_my_dads, ride_dads_standing and ride_record_dads_order.
drop function if exists public.ride_carry_points(text, int, text);
drop function if exists public.ride_link_store_customer(jsonb);
drop table if exists public.ride_points_carried;
drop function if exists public.ride_dads_claim(uuid);
drop table if exists public.ride_store_customers;
delete from public.ride_dads_points where kind = 'store';
alter table public.ride_dads_points drop constraint if exists ride_dads_points_kind_check;
alter table public.ride_dads_points add constraint ride_dads_points_kind_check
  check (kind in ('donation','merch','adjust'));
alter table public.ride_dads_orders_held drop column if exists store;
alter table public.ride_dads_orders_held drop column if exists customer_id;
-- ride_record_dads_order, ride_dads_standing and ride_my_dads use the columns
-- above; drop them here so nothing half-works until shop-016 is run again.
drop function if exists public.ride_record_dads_order(jsonb);
drop function if exists public.ride_my_dads();
drop function if exists public.ride_dads_standing(uuid);
