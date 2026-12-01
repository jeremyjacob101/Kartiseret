import { getRouteLanguage, localizePathname } from "./i18n/localeRouting";
import { useEffect, useState, type FormEvent } from "react";
import { useHref } from "react-router";
import "./giveaway.css";

const endpoint = "/api/v1/giveaway";
type Campaign = {
  status: "upcoming" | "active" | "closed";
  endsAt: string | null;
  announcementEnabled: boolean;
};

function useCampaign() {
  const [campaign, setCampaign] = useState<Campaign>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) throw new Error("Giveaway unavailable");
        const data = (await response.json()) as Campaign;
        if (!controller.signal.aborted) {
          setCampaign(data);
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void refresh();
    const interval = window.setInterval(() => void refresh(), 30_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, []);
  const deadline = campaign?.endsAt;
  const [expired, setExpired] = useState<string>();
  useEffect(() => {
    if (!deadline) return;
    const remaining = new Date(deadline).getTime() - Date.now();
    if (remaining > 2_147_483_647) return;
    const timer = window.setTimeout(
      () => setExpired(deadline),
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [deadline, campaign]);
  const status = deadline && expired === deadline ? "closed" : campaign?.status;
  return { campaign, status, failed };
}

export function GiveawayAnnouncement() {
  const language = getRouteLanguage(useHref("/"));
  const { campaign, status, failed } = useCampaign();
  if (failed || status !== "active" || !campaign?.announcementEnabled)
    return null;
  return (
    <a
      className="giveaway-announcement"
      href={localizePathname("/giveaway", language)}
    >
      {language === "he"
        ? "זכו בזוג כרטיסים לקולנוע! השתתפו בהגרלת ההשקה"
        : "Win 2 movie tickets! Enter our launch giveaway"}
    </a>
  );
}

export function GiveawayPage() {
  const language = getRouteLanguage(useHref("/"));
  const he = language === "he";
  const { campaign, status, failed } = useCampaign();
  const [entry, setEntry] = useState("");
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const fields = new FormData(event.currentTarget);
    setSubmitting(true);
    setEntry("");
    try {
      const response = await fetch(`${endpoint}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: fields.get("email"),
          website: fields.get("website"),
        }),
      });
      setEntry(
        response.status === 429
          ? "limited"
          : response.status >= 500
            ? "error"
            : (await response.json()).status,
      );
    } catch {
      setEntry("error");
    } finally {
      setSubmitting(false);
    }
  }

  const messages: Record<string, string> = {
    upcoming: he ? "ההרשמה תיפתח בקרוב." : "Entries open soon.",
    closed: he ? "ההרשמה להגרלה הסתיימה." : "Entries are closed.",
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
  const message = entry || (failed ? "error" : (status ?? ""));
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
      {status === "active" &&
        !["accepted", "closed", "upcoming"].includes(entry) && (
          <form onSubmit={submit}>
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
      <p role="status">
        {messages[message] ?? (!status ? (he ? "טוען…" : "Loading…") : "")}
      </p>
      {entry === "accepted" && (
        <a href={localizePathname("/", language)}>
          {he ? "לקטלוג של קרטיסרט" : "Explore Kartiseret"}
        </a>
      )}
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
