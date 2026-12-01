import { localizePathname } from "../i18n/localeRouting.js";

export function giveawayMetadata(language: "en" | "he") {
  const he = language === "he";
  return {
    canonicalPath: localizePathname("/giveaway", language),
    title: he ? "הגרלת ההשקה של קרטיסרט" : "Kartiseret launch giveaway",
    description: he
      ? "השתתפו בהגרלת ההשקה של קרטיסרט ואולי תזכו בזוג כרטיסים לקולנוע."
      : "Enter Kartiseret’s launch giveaway for a chance to win two movie tickets.",
    openGraphLocale: he ? "he_IL" : "en_IL",
    imageUrl: "https://seret.site/og/home.jpg",
  };
}
