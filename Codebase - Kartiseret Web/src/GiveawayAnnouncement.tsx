import { getRouteLanguage, localizePathname } from "./i18n/localeRouting";
import { useGiveawayCampaign } from "./useGiveawayCampaign";
import { useHref } from "react-router";
import "./giveaway.css";

export function GiveawayAnnouncement() {
  const language = getRouteLanguage(useHref("/"));
  const { campaign, status, failed } = useGiveawayCampaign();
  if (failed || status !== "active" || !campaign?.announcementEnabled)
    return null;
  return (
    <a
      className="giveaway-announcement"
      lang={language}
      dir={language === "he" ? "rtl" : "ltr"}
      href={localizePathname("/giveaway", language)}
    >
      {language === "he"
        ? "זכו בזוג כרטיסים לקולנוע! השתתפו בהגרלת ההשקה"
        : "Win 2 movie tickets! Enter our launch giveaway"}
    </a>
  );
}
