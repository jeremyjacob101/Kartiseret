import { ChevronDown, type LucideIcon } from "lucide-react";

export function AlertSummary({
  icon: Icon,
  title,
  hint,
  count,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  count: number;
}) {
  return (
    <summary className="prefs-disclosure-summary prefs-alert-summary">
      <span className="prefs-alert-symbol">
        <Icon size={21} aria-hidden="true" />
      </span>
      <span className="prefs-disclosure-copy">
        <strong>{title}</strong>
        <span>{hint}</span>
      </span>
      {count > 0 && <span className="prefs-alert-count">{count}</span>}
      <ChevronDown
        className="prefs-disclosure-chevron"
        size={18}
        aria-hidden="true"
      />
    </summary>
  );
}
