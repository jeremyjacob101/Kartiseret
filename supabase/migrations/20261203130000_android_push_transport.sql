begin;

-- Keep the existing delivery queue, registrations and preference values.
-- The legacy 'iphone' preference now means push on enabled mobile devices.
alter table public.apns_devices drop constraint apns_devices_environment_check;
alter table public.apns_devices add constraint apns_devices_environment_check
  check (environment in ('development','production','android'));

create or replace function app_auth.register_apns_device(p_token text,p_environment text)
returns void language plpgsql security definer set search_path=pg_catalog,public,app_auth as $$
declare v_user uuid; v_device uuid; v_old_user uuid; delivery uuid;
begin
  v_user := app_auth.current_user_id();
  if v_user is null then raise exception 'Authentication required'; end if;
  if p_environment is null or p_token is null or not (
    (p_environment in ('development','production') and p_token ~* '^(?:[0-9a-f]{2}){16,64}$') or
    (p_environment = 'android' and length(p_token) between 24 and 4096 and p_token ~ '^[A-Za-z0-9:_-]+$' and p_token !~* '^(?:[0-9a-f]{2}){16,64}$')
  ) then
    raise exception 'Invalid device registration';
  end if;
  if p_environment <> 'android' then p_token := lower(p_token); end if;
  perform pg_advisory_xact_lock(hashtextextended('apns-device:'||p_token,0));
  select id,user_id into v_device,v_old_user from public.apns_devices where device_token=p_token for update;
  if v_device is null then
    insert into public.apns_devices(user_id,device_token,environment,active)
      values(v_user,p_token,p_environment,true);
    return;
  end if;
  if v_old_user <> v_user then
    for delivery in select distinct delivery_id from public.movie_notification_push_deliveries
      where device_id=v_device and status in ('pending','sending') loop
      update public.movie_notification_push_deliveries set status='suppressed',last_error='Device signed in to another account'
        where delivery_id=delivery and device_id=v_device and status in ('pending','sending');
      perform public.finish_movie_notification_delivery(delivery);
    end loop;
  end if;
  update public.apns_devices set user_id=v_user,environment=p_environment,active=true,updated_at=now()
    where id=v_device;
end;
$$;

create or replace function app_auth.unregister_apns_device(p_token text)
returns void language plpgsql security definer set search_path=pg_catalog,public,app_auth as $$
declare v_user uuid; v_device uuid; delivery uuid;
begin
  v_user := app_auth.current_user_id();
  if v_user is null then raise exception 'Authentication required'; end if;
  if p_token ~* '^(?:[0-9a-f]{2}){16,64}$' then p_token := lower(p_token); end if;
  perform pg_advisory_xact_lock(hashtextextended('apns-device:'||p_token,0));
  select id into v_device from public.apns_devices
    where user_id=v_user and device_token=p_token for update;
  if v_device is null then return; end if;
  for delivery in select distinct delivery_id from public.movie_notification_push_deliveries
    where device_id=v_device and status in ('pending','sending') loop
    update public.movie_notification_push_deliveries set status='suppressed',last_error='Device signed out'
      where delivery_id=delivery and device_id=v_device and status in ('pending','sending');
    perform public.finish_movie_notification_delivery(delivery);
  end loop;
  update public.apns_devices set active=false,device_token=null,updated_at=now() where id=v_device;
end;
$$;

commit;
