import type { getDubBadge } from "./showtimeUtils";
import { Star } from "lucide-react";

export function ShowtimeBadges({
  dub,
  screeningType,
}: {
  dub: ReturnType<typeof getDubBadge>;
  screeningType: string | null;
}) {
  return (
    <>
      {dub ? (
        <span className="details-time-pill-flag-shell">
          <img
            src={dub.src}
            alt=""
            className="details-time-pill-flag"
            width={17}
            height={13}
            decoding="async"
          />
          <span className="details-time-pill-flag-tooltip">{dub.label}</span>
        </span>
      ) : null}
      {screeningType ? (
        <span className="details-time-pill-type-shell">
          <Star
            size={10}
            strokeWidth={2.2}
            className="details-time-pill-type-icon"
            aria-hidden="true"
          />
          <span className="details-time-pill-type-tooltip">
            {screeningType}
          </span>
        </span>
      ) : null}
    </>
  );
}
