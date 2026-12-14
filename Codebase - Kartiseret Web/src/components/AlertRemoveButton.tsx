import { useLocale } from "../i18n/locale";
import { Trash2 } from "lucide-react";

export function AlertRemoveButton({
  label,
  pending,
  onRemove,
}: {
  label: string;
  pending: boolean;
  onRemove: () => void;
}) {
  const { t } = useLocale();
  return (
    <button
      className="prefs-alert-action prefs-alert-delete"
      type="button"
      title={t(pending ? "Removing…" : "Remove")}
      aria-label={label}
      disabled={pending}
      onClick={onRemove}
    >
      <Trash2 size={20} aria-hidden="true" />
    </button>
  );
}
