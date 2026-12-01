import { useEffect, useRef, useState } from "react";

export const giveawayEndpoint = "/api/v1/giveaway";
const campaignStatuses = ["upcoming", "active", "closed", "completed"] as const;
type Status = (typeof campaignStatuses)[number];
type Campaign = {
  status: Status;
  endsAt: string | null;
  announcementEnabled: boolean;
  serverNow: string;
};

export function isCampaignStatus(value: unknown): value is Status {
  return campaignStatuses.some((status) => status === value);
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isCampaign(value: Partial<Campaign> | null): value is Campaign {
  return Boolean(
    value &&
    isCampaignStatus(value.status) &&
    (value.endsAt === null || isDateString(value.endsAt)) &&
    typeof value.announcementEnabled === "boolean" &&
    isDateString(value.serverNow),
  );
}

export function useGiveawayCampaign() {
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
        const response = await fetch(giveawayEndpoint, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Giveaway unavailable");
        const data = (await response.json()) as Partial<Campaign> | null;
        if (!isCampaign(data)) throw new Error("Invalid giveaway status");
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
