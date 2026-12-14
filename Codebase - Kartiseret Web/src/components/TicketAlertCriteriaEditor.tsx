import type { TicketAlertCriteria, TicketAlertCriteriaOverride } from "@kartiseret/contracts/private-data";
import { SHOWTIME_FILTER_OPTIONS } from "@kartiseret/contracts/showtime-links";
import { formatScreeningTechLabel } from "./showtimes/showtimeTechLabels";
import { useUserPreferencesStore } from "../stores/userPreferencesStore";
import { ALL_LOCATIONS } from "@kartiseret/contracts/preferences";
import { useLocale } from "../i18n/locale";
import { ChevronDown } from "lucide-react";
import { useId } from "react";

type FilterGroup = keyof TicketAlertCriteria["filters"];
type Criterion = "cities" | "notificationMode" | FilterGroup;
type Draft = TicketAlertCriteria | TicketAlertCriteriaOverride;

const FILTER_LABELS: Record<FilterGroup, string> = {
  showType: "Show type",
  screenFormat: "Screen format",
  screeningTech: "Screening technology",
  dubLanguage: "Language",
};

export function TicketAlertCriteriaEditor({
  mode,
  value: draft,
  defaults,
  disabled = false,
  onSave,
}: {
  mode: "defaults" | "title";
  value: TicketAlertCriteria | TicketAlertCriteriaOverride;
  defaults: TicketAlertCriteria;
  disabled?: boolean;
  onSave: (value: Draft) => void;
}) {
  const { t, cityName } = useLocale();
  const modeGroup = useId();
  const location = useUserPreferencesStore(
    (state) => state.preferences.location,
  );
  const preferredCity =
    ALL_LOCATIONS.find((city) => city === location) ?? "Jerusalem";

  const isTitle = mode === "title";
  const effectiveCities =
    draft.cities === undefined ? defaults.cities : draft.cities;
  const selectedCities = effectiveCities ?? [preferredCity];
  const citySummary =
    effectiveCities === null
      ? t("Preferred city ({city})", {
          city: cityName(preferredCity),
        })
      : selectedCities.length === ALL_LOCATIONS.length
        ? t("All cities")
        : selectedCities.length === 1
          ? cityName(selectedCities[0])
          : t("{count} cities selected", { count: selectedCities.length });
  const effectiveMode = draft.notificationMode ?? defaults.notificationMode;

  function setCities(next: TicketAlertCriteria["cities"]) {
    onSave({ ...draft, cities: next });
  }

  function updateFilter(group: FilterGroup, unchecked: string[]) {
    onSave({
      ...draft,
      filters: { ...draft.filters, [group]: unchecked },
    });
  }

  function resetCriterion(field: Criterion) {
    const next: TicketAlertCriteriaOverride = { ...draft };
    if (field === "cities" || field === "notificationMode") {
      delete next[field];
    } else {
      const filters = { ...next.filters };
      delete filters[field];
      if (Object.keys(filters).length) next.filters = filters;
      else delete next.filters;
    }
    onSave(next);
  }

  function accountDefaults(field: Criterion) {
    if (!isTitle) return null;
    const inherited =
      field === "cities" || field === "notificationMode"
        ? draft[field] === undefined
        : draft.filters?.[field] === undefined;
    if (inherited && field !== "cities" && field !== "notificationMode") {
      return null;
    }
    return inherited ? (
      <span className="ticket-alert-default-note">
        {t("Using account defaults")}
      </span>
    ) : (
      <button
        className="ticket-alert-reset"
        type="button"
        disabled={disabled}
        onClick={() => resetCriterion(field)}
      >
        {t("Use account defaults")}
      </button>
    );
  }

  function toggleCity(city: (typeof ALL_LOCATIONS)[number], checked: boolean) {
    const next = checked
      ? [...new Set([...selectedCities, city])]
      : selectedCities.filter((entry) => entry !== city);
    setCities(next);
  }

  return (
    <div className="ticket-alert-criteria-editor">
      <fieldset className="ticket-alert-criteria-group">
        <legend>{t("When to notify")}</legend>
        {accountDefaults("notificationMode")}
        <label>
          <input
            type="radio"
            name={modeGroup}
            checked={effectiveMode === "first_any_city"}
            disabled={disabled}
            onChange={() =>
              onSave({ ...draft, notificationMode: "first_any_city" })
            }
          />
          {t("First in any selected city — one alert per film")}
        </label>
        <label>
          <input
            type="radio"
            name={modeGroup}
            checked={effectiveMode === "first_per_city"}
            disabled={disabled}
            onChange={() =>
              onSave({ ...draft, notificationMode: "first_per_city" })
            }
          />
          {t("First in each selected city — one alert per film per city")}
        </label>
      </fieldset>
      <fieldset className="ticket-alert-criteria-group">
        <legend>{t("Cities")}</legend>
        {accountDefaults("cities")}
        <details className="ticket-alert-city-picker">
          <summary aria-label={t("Choose cities")}>
            <span>{t("Choose cities")}</span>
            <span>{citySummary}</span>
            <ChevronDown
              className="prefs-disclosure-chevron"
              size={16}
              aria-hidden="true"
            />
          </summary>
          <div className="ticket-alert-city-picker-content">
            <div className="ticket-alert-city-actions">
              <button
                type="button"
                className="ticket-alert-select-all"
                disabled={disabled || effectiveCities === null}
                onClick={() => setCities(null)}
              >
                {t("Use preferred city ({city})", {
                  city: cityName(preferredCity),
                })}
              </button>
              <button
                className="ticket-alert-select-all"
                type="button"
                disabled={disabled}
                onClick={() => setCities([...ALL_LOCATIONS])}
              >
                {t("All cities")}
              </button>
            </div>
            <div className="ticket-alert-city-options">
              {ALL_LOCATIONS.map((city) => (
                <label key={city}>
                  <input
                    type="checkbox"
                    checked={selectedCities.includes(city)}
                    disabled={disabled}
                    onChange={(event) =>
                      toggleCity(city, event.currentTarget.checked)
                    }
                  />
                  {cityName(city)}
                </label>
              ))}
            </div>
          </div>
        </details>
      </fieldset>

      <div className="ticket-alert-filters">
        {(Object.keys(SHOWTIME_FILTER_OPTIONS) as FilterGroup[]).map((
          group,
        ) => {
          const unchecked: string[] =
            draft.filters?.[group] ?? defaults.filters[group];
          const options = SHOWTIME_FILTER_OPTIONS[group];
          const allSelected = unchecked.length === 0;
          return (
            <fieldset
              key={group}
              className="ticket-alert-filter-column"
              disabled={disabled}
            >
              <legend>{t(FILTER_LABELS[group])}</legend>
              <div className="ticket-alert-filter-options">
                <button
                  type="button"
                  className="ticket-alert-filter-all"
                  aria-pressed={allSelected}
                  onClick={() =>
                    updateFilter(group, allSelected ? [...options] : [])
                  }
                >
                  {t("All")}
                </button>
                {options.map((option) => {
                  const selected = !unchecked.includes(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        updateFilter(
                          group,
                          selected
                            ? [...unchecked, option]
                            : unchecked.filter((entry) => entry !== option),
                        )
                      }
                    >
                      {t(
                        group === "screeningTech"
                          ? formatScreeningTechLabel(option)
                          : option,
                      )}
                    </button>
                  );
                })}
              </div>
              {accountDefaults(group)}
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}
