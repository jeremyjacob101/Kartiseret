import { giveawayEndpoint, isCampaignStatus, useGiveawayCampaign } from "./useGiveawayCampaign";
import { getRouteLanguage, localizePathname } from "./i18n/localeRouting";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { giveawayMetadata } from "./routing/giveawayMetadata";
import { setSeoMetadata } from "./routing/seoMetadata";
import { useHref } from "react-router";
import "./giveaway.css";

export function GiveawayPage() {
  const language = getRouteLanguage(useHref("/"));
  const he = language === "he";
  useLayoutEffect(() => {
    setSeoMetadata({
      ...giveawayMetadata(language),
      robots: "noindex, nofollow",
    });
  }, [language]);
  const { campaign, status, failed, reportStatus } = useGiveawayCampaign();
  const [entry, setEntry] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (entry === "accepted") feedbackRef.current?.focus();
  }, [entry]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const fields = new FormData(event.currentTarget);
    setSubmitting(true);
    setEntry("");
    try {
      const response = await fetch(`${giveawayEndpoint}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: fields.get("email"),
          website: fields.get("website"),
        }),
      });
      if (response.status === 429) {
        setEntry("limited");
      } else {
        const result = (await response.json()) as { status?: unknown };
        if (response.status === 409 && isCampaignStatus(result.status)) {
          reportStatus(result.status);
        } else if (response.ok && result.status === "accepted") {
          setEntry("accepted");
        } else if (response.status === 400 && result.status === "invalid") {
          setEntry("invalid");
        } else {
          setEntry("error");
        }
      }
    } catch {
      setEntry("error");
    } finally {
      setSubmitting(false);
    }
  }

  const messages: Record<string, string> = {
    upcoming: he ? "ההרשמה תיפתח בקרוב." : "Entries open soon.",
    closed: he ? "ההרשמה להגרלה הסתיימה." : "Entries are closed.",
    completed: he
      ? "הגרלת ההשקה הסתיימה. תודה שהשתתפתם!"
      : "The launch giveaway has ended. Thanks for taking part!",
    invalid: he
      ? "יש להזין כתובת אימייל תקינה."
      : "Enter a valid email address.",
    error: he
      ? "אירעה תקלה זמנית. אפשר לנסות שוב."
      : "Something went wrong. Please try again.",
    limited: he
      ? "יותר מדי ניסיונות. אפשר לנסות שוב בעוד דקה."
      : "Too many attempts. Try again in a minute.",
    accepted: he ? "ההרשמה התקבלה. בהצלחה!" : "You’re entered. Good luck!",
  };
  const message =
    entry === "accepted"
      ? entry
      : failed
        ? "error"
        : status === "active"
          ? entry
          : (status ?? "");
  return (
    <section
      className="giveaway-page"
      lang={language}
      dir={he ? "rtl" : "ltr"}
      aria-labelledby="giveaway-title"
    >
      <a
        lang={he ? "en" : "he"}
        href={localizePathname("/giveaway", he ? "en" : "he")}
      >
        {he ? "English" : "עברית"}
      </a>
      <h1 id="giveaway-title">
        {he ? "זכו בזוג כרטיסים לקולנוע" : "Win two movie tickets"}
      </h1>
      <p>
        {he
          ? "לכבוד ההשקה של קרטיסרט, אחד המשתתפים יזכה בזוג כרטיסים לקולנוע."
          : "To celebrate Kartiseret’s launch, one winner will receive two movie tickets."}
      </p>
      {campaign?.endsAt && (
        <p>
          {he ? "מועד סיום ההרשמה " : "Entries close "}
          <time dateTime={campaign.endsAt}>
            {new Intl.DateTimeFormat(he ? "he-IL" : "en-IL", {
              dateStyle: "long",
              timeStyle: "short",
              timeZone: "Asia/Jerusalem",
            }).format(new Date(campaign.endsAt))}
          </time>{" "}
          {he ? "(שעון ישראל)" : "(Israel time)"}
        </p>
      )}
      {status === "active" && !failed && entry !== "accepted" && (
        <form onSubmit={submit} noValidate>
          <label htmlFor="giveaway-email">
            {he ? "כתובת אימייל" : "Email address"}
          </label>
          <input
            id="giveaway-email"
            name="email"
            type="email"
            maxLength={254}
            autoComplete="email"
            required
          />
          <div hidden>
            <label>
              Website
              <input name="website" autoComplete="off" tabIndex={-1} />
            </label>
          </div>
          <button type="submit" disabled={submitting}>
            {submitting
              ? he
                ? "שולח…"
                : "Entering…"
              : he
                ? "להרשמה להגרלה"
                : "Enter the giveaway"}
          </button>
        </form>
      )}
      <p ref={feedbackRef} role="status" tabIndex={-1}>
        {messages[message] ?? (!status ? (he ? "טוען…" : "Loading…") : "")}
      </p>
      {entry === "accepted" && (
        <a href={localizePathname("/", language)}>
          {he ? "לקטלוג של קרטיסרט" : "Explore Kartiseret"}
        </a>
      )}
      <p>
        {he
          ? "מוזמנים לשתף את קרטיסרט עם חברים."
          : "Feel free to share Kartiseret with friends."}
      </p>
      <details>
        <summary>
          {he ? "תנאי ההגרלה ופרטיות" : "Giveaway terms and privacy"}
        </summary>
        <p>
          {he
            ? "הזוכה ייבחר באקראי לאחר סגירת ההרשמה ויקבל הודעה באימייל. כתובת האימייל תשמש לניהול ההגרלה בלבד."
            : "The winner will be drawn at random after entries close and contacted by email. We use your email only to administer the giveaway."}
        </p>
      </details>
    </section>
  );
}
