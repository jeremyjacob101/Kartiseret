import { useGiveawayCampaign } from "./useGiveawayCampaign";
import { localizePathname } from "./i18n/localeRouting";
import { useLocale } from "./i18n/locale";
import { ArrowRight } from "lucide-react";
import "./giveaway.css";

export function GiveawayAnnouncement() {
  const { language, direction } = useLocale();
  const { campaign, status, failed } = useGiveawayCampaign();
  if (failed || status !== "active" || !campaign?.announcementEnabled)
    return null;

  const hebrew = language === "he";
  return (
    <a
      className="giveaway-announcement"
      lang={language}
      dir={direction}
      href={localizePathname("/giveaway", language)}
    >
      <svg className="giveaway-tickets" viewBox="0 0 72 52" aria-hidden="true">
        <rect
          x="7"
          y="10"
          width="58"
          height="32"
          rx="5"
          fill="var(--main-app-color)"
          transform="rotate(14 36 26)"
        />
        <g transform="rotate(-10 36 26)">
          <path
            fill="#ebe6fd"
            d="M10 10h52a4 4 0 0 1 4 4v8a4 4 0 0 0 0 8v8a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4v-8a4 4 0 0 0 0-8v-8a4 4 0 0 1 4-4Z"
          />
          <path
            d="M50 12v28"
            stroke="#806daf"
            strokeWidth="2"
            strokeDasharray="3 3"
          />
          <image
            href="/logos/kartiseret1.svg"
            x="17"
            y="17"
            width="24"
            height="18"
          />
        </g>
      </svg>
      <span className="giveaway-announcement-copy">
        <strong>{hebrew ? "הגרלת ההשקה!" : "Launch giveaway!"}</strong>
        <span>
          {hebrew ? "זכו בזוג כרטיסים לקולנוע" : "Win 2 movie tickets"}
        </span>
      </span>
      <span className="giveaway-announcement-action">
        {hebrew ? "להשתתפות" : "Enter now"}
        <ArrowRight size={18} aria-hidden="true" />
      </span>
    </a>
  );
}
