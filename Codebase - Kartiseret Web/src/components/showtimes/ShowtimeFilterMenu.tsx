import { type ShowtimeFilterOptions, type ShowtimeFilterSelections } from "./showtimeFilters";
import { Armchair, Building2, Glasses, Languages, ListFilter, TvMinimal } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { formatScreeningTechLabel } from "./showtimeTechLabels";
import { useLocale } from "../../i18n/locale";
import { createPortal } from "react-dom";
import "./ShowtimeFilterMenu.css";

type FilterGroup = keyof ShowtimeFilterOptions;

const FILTER_GROUP_LABEL: Record<FilterGroup, string> = {
  showType: "Screening type",
  screenFormat: "Format",
  screeningTech: "Screening technology",
  dubLanguage: "Language",
};

type ShowtimeFilterMenuProps = {
  className?: string;
  options: ShowtimeFilterOptions;
  selections: ShowtimeFilterSelections;
  onToggleOption: (group: FilterGroup, value: string) => void;
  onToggleGroup: (group: FilterGroup) => void;
  cinemas?: readonly { id: string; displayName: string }[];
  excludedCinemaIds?: ReadonlySet<string>;
  onToggleCinema?: (cinemaId: string) => void;
  onToggleCinemaGroup?: () => void;
  onShowEverything?: () => void;
  onRestoreDefaults?: () => void;
};

const FILTER_GROUP_COPY: Array<{
  group: FilterGroup;
  icon: typeof Armchair;
}> = [
  { group: "showType", icon: Armchair },
  { group: "screenFormat", icon: Glasses },
  { group: "screeningTech", icon: TvMinimal },
  { group: "dubLanguage", icon: Languages },
];

export function ShowtimeFilterMenu({
  className,
  options,
  selections,
  onToggleOption,
  onToggleGroup,
  cinemas = [],
  excludedCinemaIds = new Set<string>(),
  onToggleCinema,
  onToggleCinemaGroup,
  onShowEverything,
  onRestoreDefaults,
}: ShowtimeFilterMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { language, t } = useLocale();
  const [panelStyle, setPanelStyle] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const inactiveScreeningOptionCount = (
    Object.keys(options) as FilterGroup[]
  ).reduce(
    (total, group) =>
      total +
      options[group].filter((value) => !selections[group].has(value)).length,
    0,
  );
  const activeFilterCount =
    cinemas.filter(({ id }) => excludedCinemaIds.has(id)).length +
    inactiveScreeningOptionCount;

  const panelMounted = isOpen && panelStyle !== null;

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }

    const updatePanelPosition = () => {
      const trigger = triggerRef.current;

      if (!trigger) {
        return;
      }

      const triggerRect = trigger.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const panelWidth = Math.min(320, viewportWidth - 24);
      const estimatedPanelHeight =
        panelRef.current?.getBoundingClientRect().height ?? 540;
      const maxTop = Math.max(8, viewportHeight - estimatedPanelHeight - 8);
      const desiredTop = triggerRect.bottom + 10;
      const desiredLeft =
        language === "he" ? triggerRect.left : triggerRect.right - panelWidth;

      setPanelStyle({
        top: Math.min(maxTop, Math.max(8, desiredTop)),
        left: Math.min(
          viewportWidth - panelWidth - 8,
          Math.max(8, desiredLeft),
        ),
        width: panelWidth,
      });
    };

    updatePanelPosition();

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updatePanelPosition);
    if (panelRef.current) observer?.observe(panelRef.current);
    window.addEventListener("resize", updatePanelPosition);
    window.addEventListener("scroll", updatePanelPosition, true);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePanelPosition);
      window.removeEventListener("scroll", updatePanelPosition, true);
    };
  }, [isOpen, language, panelMounted]);

  useLayoutEffect(() => {
    if (panelMounted) panelRef.current?.focus({ preventScroll: true });
  }, [panelMounted]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      const clickedInsideTriggerShell =
        menuRef.current?.contains(target) ?? false;
      const clickedInsidePanel = panelRef.current?.contains(target) ?? false;

      if (!clickedInsideTriggerShell && !clickedInsidePanel) {
        setIsOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (
        !panelRef.current?.contains(document.activeElement) &&
        document.activeElement !== triggerRef.current
      )
        return;

      event.preventDefault();
      setIsOpen(false);
      triggerRef.current?.focus();
    };

    window.addEventListener("pointerdown", handleOutsidePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("pointerdown", handleOutsidePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen]);

  return (
    <div
      className={["showtime-filter-shell", className].filter(Boolean).join(" ")}
      ref={menuRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className={["showtime-filter-trigger", isOpen ? "is-open" : null]
          .filter(Boolean)
          .join(" ")}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={`${t("Filter showtimes")}${activeFilterCount ? `, ${language === "he" ? `${activeFilterCount} פעילים` : `${activeFilterCount} active`}` : ""}`}
        onClick={() => {
          setIsOpen((open) => !open);
        }}
      >
        <span className="theater-map-trigger-icon">
          <ListFilter
            size={20}
            strokeWidth={2.75}
            className="app-accent-icon"
          />
        </span>
        {activeFilterCount > 0 ? (
          <span className="showtime-filter-count" aria-hidden="true">
            {activeFilterCount}
          </span>
        ) : null}
      </button>

      {isOpen && panelStyle && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              className="showtime-filter-panel"
              role="dialog"
              tabIndex={-1}
              onKeyDown={(event) => {
                if (event.key !== "Tab" || event.defaultPrevented) return;
                const panel = event.currentTarget;
                const controls = panel.querySelectorAll<HTMLElement>(
                  "summary, details[open] button:not(:disabled), .showtime-filter-actions button:not(:disabled)",
                );
                const first = controls[0];
                const last = controls[controls.length - 1];
                if (
                  !first ||
                  (event.shiftKey
                    ? event.target === panel || event.target === first
                    : event.target === last)
                ) {
                  event.preventDefault();
                  setIsOpen(false);
                  triggerRef.current?.focus();
                }
              }}
              onBlur={(event) => {
                if (
                  event.relatedTarget &&
                  !event.currentTarget.contains(event.relatedTarget) &&
                  event.relatedTarget !== triggerRef.current
                ) {
                  setIsOpen(false);
                }
              }}
              aria-label={t("Showtime filters")}
              style={{
                top: `${panelStyle.top}px`,
                left: `${panelStyle.left}px`,
                right: "auto",
                width: `${panelStyle.width}px`,
              }}
            >
              {cinemas.length > 0 ? (
                <details
                  name={panelId}
                  className="showtime-filter-group"
                  aria-label={t("Cinema filters")}
                >
                  <summary className="showtime-filter-section-header">
                    <Building2 size={16} /> {t("Cinemas")}
                    <span>
                      {
                        cinemas.filter(({ id }) => !excludedCinemaIds.has(id))
                          .length
                      }{" "}
                      / {cinemas.length}
                    </span>
                  </summary>
                  <div className="showtime-filter-options">
                    <button
                      type="button"
                      className="showtime-filter-select-all"
                      onClick={onToggleCinemaGroup}
                    >
                      {cinemas.every(({ id }) => !excludedCinemaIds.has(id))
                        ? t("Exclude all")
                        : t("Include all")}
                    </button>
                    {cinemas.map(({ id, displayName }) => {
                      const included = !excludedCinemaIds.has(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          className={`showtime-filter-option${included ? " is-selected" : ""}`}
                          aria-pressed={included}
                          onClick={() => onToggleCinema?.(id)}
                        >
                          <span>{t(displayName)}</span>
                        </button>
                      );
                    })}
                  </div>
                </details>
              ) : null}
              {FILTER_GROUP_COPY.map(({ group, icon: GroupIcon }) => {
                const groupOptions = options[group];
                const selectedValues = selections[group];
                const allSelected =
                  groupOptions.length > 0 &&
                  groupOptions.every((value) => selectedValues.has(value));

                if (groupOptions.length === 0) {
                  return null;
                }

                return (
                  <details
                    name={panelId}
                    key={group}
                    className="showtime-filter-group"
                    aria-label={
                      language === "he"
                        ? `${t(FILTER_GROUP_LABEL[group])} ${t("filters")}`
                        : `${group} filters`
                    }
                  >
                    <summary className="showtime-filter-section-header">
                      <GroupIcon size={16} /> {t(FILTER_GROUP_LABEL[group])}
                      <span>
                        {
                          groupOptions.filter((value) =>
                            selectedValues.has(value)).length
                        }{" "}
                        / {groupOptions.length}
                      </span>
                    </summary>
                    <div className="showtime-filter-options">
                      <button
                        type="button"
                        className="showtime-filter-select-all"
                        aria-label={
                          allSelected
                            ? `${t("Unselect all")} ${language === "he" ? t(FILTER_GROUP_LABEL[group]) : group} ${t("filters")}`
                            : `${t("Select all")} ${language === "he" ? t(FILTER_GROUP_LABEL[group]) : group} ${t("filters")}`
                        }
                        aria-pressed={allSelected}
                        onClick={() => {
                          onToggleGroup(group);
                        }}
                      >
                        {allSelected ? t("Unselect all") : t("Select all")}
                      </button>
                      {groupOptions.map((value) => {
                        const checked = selectedValues.has(value);

                        return (
                          <button
                            key={`${group}-${value}`}
                            type="button"
                            className={`showtime-filter-option${checked ? " is-selected" : ""}`}
                            aria-pressed={checked}
                            onClick={() => {
                              onToggleOption(group, value);
                            }}
                          >
                            <span>
                              {group === "screeningTech"
                                ? t(formatScreeningTechLabel(value))
                                : t(value)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </details>
                );
              })}
              {onShowEverything || onRestoreDefaults ? (
                <div className="showtime-filter-actions">
                  {onShowEverything ? (
                    <button type="button" onClick={onShowEverything}>
                      {t("Show everything")}
                    </button>
                  ) : null}
                  {onRestoreDefaults ? (
                    <button type="button" onClick={onRestoreDefaults}>
                      {t("Restore my defaults")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
