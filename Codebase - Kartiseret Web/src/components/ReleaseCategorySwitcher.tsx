import { MOVIE_RELEASE_CATEGORY_LABELS, type MovieReleaseCategory } from "../domain/movieRelease";
import { useLocale } from "../i18n/locale";

const RELEASE_CATEGORIES: readonly MovieReleaseCategory[] = [
  "newReleases",
  "reReleases",
];

export function ReleaseCategorySwitcher({
  category,
  onChange,
  routeLabel,
}: {
  category: MovieReleaseCategory;
  onChange: (category: MovieReleaseCategory) => void;
  routeLabel: string;
}) {
  const { language, t } = useLocale();

  return (
    <div
      className="release-category-switcher"
      role="group"
      aria-label={
        language === "he"
          ? `${t("Release category for")} ${t(routeLabel)}`
          : `${routeLabel} release category`
      }
    >
      {RELEASE_CATEGORIES.map((option) => (
        <button
          key={option}
          type="button"
          className={`release-category-switcher-button${
            category === option ? " is-active" : ""
          }`}
          aria-pressed={category === option}
          onClick={() => {
            onChange(option);
          }}
        >
          {t(MOVIE_RELEASE_CATEGORY_LABELS[option])}
        </button>
      ))}
    </div>
  );
}
