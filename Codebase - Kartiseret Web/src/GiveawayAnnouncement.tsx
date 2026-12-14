import { useGiveawayCampaign } from "./useGiveawayCampaign";
import { localizePathname } from "./i18n/localeRouting";
import { useLocale } from "./i18n/locale";
import "./giveaway.css";

export function GiveawayAnnouncement() {
  const { language, direction } = useLocale();
  const { campaign, status, failed } = useGiveawayCampaign();
  if (failed || status !== "active" || !campaign?.announcementEnabled)
    return null;
  return (
    <a
      className="giveaway-announcement"
      lang={language}
      dir={direction}
      href={localizePathname("/giveaway", language)}
    >
      {language === "he"
        ? "זכו בזוג כרטיסים לקולנוע! השתתפו בהגרלת ההשקה"
        : "Win 2 movie tickets! Enter our launch giveaway"}
    </a>
  );
}
