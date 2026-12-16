import { cinemathequeSources, mapDataSources, ratingSources, theaterChainSources } from "./creditSources";
import { supportEmail, type SiteInformationPage } from "../../routing/siteInformation";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import mitLicenseUrl from "../../../../LICENSE.md?url&no-inline";
import { Link, useLocation } from "react-router";
import { useLocale } from "../../i18n/locale";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useMemo } from "react";
import type { ReactNode } from "react";
import "./SiteInformation.css";

type InformationSection = {
  id: string;
  title: string;
  content: ReactNode;
};

type InformationDocument = {
  intro: string;
  updated?: { date: string; label: string };
  sections: InformationSection[];
};

function EmailLink({
  topic,
  children,
}: {
  topic: string;
  children: ReactNode;
}) {
  return (
    <a
      href={`mailto:${supportEmail}?subject=${encodeURIComponent(`Kartiseret · ${topic}`)}`}
    >
      {children}
    </a>
  );
}

function SourceLinks({
  sources,
}: {
  sources: readonly {
    name: string;
    href: string;
    logoSrc: string;
    darkLogo?: boolean;
  }[];
}) {
  const { t } = useLocale();
  return (
    <ul className="site-info-sources">
      {sources.map(({ name, href, logoSrc, darkLogo }) => (
        <li key={name}>
          <a href={href} target="_blank" rel="noreferrer">
            <span className="site-info-source-logo">
              <img
                src={logoSrc}
                alt=""
                loading="lazy"
                className={darkLogo ? "site-info-source-logo--dark" : undefined}
              />
            </span>
            <span>{t(name)}</span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}

function getDocuments(
  language: AppLanguage,
): Record<SiteInformationPage["path"], InformationDocument> {
  const copy = (english: string, hebrew: string) =>
    language === "he" ? hebrew : english;
  return {
    "/support": {
      intro: copy(
        "Get help with Kartiseret or tell me what needs fixing.",
        "כאן אפשר לקבל עזרה בשימוש בסרטרט או לדווח על בעיה.",
      ),
      sections: [
        {
          id: "contact",
          title: copy("Contact", "יצירת קשר"),
          content: (
            <p>
              {copy(
                "Kartiseret is operated by Jeremy Jacob. Email",
                "ג׳רמי ג׳ייקוב מפעיל את סרטרט. אפשר לפנות בדוא״ל לכתובת",
              )}{" "}
              <EmailLink topic="Support">{supportEmail}</EmailLink>{" "}
              {copy(
                "for help with the website or iOS app.",
                "לקבלת עזרה באתר או באפליקציית iOS.",
              )}
            </p>
          ),
        },
        {
          id: "showtime-corrections",
          title: copy("Showtimes and corrections", "הקרנות ותיקונים"),
          content: (
            <p>
              {copy(
                "For an incorrect listing or broken booking link, send the movie, cinema, date and time, and the Kartiseret page link. A link to the cinema’s listing is helpful.",
                "אם מצאתם פרטי הקרנה שגויים או קישור הזמנה שבור, שלחו את שם הסרט, בית הקולנוע, התאריך והשעה וקישור לעמוד בסרטרט. כדאי לצרף גם קישור לעמוד ההקרנה של בית הקולנוע.",
              )}{" "}
              <EmailLink topic="Listing correction">
                {copy("Report a listing issue", "דיווח על בעיה בפרטי הקרנה")}
              </EmailLink>
              .
            </p>
          ),
        },
        {
          id: "bookings",
          title: copy("Tickets and refunds", "כרטיסים והחזרים"),
          content: (
            <p>
              {copy(
                "Contact the cinema or ticket seller listed on your confirmation for payments, changes, cancellations, refunds, and seat or venue accessibility questions.",
                "לשאלות על תשלומים, שינויים, ביטולים, החזרים ונגישות המושבים או המקום, פנו לבית הקולנוע או למוכר הכרטיסים המופיעים באישור ההזמנה.",
              )}
            </p>
          ),
        },
        {
          id: "accounts-and-alerts",
          title: copy("Accounts and alerts", "חשבונות והתראות"),
          content: (
            <p>
              {copy(
                "Manage alerts and account security in",
                "אפשר לנהל התראות ואת אבטחת החשבון בעמוד",
              )}{" "}
              <Link to="/user">{copy("User Preferences", "העדפות משתמש")}</Link>
              {copy(
                ". For trouble signing in or receiving an alert, describe what happened and when. Please leave passwords, verification codes, and payment details out of your email.",
                ". אם נתקלתם בבעיה בכניסה או בקבלת התראה, תארו מה קרה ומתי. אל תכללו בדוא״ל סיסמאות, קודי אימות או פרטי תשלום.",
              )}{" "}
              <EmailLink topic="Account or alert help">
                {copy("Get account help", "קבלת עזרה בחשבון")}
              </EmailLink>
              .
            </p>
          ),
        },
      ],
    },
    "/accessibility": {
      intro: copy(
        "I want everyone to be able to find a film and plan a cinema visit.",
        "חשוב לי שכל אחד ואחת יוכלו למצוא סרט ולתכנן ביקור בקולנוע.",
      ),
      updated: {
        date: "2026-11-26",
        label: copy("26 November 2026", "26 בנובמבר 2026"),
      },
      sections: [
        {
          id: "commitment",
          title: copy("Our commitment", "המחויבות שלנו"),
          content: (
            <p>
              {copy(
                "Kartiseret is a free, independently run personal project. I’m doing everything I can to make the website and iOS app as accessible as possible. I’ll keep working to meet the accessibility requirements that apply and update this statement as I make improvements.",
                "סרטרט הוא פרויקט אישי וחינמי שאני מפעיל באופן עצמאי. אני עושה כמיטב יכולתי כדי להנגיש את האתר ואת אפליקציית iOS. אמשיך לפעול לעמידה בדרישות הנגישות החלות ולעדכן את ההצהרה עם ביצוע שיפורים.",
              )}
            </p>
          ),
        },
        {
          id: "israeli-accessibility-rules",
          title: copy("Israeli accessibility rules", "תקנות הנגישות בישראל"),
          content: (
            <>
              <p>
                {copy(
                  "I’m including the regulation here for reference. Kartiseret earns no revenue and has no ads, paid subscriptions, or booking commissions. Based on how the project operates today, my understanding is that the low-turnover exemption in Regulation",
                  "התקנה מובאת כאן לעיון. לסרטרט אין הכנסות, פרסומות, מינויים בתשלום או עמלות הזמנה. להבנתי, לפי אופן הפעילות הנוכחי של הפרויקט, ייתכן שחל הפטור בשל מחזור נמוך לפי תקנה",
                )}{" "}
                <bdi dir="rtl" lang="he">
                  35ו(ז)
                </bdi>{" "}
                {copy(
                  "may apply. The regulation provides a separate turnover route alongside the VAT-exempt dealer route:",
                  ". התקנה קובעת מסלול לפי מחזור לצד המסלול לעוסק פטור ממע״מ:",
                )}
              </p>
              <blockquote lang="he" dir="rtl">
                או שהמחזור השנתי הממוצע שלו אינו עולה על 100,000 שקלים חדשים,
                יהיה פטור מביצוע התאמות נגישות לפי סימן זה.
              </blockquote>
              <p>
                {copy(
                  "In English, the quoted provision exempts a service provider whose average annual turnover does not exceed ₪100,000 from the internet accessibility adjustments in that section. Regulation 35 defines qualifying turnover at the operator level. I’ll revisit how the exemption applies if the project’s circumstances change.",
                  "לפי הסעיף המצוטט, נותן שירות שמחזורו השנתי הממוצע אינו עולה על 100,000 ש״ח פטור מהתאמות הנגישות לאינטרנט שבאותו סימן. תקנה 35 מגדירה את המחזור המזכה ברמת המפעיל. אם נסיבות הפרויקט ישתנו, אבחן מחדש את תחולת הפטור.",
                )}
              </p>
              <p>
                <a href="https://www.osh.org.il/UploadedImages/10_2017/kt_7876.pdf#page=7">
                  {copy(
                    "Published regulation in Hebrew",
                    "התקנה כפי שפורסמה בעברית",
                  )}
                </a>{" "}
                ·{" "}
                <a href="https://www.gov.il/en/pages/website_accessibility">
                  {copy(
                    "Israeli internet accessibility guidance",
                    "הנחיות לנגישות באינטרנט בישראל",
                  )}
                </a>
              </p>
            </>
          ),
        },
        {
          id: "available-features",
          title: copy("Features available today", "תכונות זמינות כיום"),
          content: (
            <ul>
              <li>
                {copy(
                  "Open the wheelchair icon in the website navigation to change language, enlarge text, reduce motion, increase contrast or underline links. Accessibility settings stay in this browser and are also available in User Preferences. Reset clears only those four options.",
                  "דרך סמל כיסא הגלגלים בתפריט הניווט באתר אפשר לשנות שפה, להגדיל טקסט, להפחית תנועה, להגביר ניגודיות ולהוסיף קו תחתון לקישורים. הגדרות הנגישות נשמרות בדפדפן זה וזמינות גם בהעדפות המשתמש. האיפוס חל רק על ארבע אפשרויות הנגישות.",
                )}
              </li>
              <li>
                {copy(
                  "On the website, you can tab through the main navigation and use the arrow keys to change films or Escape to close an open film in the movie carousel.",
                  "באתר אפשר לעבור בין פריטי הניווט הראשיים באמצעות Tab, לעבור בין סרטים באמצעות מקשי החצים ולסגור סרט פתוח בקרוסלה באמצעות Escape.",
                )}
              </li>
              <li>
                {copy(
                  "The website’s movie carousel respects the system’s reduced-motion setting for some animations.",
                  "קרוסלת הסרטים באתר מכבדת את הגדרת הפחתת התנועה של המערכת בחלק מההנפשות.",
                )}
              </li>
              <li>
                {copy(
                  "The iOS app includes accessibility labels for movie cards, ratings, showtime filters, and booking controls.",
                  "אפליקציית iOS כוללת תוויות נגישות לכרטיסי סרטים, דירוגים, מסנני הקרנות ופעולות הזמנה.",
                )}
              </li>
            </ul>
          ),
        },
        {
          id: "current-limitations",
          title: copy("Current limitations", "מגבלות נוכחיות"),
          content: (
            <p>
              {copy(
                "A full accessibility audit of the website and iOS app is pending. Some interactions, including maps and embedded trailers, may be harder to use with assistive technology. Cinema booking pages are operated by the ticket sellers.",
                "טרם נערכה בדיקת נגישות מלאה לאתר ולאפליקציית iOS. חלק מהפעולות, ובהן שימוש במפות ובקדימונים מוטמעים, עשויות להיות קשות יותר עם טכנולוגיה מסייעת. מוכרי הכרטיסים מפעילים את עמודי ההזמנות של בתי הקולנוע.",
              )}
            </p>
          ),
        },
        {
          id: "accessibility-help",
          title: copy(
            "Report an accessibility problem",
            "דיווח על בעיית נגישות",
          ),
          content: (
            <p>
              {copy("Please email", "אפשר לפנות בדוא״ל לכתובת")}{" "}
              <EmailLink topic="Accessibility">{supportEmail}</EmailLink>{" "}
              {copy(
                "if something gets in your way or you need help finding a screening. If you can, include the page or screen, what you were trying to do, and your device or assistive technology. I’ll look into it as soon as I can and help you find another way to get the information in the meantime.",
                "אם נתקלתם בקושי או זקוקים לעזרה במציאת הקרנה. אם אפשר, ציינו את העמוד או המסך, מה ניסיתם לעשות ובאיזה מכשיר או טכנולוגיה מסייעת השתמשתם. אבדוק את הפנייה בהקדם ואעזור לכם בינתיים למצוא דרך אחרת לקבל את המידע.",
              )}{" "}
              <strong>{copy("Jeremy Jacob", "ג׳רמי ג׳ייקוב")}</strong>{" "}
              {copy("is the accessibility contact.", "הוא איש הקשר לנגישות.")}
            </p>
          ),
        },
      ],
    },
    "/privacy": {
      intro: copy(
        "How Kartiseret handles information when you browse, create an account, or sign up for alerts.",
        "כיצד סרטרט מטפל במידע כשאתם גולשים, יוצרים חשבון או נרשמים להתראות.",
      ),
      updated: {
        date: "2026-11-23",
        label: copy("23 November 2026", "23 בנובמבר 2026"),
      },
      sections: [
        {
          id: "operator",
          title: copy("Who handles your information", "מי מטפל במידע שלכם"),
          content: (
            <p>
              {copy(
                "Jeremy Jacob operates Kartiseret and is responsible for the personal information described here. This policy covers the website and iOS app. For privacy questions or requests, email",
                "ג׳רמי ג׳ייקוב מפעיל את סרטרט ואחראי למידע האישי המתואר כאן. המדיניות חלה על האתר ועל אפליקציית iOS. לשאלות ולבקשות בנושאי פרטיות אפשר לפנות לכתובת",
              )}{" "}
              <EmailLink topic="Privacy">{supportEmail}</EmailLink>.
            </p>
          ),
        },
        {
          id: "accounts",
          title: copy("Accounts and preferences", "חשבונות והעדפות"),
          content: (
            <p>
              {copy(
                "You can browse listings without an account. If you choose to register by email, we use your name, email address, password hash, account status, and session information to verify your email, sign you in, secure the account, and help you recover it. If you use Google or Apple sign-in, we receive the account identifiers and profile details the provider shares. We use your saved city, display preferences, and movie settings to personalize your experience and sync it across supported devices. Providing account information is voluntary and required to use account features such as synced preferences and alerts.",
                "אפשר לעיין בהקרנות ללא חשבון. אם תירשמו בדוא״ל, נשתמש בשם, בכתובת הדוא״ל, בגיבוב הסיסמה, במצב החשבון ובפרטי החיבור כדי לאמת את כתובת הדוא״ל, לחבר אתכם, לאבטח את החשבון ולסייע בשחזורו. אם תיכנסו באמצעות Google או Apple, נקבל את מזהי החשבון ואת פרטי הפרופיל שהספק משתף. אנו משתמשים בעיר השמורה, בהעדפות התצוגה ובהגדרות הסרטים כדי להתאים את החוויה ולסנכרן אותה בין מכשירים נתמכים. מסירת פרטי חשבון היא מרצון ונדרשת לשימוש בתכונות חשבון כגון סנכרון העדפות והתראות.",
              )}
            </p>
          ),
        },
        {
          id: "ticket-imports",
          title: copy(
            "Imported tickets and showtime suggestions",
            "כרטיסים שיובאו והצעות להקרנות",
          ),
          content: (
            <p>
              {copy(
                "If you import a ticket, the website or iOS app reads one or more QR codes on your device; screenshots are not uploaded or stored by Kartiseret. When you save the booking, Kartiseret stores its QR contents, movie, cinema, city, date, time, and one reminder setting in your private account so it can appear on your devices and create grouped Apple Wallet passes. QR contents can include unique ticket codes, so keep your account secure. You can review or delete a saved booking in My Tickets. To help prefill a ticket, Kartiseret may store the latest showtime you opened while signed in: the movie, city, cinema, date, time, and click time, without storing the booking-link URL. This suggestion is eligible for 24 hours and is deleted when My Tickets checks it after expiring, replaced by a later showtime click, cleared when you import a ticket, or removed with your account. Optional ticket reminders are scheduled as local iOS notifications and open the saved ticket in the app.",
                "כשאתם מייבאים כרטיס, האתר או אפליקציית iOS קוראים קוד QR אחד או יותר במכשיר שלכם. סרטרט אינו מעלה או שומר צילומי מסך. בשמירת ההזמנה סרטרט שומר בחשבון הפרטי את תוכן קודי ה־QR, הסרט, בית הקולנוע, העיר, התאריך, השעה והגדרת תזכורת אחת. כך ההזמנה יכולה להופיע במכשירים שלכם ואפשר ליצור כרטיסים מקובצים ב־Apple Wallet. תוכן קודי ה־QR עשוי לכלול קודי כרטיס ייחודיים, ולכן חשוב להגן על החשבון. אפשר לעיין בהזמנה שמורה או למחוק אותה ב״הכרטיסים שלי״. כדי לסייע במילוי פרטי הכרטיס מראש, סרטרט עשוי לשמור את ההקרנה האחרונה שפתחתם בזמן שהייתם מחוברים: הסרט, העיר, בית הקולנוע, התאריך, השעה ושעת הלחיצה, ללא כתובת קישור ההזמנה. ההצעה תקפה ל־24 שעות ונמחקת כאשר ״הכרטיסים שלי״ בודק אותה לאחר פקיעתה, כאשר לחיצה מאוחרת יותר מחליפה אותה, בעת ייבוא כרטיס או עם מחיקת החשבון. תזכורות אופציונליות מתוזמנות כהתראות מקומיות ב־iOS ופותחות את הכרטיס השמור באפליקציה.",
              )}
            </p>
          ),
        },
        {
          id: "device-storage",
          title: copy(
            "Cookies, device storage and location",
            "עוגיות, אחסון במכשיר ומיקום",
          ),
          content: (
            <>
              <p>
                {copy(
                  "This browser stores accessibility choices and cookie notice dismissal, even when signed in. Dismissing the notice does not grant consent to tracking. We count ticket link clicks by film, cinema and screening without attaching your account ID. Opening a cinema map may send request information to Google Maps.",
                  "הדפדפן שומר את הגדרות הנגישות ואת סגירת הודעת העוגיות גם בזמן חיבור לחשבון. סגירת ההודעה אינה הסכמה למעקב. אנו סופרים לחיצות על קישורי כרטיסים לפי סרט, קולנוע והקרנה ללא צירוף מזהה החשבון. פתיחת מפת קולנוע עשויה להעביר פרטי בקשה למפות Google.",
                )}
              </p>
              <p>
                {copy(
                  "The website uses sign-in cookies to keep your account signed in. Browser storage remembers the city and language you select as a guest and can cache your theme so it appears when the page loads. Clearing Kartiseret’s site data in your browser can sign you out and reset these local choices. Preferences saved to your account are managed in User Preferences. The iOS app keeps sign-in credentials in the iOS Keychain and stores preferences on the device.",
                  "האתר משתמש בעוגיות כניסה כדי להשאיר אתכם מחוברים. האחסון בדפדפן זוכר את העיר והשפה שבחרתם כאורחים, ויכול לשמור את ערכת העיצוב כדי שתופיע עם טעינת העמוד. מחיקת נתוני האתר של סרטרט בדפדפן עלולה לנתק אתכם ולאפס את הבחירות המקומיות האלה. העדפות שנשמרו בחשבון מנוהלות בהעדפות המשתמש. אפליקציית iOS שומרת פרטי כניסה ב־Keychain של iOS והעדפות במכשיר.",
                )}
              </p>
              <p>
                {copy(
                  "On the web, choosing the nearest-city option asks your browser for your location. The website uses the coordinates on your device to match a city and saves the selected city as a preference. You can pick a city manually and manage location access in your browser settings.",
                  "באתר, בחירה באפשרות העיר הקרובה ביותר מבקשת מהדפדפן גישה למיקום. האתר משתמש בקואורדינטות במכשיר כדי להתאים עיר ושומר את העיר שבחרתם כהעדפה. אפשר לבחור עיר ידנית ולנהל את הגישה למיקום בהגדרות הדפדפן.",
                )}
              </p>
            </>
          ),
        },
        {
          id: "israeli-privacy-rules",
          title: copy("Israeli privacy rules", "כללי הפרטיות בישראל"),
          content: (
            <>
              <p>
                {copy(
                  "Kartiseret is a free project I run as an independent developer. I do my best to understand and apply Israel’s Privacy Protection Law with your privacy in mind. That means explaining what Kartiseret collects, why it collects it, and what choices you have.",
                  "סרטרט הוא פרויקט חינמי שאני מפעיל כמפתח עצמאי. אני עושה כמיטב יכולתי להבין וליישם את חוק הגנת הפרטיות בישראל תוך התחשבות בפרטיות שלכם. לכן אני מסביר מה סרטרט אוסף, למה, ואילו אפשרויות עומדות לרשותכם.",
                )}
              </p>
              <p>
                {copy(
                  "Kartiseret explains why it asks for information at sign-up and password reset. The website runs Vercel Web Analytics by default without analytics cookies. The Israeli Privacy Protection Authority’s general guidance leaves open whether a particular cookieless analytics setup requires consent. I’m doing my best to apply that guidance with users in mind, starting by explaining here how Kartiseret uses analytics.",
                  "סרטרט מסביר מדוע הוא מבקש מידע בהרשמה ובאיפוס סיסמה. האתר משתמש כברירת מחדל ב־Vercel Web Analytics ללא עוגיות ניתוח שימוש. ההנחיות הכלליות של הרשות להגנת הפרטיות בישראל מותירות פתוחה את השאלה אם תצורה מסוימת של ניתוח שימוש ללא עוגיות דורשת הסכמה. אני עושה כמיטב יכולתי ליישם את ההנחיות תוך התחשבות במשתמשים, ומתחיל בהסבר כאן על אופן השימוש של סרטרט בכלים האלה.",
                )}
              </p>
              <p>
                {copy(
                  "If you have questions or concerns, please email me at",
                  "לשאלות או לחששות אפשר לפנות אליי בכתובת",
                )}{" "}
                <EmailLink topic="Privacy request">{supportEmail}</EmailLink>
                {copy(
                  ". I’m happy to clarify or update this policy and help you access, correct, or delete personal information Kartiseret holds about you, where applicable. I’d be glad to hear from anyone with suggestions or who’d like to help improve how Kartiseret handles privacy.",
                  ". אשמח להבהיר או לעדכן את המדיניות ולעזור לכם לעיין במידע האישי שסרטרט מחזיק עליכם, לתקנו או למחוק אותו, לפי העניין. אשמח לקבל הצעות ועזרה בשיפור הטיפול של סרטרט בפרטיות.",
                )}
              </p>
              <p>
                <a href="https://main.knesset.gov.il/apps-lgs/legislation/main/laws/2000234">
                  {copy(
                    "Privacy Protection Law in Hebrew",
                    "חוק הגנת הפרטיות בעברית",
                  )}
                </a>{" "}
                ·{" "}
                <a href="https://www.gov.il/he/pages/duty_to_notify">
                  {copy(
                    "Privacy Protection Authority guidance on notice",
                    "הנחיות הרשות להגנת הפרטיות בנושא יידוע",
                  )}
                </a>{" "}
                ·{" "}
                <a href="https://www.gov.il/he/pages/consent-2026">
                  {copy(
                    "Privacy Protection Authority guidance on consent",
                    "הנחיות הרשות להגנת הפרטיות בנושא הסכמה",
                  )}
                </a>
              </p>
            </>
          ),
        },
        {
          id: "email",
          title: copy(
            "Account emails and movie alerts",
            "הודעות חשבון והתראות על סרטים",
          ),
          content: (
            <p>
              {copy(
                "We use your email to deliver verification, password reset, and deletion messages. If you set up movie alerts, we use your email, alert settings, watched titles, and any public Letterboxd list you connect to check for updates, send alerts and avoid duplicate deliveries. Change or remove alerts in",
                "אנו משתמשים בכתובת הדוא״ל שלכם כדי לשלוח הודעות אימות, איפוס סיסמה ומחיקת חשבון. אם הגדרתם התראות על סרטים, נשתמש בכתובת הדוא״ל, בהגדרות ההתראה, בכותרי הסרטים שבמעקב וברשימות Letterboxd ציבוריות שחיברתם כדי לבדוק עדכונים, לשלוח התראות ולמנוע כפילויות. אפשר לשנות או להסיר התראות דרך",
              )}{" "}
              <Link to="/user">{copy("User Preferences", "העדפות משתמש")}</Link>
              {copy(
                ", or use the unsubscribe option when provided in an alert email.",
                ", או להשתמש באפשרות ביטול ההרשמה אם היא מופיעה בהודעת ההתראה.",
              )}
            </p>
          ),
        },
        {
          id: "providers",
          title: copy(
            "Hosting, analytics and other services",
            "אחסון, ניתוח שימוש ושירותים נוספים",
          ),
          content: (
            <>
              <p>
                {copy(
                  "Vercel serves the website and API, Supabase hosts the database, and Resend delivers emails on our behalf. Requests can include technical information such as IP address, user agent, and timestamps, which our infrastructure can use to deliver the service, diagnose errors and limit abuse. Providers may process information outside Israel.",
                  "Vercel מספקת את האתר וה־API, Supabase מארחת את מסד הנתונים ו־Resend שולחת עבורנו הודעות דוא״ל. בקשות עשויות לכלול מידע טכני כמו כתובת IP, פרטי דפדפן וחותמות זמן. התשתית יכולה להשתמש במידע כדי לספק את השירות, לאבחן תקלות ולהגביל שימוש לרעה. ספקים עשויים לעבד מידע מחוץ לישראל.",
                )}
              </p>
              <p>
                {copy(
                  "On the website, Vercel Web Analytics measures visits using information such as pages viewed, referrer, browser, device and approximate region. It uses no analytics cookies. Map requests go to CARTO and trailer requests go to YouTube’s privacy-enhanced player. These providers receive technical request information when their content loads. Some Coming Soon movie details can load the YouTube player before you press Play. Google and Apple handle authentication if you choose their sign-in option. If you follow a cinema booking link, the seller handles information you provide there under its own policy.",
                  "באתר, Vercel Web Analytics מודד ביקורים באמצעות מידע כגון עמודים שנצפו, מקור ההפניה, דפדפן, מכשיר ואזור משוער. השירות פועל ללא עוגיות ניתוח שימוש. בקשות מפה נשלחות ל־CARTO ובקשות קדימונים לנגן YouTube במצב פרטיות משופר. הספקים האלה מקבלים פרטי בקשה טכניים בעת טעינת התוכן שלהם. בחלק מעמודי הסרטים שיוצגו בקרוב, נגן YouTube עשוי להיטען לפני הלחיצה על הפעלה. Google ו־Apple מטפלות באימות אם בחרתם להיכנס באמצעותן. אם תפתחו קישור להזמנה בבית קולנוע, המוכר יטפל במידע שתמסרו שם לפי המדיניות שלו.",
                )}
              </p>
              <p>
                {copy(
                  "We may also disclose information when required by law or to protect the security of the service.",
                  "אנו עשויים גם למסור מידע ככל שהדין מחייב זאת או כדי להגן על אבטחת השירות.",
                )}
              </p>
            </>
          ),
        },
        {
          id: "retention",
          title: copy("How long information is kept", "משך שמירת המידע"),
          content: (
            <p>
              {copy(
                "Account details, synced preferences and subscriptions are kept while your account is active or until you remove the relevant data. Web sessions expire 30 days after sign-in or the most recent renewal. Guest preferences can remain on your device until cleared or replaced. Account deletion removes the account and account-linked settings and alerts from the active database. Backup copies, security logs, email delivery records and support correspondence may persist for the time needed for recovery, security, delivery troubleshooting, support, or legal obligations.",
                "פרטי החשבון, ההעדפות המסונכרנות והמינויים נשמרים כל עוד החשבון פעיל או עד שתסירו את הנתונים הרלוונטיים. החיבור באתר פג כעבור 30 יום מהכניסה או מהחידוש האחרון. העדפות אורח יכולות להישאר במכשיר עד למחיקתן או להחלפתן. מחיקת החשבון מסירה ממסד הנתונים הפעיל את החשבון ואת ההגדרות וההתראות המקושרות אליו. עותקי גיבוי, יומני אבטחה, רישומי מסירת דוא״ל והתכתבויות תמיכה עשויים להישמר למשך הזמן הנדרש לשחזור, לאבטחה, לפתרון בעיות מסירה, לתמיכה או לעמידה בחובות משפטיות.",
              )}
            </p>
          ),
        },
        {
          id: "your-choices",
          title: copy(
            "Access, correction and account deletion",
            "עיון במידע, תיקונו ומחיקת חשבון",
          ),
          content: (
            <p>
              {copy(
                "To ask to see or correct your personal information, request deletion, or raise a privacy concern, email",
                "כדי לבקש לעיין במידע האישי שלכם, לתקן או למחוק אותו, או להעלות חשש בנושא פרטיות, פנו בדוא״ל לכתובת",
              )}{" "}
              <EmailLink topic="Privacy request">{supportEmail}</EmailLink>
              {copy(
                ". To delete your account yourself, open",
                ". כדי למחוק בעצמכם את החשבון, פתחו את",
              )}{" "}
              <Link to="/user">
                {copy("User Preferences", "העדפות המשתמש")}
              </Link>
              {copy(", choose", ", בחרו")}{" "}
              <strong>{copy("Sign-in & security", "כניסה ואבטחה")}</strong>{" "}
              {copy("and follow the", "ובצעו את שלבי")}{" "}
              <strong>{copy("Delete account", "מחיקת החשבון")}</strong>{" "}
              {copy(
                "steps, including the confirmation email.",
                ", כולל האישור בדוא״ל.",
              )}
            </p>
          ),
        },
      ],
    },
    "/terms": {
      intro: copy(
        "What to expect when you browse Kartiseret, follow a booking link, or set up a movie alert.",
        "מה צפוי לכם בגלישה בסרטרט, בפתיחת קישור להזמנה או בהגדרת התראה על סרט.",
      ),
      updated: {
        date: "2026-12-06",
        label: copy("6 December 2026", "6 בדצמבר 2026"),
      },
      sections: [
        {
          id: "the-service",
          title: copy("Using Kartiseret", "שימוש בסרטרט"),
          content: (
            <p>
              {copy(
                "Kartiseret, operated by Jeremy Jacob, brings together movie listings and showtimes from cinemas and other sources to help you plan your visit. Listings may be incomplete, delayed, inaccurate, or changed by the venue. Check the cinema’s listing for the time, venue, language, format, accessibility, and availability before making plans.",
                "סרטרט, בהפעלת ג׳רמי ג׳ייקוב, מרכז מידע על סרטים והקרנות מבתי קולנוע וממקורות נוספים כדי לעזור לכם לתכנן ביקור בקולנוע. המידע עשוי להיות חלקי, להתעדכן באיחור, לכלול שגיאות או להשתנות בידי בית הקולנוע. לפני שתתכננו ביקור, בדקו בפרסום של בית הקולנוע את השעה, המקום, השפה, הפורמט, הנגישות והזמינות.",
              )}{" "}
              <Link to="/support#showtime-corrections">
                {copy("Report a correction", "דיווח על תיקון")}
              </Link>
              .
            </p>
          ),
        },
        {
          id: "ticket-purchases",
          title: copy("Ticket purchases", "רכישת כרטיסים"),
          content: (
            <p>
              {copy(
                "Booking links take you to the cinema or another ticket seller. The seller sets prices and fees, takes payment, issues tickets, and handles seating, booking changes, cancellations and refunds under its own terms. For purchase issues, contact the seller on your booking confirmation.",
                "קישורי ההזמנה מפנים לבית הקולנוע או למוכר כרטיסים אחר. המוכר קובע מחירים ועמלות, גובה תשלום, מנפיק כרטיסים ומטפל בהושבה, בשינויים, בביטולים ובהחזרים לפי תנאיו. לבעיות ברכישה פנו למוכר המופיע באישור ההזמנה.",
              )}
            </p>
          ),
        },
        {
          id: "movie-alerts",
          title: copy("Movie alerts", "התראות על סרטים"),
          content: (
            <p>
              {copy(
                "Alerts are informational. They can be delayed, and screenings or release dates can change before an alert arrives. An alert does not hold a seat or guarantee availability. Manage your alert choices in",
                "ההתראות נועדו למסירת מידע. הן עלולות להתעכב, ומועדי הקרנות או יציאה לאקרנים יכולים להשתנות לפני קבלת ההתראה. התראה אינה שומרת מקום ואינה מבטיחה זמינות. אפשר לנהל את ההתראות בעמוד",
              )}{" "}
              <Link to="/user">{copy("User Preferences", "העדפות משתמש")}</Link>
              .
            </p>
          ),
        },
        {
          id: "acceptable-use",
          title: copy("Acceptable use", "שימוש מותר"),
          content: (
            <p>
              {copy(
                "Use the service lawfully and respect other users and rights holders. Keep your account credentials private. Avoid impersonation, attempts to access someone else’s account, bypassing service limits, or automated traffic that disrupts the service. Access may be limited to protect the service and its users.",
                "יש להשתמש בשירות כחוק ולכבד משתמשים אחרים ובעלי זכויות. שמרו על סודיות פרטי הכניסה. הימנעו מהתחזות, מניסיונות גישה לחשבונות של אחרים, מעקיפת מגבלות השירות ומתעבורה אוטומטית שמפריעה לשירות. הגישה עשויה להיות מוגבלת כדי להגן על השירות ועל משתמשיו.",
              )}
            </p>
          ),
        },
        {
          id: "rights-and-changes",
          title: copy("Rights and changes", "זכויות ושינויים"),
          content: (
            <p>
              {copy("See", "עיינו בסעיף")}{" "}
              <Link to="/attribution#licenses-and-rights">
                {copy("Licenses & rights", "רישיונות וזכויות")}
              </Link>{" "}
              {copy(
                "before reusing material. Kartiseret may change or discontinue features and will post updates to these terms on this page. Your rights under applicable law continue to apply. For questions, contact",
                "לפני שימוש חוזר בחומרים. סרטרט עשוי לשנות או להפסיק תכונות ויפרסם בעמוד הזה עדכונים לתנאים. זכויותיכם לפי הדין החל נשמרות. לשאלות אפשר לפנות לכתובת",
              )}{" "}
              <EmailLink topic="Terms">{supportEmail}</EmailLink>.
            </p>
          ),
        },
      ],
    },
    "/attribution": {
      intro: copy(
        "The people, cinema listings, film databases, maps and software behind Kartiseret.",
        "האנשים, לוחות ההקרנות, מאגרי הסרטים, המפות והתוכנה שמאחורי סרטרט.",
      ),
      sections: [
        {
          id: "project",
          title: copy("Kartiseret", "סרטרט"),
          content: (
            <p>
              {copy(
                "Created and operated by Jeremy Jacob.",
                "ג׳רמי ג׳ייקוב יצר את סרטרט ומפעיל אותו.",
              )}{" "}
              <a
                href="https://github.com/jeremyjacob101/"
                target="_blank"
                rel="noreferrer"
              >
                GitHub
              </a>{" "}
              ·{" "}
              <a
                href="https://www.linkedin.com/in/jeremyjacob101/"
                target="_blank"
                rel="noreferrer"
              >
                LinkedIn
              </a>
            </p>
          ),
        },
        {
          id: "movie-data",
          title: copy("Movie data and ratings", "נתוני סרטים ודירוגים"),
          content: (
            <>
              <p>
                {copy(
                  "This product uses the TMDB API but is not endorsed or certified by TMDB.",
                  "המוצר משתמש ב־API של TMDB, אך TMDB אינו מאשר, מסמיך או נותן חסות למוצר.",
                )}
              </p>
              <p>
                {copy(
                  "Film metadata, posters, and backdrops are sourced through TMDB. Ratings are attributed to their respective providers. Trailers play through YouTube.",
                  "מידע על סרטים, כרזות ותמונות רקע מגיעים דרך TMDB. הדירוגים מיוחסים לספקים שלהם. הקדימונים מופעלים דרך YouTube.",
                )}
              </p>
              <SourceLinks sources={ratingSources} />
            </>
          ),
        },
        {
          id: "cinemas",
          title: copy("Cinemas and cinematheques", "בתי קולנוע וסינמטקים"),
          content: (
            <>
              <p>
                {copy(
                  "Showtimes and venue details are compiled from cinema and cinematheque websites. Check the venue’s listing for the latest details.",
                  "לוחות הקרנה ופרטי בתי קולנוע נאספים מאתרי בתי קולנוע וסינמטקים. לפרטים העדכניים בדקו את הפרסום של המקום.",
                )}
              </p>
              <h3>{copy("Cinema chains", "רשתות בתי קולנוע")}</h3>
              <p>
                {copy(
                  "Kartiseret operates independently and has no partnership, sponsorship, or affiliation with the cinema chains listed here.",
                  "סרטרט פועל באופן עצמאי, ללא שותפות, חסות או זיקה לרשתות בתי הקולנוע המופיעות כאן.",
                )}
              </p>
              <SourceLinks sources={theaterChainSources} />
              <h3>
                {copy(
                  "Cinematheques and independent venues",
                  "סינמטקים ובתי קולנוע עצמאיים",
                )}
              </h3>
              <SourceLinks sources={cinemathequeSources} />
            </>
          ),
        },
        {
          id: "maps",
          title: copy("Maps", "מפות"),
          content: (
            <>
              <p>
                {copy(
                  "The website’s theater map uses CARTO basemaps and © OpenStreetMap contributors.",
                  "מפת בתי הקולנוע באתר משתמשת במפות הבסיס של CARTO ובנתונים של © תורמי OpenStreetMap.",
                )}
              </p>
              <SourceLinks sources={mapDataSources} />
            </>
          ),
        },
        {
          id: "licenses-and-rights",
          title: copy("Licenses & rights", "רישיונות וזכויות"),
          content: (
            <>
              <p>
                {copy(
                  "Kartiseret’s code is licensed under the",
                  "הקוד של סרטרט מופץ תחת",
                )}{" "}
                <a href={mitLicenseUrl}>{copy("MIT License", "רישיון MIT")}</a>
                {copy(". See the", ". ראו את")}{" "}
                <Link to="/third-party-licenses.txt" reloadDocument>
                  {copy(
                    "third-party software notices",
                    "הודעות הרישוי לתוכנות צד שלישי",
                  )}
                </Link>{" "}
                {copy(
                  "for the web build. The website uses system fonts.",
                  "של גרסת האתר. האתר משתמש בגופני המערכת.",
                )}
              </p>
              <p>
                {copy(
                  "Rights in screening listings, cinema logos, film artwork, trailers, ratings, and other third-party materials remain with the respective cinemas, film distributors, or other rights holders. Kartiseret claims no ownership of these materials.",
                  "הזכויות בלוחות הקרנה, בסמלילי בתי קולנוע, בכרזות ובתמונות מסרטים, בקדימונים, בדירוגים ובחומרים אחרים של צדדים שלישיים נשארות בידי בתי הקולנוע, מפיצי הסרטים או בעלי הזכויות האחרים, לפי העניין. סרטרט אינו טוען לבעלות על חומרים אלה.",
                )}
              </p>
              <p>
                {copy(
                  "Rights holders can report suspected infringement or attribution issues by emailing",
                  "בעלי זכויות יכולים לדווח על חשד להפרת זכויות או על בעיית ייחוס בדוא״ל לכתובת",
                )}{" "}
                <EmailLink topic="Rights or attribution">
                  {supportEmail}
                </EmailLink>{" "}
                {copy(
                  "with the Kartiseret URL, the work in question, and details of your request.",
                  "וצרפו קישור לעמוד בסרטרט, את פרטי היצירה ואת פרטי הבקשה.",
                )}
              </p>
            </>
          ),
        },
        {
          id: "thanks",
          title: copy("Thanks", "תודות"),
          content: (
            <p>
              {copy("Thank you to ", "תודה ל")}
              <span className="site-info-alison">
                {copy("Alison", "אליסון")}
                <svg viewBox="0 0 24 18" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M5 3Q5 1 7 1h10q2 0 2 2l-1 11H6Z"
                  />
                  <path fill="#8546bd" d="M5.7 10h12.6l-.3 4H6Z" />
                  <path
                    fill="currentColor"
                    d="M1 13q11 2 22 0v1q-1 3-11 3T1 14Z"
                  />
                </svg>
              </span>
              {copy(
                ", Shaun, Yoni, Alan, Josh, Yoni, Michal, Tom, Moshe, and everyone who tested Kartiseret, shared a tip, or helped me along the way. You made this app possible.",
                ", לשון, ליוני, לאלן, לג׳וש, ליוני, למיכל, לתום, למשה ולכל מי שבדקו את סרטרט, נתנו עצות או עזרו לי לאורך הדרך. בזכותכם האפליקציה הזו קיימת.",
              )}
            </p>
          ),
        },
      ],
    },
  };
}

export default function SiteInformation({
  page,
}: {
  page: SiteInformationPage;
}) {
  const { hash } = useLocation();
  const { language, t } = useLocale();
  const title = t("title" in page ? page.title : page.label);
  const { intro, sections, updated } = useMemo(
    () => getDocuments(language)[page.path],
    [language, page.path],
  );

  useEffect(() => {
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [hash, page.path]);

  return (
    <article className="site-info" aria-labelledby="site-info-title">
      <header className="site-info-header">
        <h1 id="site-info-title">{title}</h1>
        <p>{intro}</p>
        {updated ? (
          <p className="site-info-date">
            {t("Last updated")}{" "}
            <time dateTime={updated.date}>{updated.label}</time>
          </p>
        ) : null}
      </header>
      <div className="site-info-layout">
        <aside>
          <nav className="site-info-index" aria-label={t("On this page")}>
            <h2>{t("On this page")}</h2>
            <ul>
              {sections.map(({ id, title }) => (
                <li key={id}>
                  <a href={`#${id}`}>{title}</a>
                </li>
              ))}
            </ul>
          </nav>
        </aside>
        <div className="site-info-sections">
          {sections.map(({ id, title, content }) => (
            <section
              className="site-info-section"
              key={id}
              id={id}
              aria-labelledby={`${id}-title`}
            >
              <h2 id={`${id}-title`}>{title}</h2>
              {content}
            </section>
          ))}
        </div>
      </div>
    </article>
  );
}
