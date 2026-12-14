import { notificationDeliveryMutationOptions, notificationDeliveryQueryOptions, pushDeviceStatusQueryOptions } from "../data/notificationDelivery";
import type { NotificationDelivery } from "@kartiseret/contracts/private-data";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Mail, Smartphone } from "lucide-react";
import { useLocale } from "../i18n/locale";

function deliveryFor(email: boolean, iphone: boolean): NotificationDelivery {
  if (email && iphone) return "both";
  if (email) return "email";
  return iphone ? "iphone" : "neither";
}

export function NotificationDeliveryButtons({ userId }: { userId: string }) {
  const { t } = useLocale();
  const delivery = useQuery(notificationDeliveryQueryOptions(userId));
  const save = useMutation(notificationDeliveryMutationOptions(userId));
  const device = useQuery(pushDeviceStatusQueryOptions(userId));
  const value = save.isPending ? save.variables : delivery.data;
  const email = value === "email" || value === "both";
  const iphone = value === "iphone" || value === "both";
  const channels = [
    {
      label: t("Email"),
      icon: Mail,
      active: email,
      next: deliveryFor(!email, iphone),
    },
    {
      label: t("iPhone"),
      icon: Smartphone,
      active: iphone,
      next: deliveryFor(email, !iphone),
    },
  ];
  const error = save.error ?? delivery.error ?? (iphone ? device.error : null);

  return (
    <>
      <div
        className="prefs-delivery-buttons"
        role="group"
        aria-label={t("Send movie alerts to")}
      >
        {channels.map(({ label, icon: Icon, active, next }) => (
          <button
            type="button"
            key={label}
            aria-label={label}
            aria-pressed={active}
            disabled={!delivery.data || save.isPending}
            onClick={() => save.mutate(next)}
          >
            <Icon aria-hidden="true" size={21} />
            {active && (
              <Check
                className="prefs-delivery-check"
                aria-hidden="true"
                size={15}
                strokeWidth={3}
              />
            )}
            <span className="prefs-delivery-tooltip" aria-hidden="true">
              {label}
            </span>
          </button>
        ))}
      </div>
      {error && (
        <p className="prefs-alerts-error" role="alert">
          {t(error.message)}
        </p>
      )}
      {iphone && device.data === false && (
        <p role="status">
          {t("Enable notifications in Kartiseret on your iPhone or iPad.")}
        </p>
      )}
    </>
  );
}
