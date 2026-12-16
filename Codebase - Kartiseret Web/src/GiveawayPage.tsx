import { giveawayEndpoint, isCampaignStatus, useGiveawayCampaign } from "./useGiveawayCampaign";
import { getRouteLanguage, localizePathname } from "./i18n/localeRouting";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { giveawayMetadata } from "./routing/giveawayMetadata";
import { CircleCheck, Clock, Ticket } from "lucide-react";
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
  const accepted = entry === "accepted";
  const message = accepted
    ? entry
    : failed
      ? "error"
      : status === "active"
        ? entry
        : (status ?? "");
  const canEnter = status === "active" && !failed && !accepted;
  return (
    <section
      className="giveaway-page"
      lang={language}
      dir={he ? "rtl" : "ltr"}
      aria-labelledby="giveaway-title"
    >
      <div className="giveaway-art">
        <img
          src={`/giveaway-art/launch-${language}.webp`}
          width={1734}
          height={907}
          alt={he ? "זכו בזוג כרטיסים לקולנוע" : "Win two movie tickets"}
        />
      </div>
      <div className="giveaway-details">
        <h1 id="giveaway-title">{he ? "הגרלת ההשקה!" : "Launch Giveaway!"}</h1>
        {canEnter && (
          <p className="giveaway-prize">
            {he
              ? "זוכה אחד יקבל זוג כרטיסים לקולנוע."
              : "One winner gets two movie tickets."}
          </p>
        )}
        {canEnter && campaign?.endsAt && (
          <p className="giveaway-deadline">
            <Clock size={16} aria-hidden="true" />
            <span>
              {he ? "ההרשמה נסגרת ב־" : "Entries close "}
              <time dateTime={campaign.endsAt}>
                {new Intl.DateTimeFormat(he ? "he-IL" : "en-IL", {
                  dateStyle: "long",
                  timeStyle: "short",
                  timeZone: "Asia/Jerusalem",
                }).format(new Date(campaign.endsAt))}
              </time>{" "}
              {he ? "(שעון ישראל)" : "(IST)"}
            </span>
            <small>{he ? "ההשתתפות מגיל 18 ומעלה" : "18+ to enter"}</small>
          </p>
        )}
        {canEnter && (
          <form onSubmit={submit} noValidate>
            <label htmlFor="giveaway-email">
              {he ? "כתובת אימייל" : "Email address"}
            </label>
            <input
              id="giveaway-email"
              name="email"
              type="email"
              dir="ltr"
              placeholder="you@example.com"
              aria-invalid={entry === "invalid"}
              aria-describedby={entry ? "giveaway-feedback" : undefined}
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
              <Ticket size={20} aria-hidden="true" />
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
        <p
          id="giveaway-feedback"
          ref={feedbackRef}
          role="status"
          tabIndex={-1}
          className={accepted ? "giveaway-success" : undefined}
        >
          {accepted && <CircleCheck size={38} aria-hidden="true" />}
          {messages[message] ?? (!status ? (he ? "טוען…" : "Loading…") : "")}
        </p>
        {accepted && (
          <a
            className="giveaway-explore"
            href={localizePathname("/", language)}
          >
            {he ? "לקטלוג של קרטיסרט" : "Explore Kartiseret"}
          </a>
        )}
        <a
          className="giveaway-terms"
          href={
            he
              ? "https://gist.github.com/jeremyjacob101/f2baa12df3f7ee1603417ec69448a23d"
              : "https://gist.github.com/jeremyjacob101/2400a18faa794145f98b2984a01590d3"
          }
          target="_blank"
          rel="noopener noreferrer"
        >
          {he ? "תנאי ההגרלה ופרטיות" : "Giveaway terms and privacy"}
        </a>
      </div>
    </section>
  );
}
