import type { NetEaseFileInfoDTO } from "./mcdev-release-types";

export interface WorkActivitySummary {
  activityId: string;
  activityName: string;
  beginAt: number;
  endAt: number;
  applyEndAt: number;
  banner: string;
  activityInstruction: string;
  outerLinkEnable: boolean;
  outerLink: string;
  deadline: boolean;
  signEnd: boolean;
  showNew: boolean;
}

export interface WorkActivityCandidate {
  itemId: string;
  itemName: string;
  priceType: string;
  price: number;
  priceLabel: string;
  advObtainNum: number;
}

export interface WorkActivitySubmittedItem {
  itemId: string;
  itemName: string;
  status: string;
  rejectMsg: string;
}

export interface WorkActivityModule {
  moduleId: string;
  moduleName: string;
  moduleDescription: string;
  candidates: WorkActivityCandidate[];
  reviewingItems: WorkActivitySubmittedItem[];
  acceptedItems: WorkActivitySubmittedItem[];
  otherItems: WorkActivitySubmittedItem[];
}

export interface WorkActivityDetail {
  activityId: string;
  activityName: string;
  beginAt: number;
  endAt: number;
  applyEndAt: number;
  banner: string;
  activityDescription: string;
  deadline: boolean;
  signEnd: boolean;
  modules: WorkActivityModule[];
}

export interface WorkActivityJoinInput {
  itemId: string;
  applyIntro: string;
  images?: NetEaseFileInfoDTO[];
  video?: { fileInfo: NetEaseFileInfoDTO; size: number } | null;
}

export function formatActivityDate(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return "--";
  const ms = unixSeconds > 1e12 ? unixSeconds : unixSeconds * 1000;
  const shanghai = new Date(ms + 8 * 3_600_000);
  const y = shanghai.getUTCFullYear();
  const m = String(shanghai.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shanghai.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getActivityStatusMeta(
  activity: Pick<WorkActivitySummary, "deadline" | "signEnd">,
): { label: string; tone: "ok" | "info" | "muted" } {
  if (activity.deadline) return { label: "活动结束", tone: "muted" };
  if (activity.signEnd) return { label: "进行中 · 报名已截止", tone: "info" };
  return { label: "报名中", tone: "ok" };
}

export function formatCandidatePrice(priceType: string, price: number): string {
  const pt = String(priceType || "").trim().toLowerCase();
  if (pt === "diamond") return `${price} 钻石`;
  if (pt === "point") return `${price} 绿宝石`;
  if (pt === "free" || !price) return "免费";
  return String(price);
}

/**
 * Mirrors NetEase `52.js` (`AddActivityApply.handleConfirm`) exact payload:
 * POST activities/pe-review-activities/{activityId}/modules/{moduleId}/join/
 */
export function buildWorkActivityJoinPayload(input: WorkActivityJoinInput): Record<string, unknown> {
  const imageList = (input.images || [])
    .filter((img) => Boolean(img?.body && img?.sign))
    .map((img) => ({
      body: img.body,
      file_type: img.file_type || "image",
      sign: img.sign,
    }));

  const videoList: Array<Record<string, unknown>> = [];
  if (input.video?.fileInfo?.body && input.video.fileInfo.sign) {
    let fsize = Math.max(0, Math.trunc(Number(input.video.size) || 0));
    try {
      const parsed = JSON.parse(input.video.fileInfo.body) as { fsize?: number };
      if (typeof parsed.fsize === "number" && Number.isFinite(parsed.fsize)) {
        fsize = parsed.fsize;
      }
    } catch {
      // keep fallback size
    }
    videoList.push({
      url: {
        body: input.video.fileInfo.body,
        file_type: input.video.fileInfo.file_type || "video",
        sign: input.video.fileInfo.sign,
      },
      size: fsize,
    });
  }

  return {
    item_id: input.itemId.trim(),
    apply_intro: input.applyIntro.trim(),
    video_info_list: videoList,
    image_list: imageList,
  };
}
