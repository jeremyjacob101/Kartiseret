import { setAccessibilityPreference, useAccessibilityPreference } from "../prefs/accessibilityPreferences";
import { useLocale } from "../i18n/locale";

const controls = [
  { key: "larger-text", label: "Larger text" },
  { key: "reduce-motion", label: "Reduce motion" },
  { key: "high-contrast", label: "High contrast" },
] as const;

function AccessibilityToggle({
  control,
}: {
  control: (typeof controls)[number];
}) {
  const { t } = useLocale();
  const checked = useAccessibilityPreference(control.key);

  return (
    <label className="accessibility-toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) =>
          setAccessibilityPreference(control.key, event.currentTarget.checked)
        }
      />
      <span>{t(control.label)}</span>
    </label>
  );
}

export function AccessibilityPreferences() {
  const { t } = useLocale();

  return (
    <fieldset className="accessibility-preferences">
      <legend>{t("Accessibility")}</legend>
      {controls.map((control) => (
        <AccessibilityToggle key={control.key} control={control} />
      ))}
    </fieldset>
  );
}
