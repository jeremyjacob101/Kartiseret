begin;

-- Android FCM devices share the existing push-device table. Keep development
-- APNs tokens inactive, while allowing the Android transport to stay active.
alter table public.apns_devices
  drop constraint if exists apns_active_device_requires_production;

alter table public.apns_devices
  add constraint mobile_push_active_device_requires_supported_transport
  check (not active or environment in ('production', 'android'));

commit;
