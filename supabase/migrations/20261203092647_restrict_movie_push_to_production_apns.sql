begin;

lock table public.apns_devices in share row exclusive mode;

update public.apns_devices
set active = false, updated_at = now()
where environment = 'development' and active;

alter table public.apns_devices
  add constraint apns_active_device_requires_production
  check (not active or environment = 'production');

do $$
declare
  affected_delivery uuid;
begin
  for affected_delivery in
    with suppressed as (
      update public.movie_notification_push_deliveries as push
      set status = 'suppressed',
          last_error = 'Development APNs devices cannot receive live movie notifications',
          next_attempt_at = null
      from public.apns_devices as device
      where push.device_id = device.id
        and device.environment = 'development'
        and push.status = 'pending'
      returning push.delivery_id
    )
    select distinct delivery_id from suppressed
  loop
    perform public.finish_movie_notification_delivery(affected_delivery);
  end loop;
end;
$$;

commit;
