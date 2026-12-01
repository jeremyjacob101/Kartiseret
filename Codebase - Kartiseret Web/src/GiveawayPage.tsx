import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { getRouteLanguage, localizePathname } from "./i18n/localeRouting";
import { giveawayMetadata } from "./routing/giveawayMetadata";
import { setSeoMetadata } from "./routing/seoMetadata";
import { useHref } from "react-router";
import { z } from "zod";
import "./giveaway.css";

const endpoint = "/api/v1/giveaway";
const campaignStatus = z.enum(["upcoming", "active", "closed", "completed"]);
const campaignSchema = z.object({
  status: campaignStatus,
  endsAt: z.iso.datetime().nullable(),
  announcementEnabled: z.boolean(),
  serverNow: z.iso.datetime(),
});
type Campaign = z.infer<typeof campaignSchema>;

function useCampaign() {
  const revision = useRef(0);
  const [campaign, setCampaign] = useState<Campaign>();
  const [failed, setFailed] = useState(false);
  const [observed, setObserved] = useState<{
    campaign: Campaign;
    status: Campaign["status"];
  }>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      const requestedRevision = revision.current;
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) throw new Error("Giveaway unavailable");
        const data = campaignSchema.parse(await response.json());
        if (
          !controller.signal.aborted &&
          requestedRevision === revision.current
        ) {
          setCampaign(data);
          setFailed(false);
        }
      } catch {
        if (
          !controller.signal.aborted &&
          requestedRevision === revision.current
        )
          setFailed(true);
      } finally {
        if (!controller.signal.aborted)
          timer = window.setTimeout(() => void refresh(), 30_000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (campaign?.status !== "active" || !campaign.endsAt) return;
    const remaining =
      Date.parse(campaign.endsAt) - Date.parse(campaign.serverNow);
    if (remaining > 2_147_483_647) return;
    const timer = window.setTimeout(
      () => setObserved({ campaign, status: "closed" }),
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [campaign]);
  const status =
    observed?.campaign === campaign ? observed?.status : campaign?.status;
  function reportStatus(status: Campaign["status"]) {
    revision.current += 1;
    setCampaign((current) => (current ? { ...current, status } : current));
  }
  return { campaign, status, failed, reportStatus };
}

export function GiveawayAnnouncement() {
  const language = getRouteLanguage(useHref("/"));
  const { campaign, status, failed } = useCampaign();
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

export function GiveawayPage() {
  const language = getRouteLanguage(useHref("/"));
  const he = language === "he";
  useLayoutEffect(() => {
    setSeoMetadata({
      ...giveawayMetadata(language),
      robots: "noindex, nofollow",
    });
  }, [language]);
  const { campaign, status, failed, reportStatus } = useCampaign();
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
      if (response.status === 429) {
        setEntry("limited");
      } else {
        const result = (await response.json()) as { status?: unknown };
        const lifecycle = campaignStatus.safeParse(result.status);
        if (response.status === 409 && lifecycle.success) {
          reportStatus(lifecycle.data);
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
      <p role="status">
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
