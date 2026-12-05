import {
  asRecord,
  extractData,
  getSessionToken,
  json,
  mcDevGet,
  mcDevPost,
  readNumber,
  readString,
  unauthorized,
} from "../_lib";
import {
  buildWorkActivityJoinPayload,
  formatCandidatePrice,
  type WorkActivityCandidate,
  type WorkActivityDetail,
  type WorkActivityJoinInput,
  type WorkActivityModule,
  type WorkActivitySubmittedItem,
  type WorkActivitySummary,
} from "../../../../lib/mcdev-work-activity";

export const dynamic = "force-dynamic";

function isValidId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

function parseSummary(entry: unknown, nowSec: number, thirtyDaysAgoSec: number): WorkActivitySummary | null {
  const rec = asRecord(entry);
  const activityId = readString(rec, ["activity_id", "id"]);
  if (!activityId) return null;
  const beginAt = Math.trunc(readNumber(rec, ["begin_at"]));
  const endAt = Math.trunc(readNumber(rec, ["end_at"]));
  const applyEndAt = Math.trunc(readNumber(rec, ["apply_end_at"]) || endAt);
  return {
    activityId,
    activityName: readString(rec, ["activity_name", "name"], `活动 #${activityId}`),
    beginAt,
    endAt,
    applyEndAt,
    banner: readString(rec, ["banner", "banner_url"]),
    activityInstruction: readString(rec, ["activity_instruction", "activity_description"]),
    outerLinkEnable: Boolean(rec.outer_link_enable),
    outerLink: readString(rec, ["outer_link"]),
    deadline: endAt > 0 && endAt < nowSec,
    signEnd: applyEndAt > 0 && applyEndAt < nowSec,
    showNew: applyEndAt >= nowSec && beginAt > thirtyDaysAgoSec,
  };
}

function parseCandidate(entry: unknown): WorkActivityCandidate | null {
  const rec = asRecord(entry);
  const itemId = readString(rec, ["item_id", "id"]);
  if (!itemId) return null;
  const priceType = readString(rec, ["price_type"], "free");
  const price = readNumber(rec, ["price"]);
  return {
    itemId,
    itemName: readString(rec, ["item_name", "name"], itemId),
    priceType,
    price,
    priceLabel: formatCandidatePrice(priceType, price),
    advObtainNum: Math.trunc(readNumber(rec, ["adv_obtain_num"])),
  };
}

function parseSubmitted(entry: unknown): WorkActivitySubmittedItem | null {
  const rec = asRecord(entry);
  const itemId = readString(rec, ["item_id", "id"]);
  const itemName = readString(rec, ["item_name", "name"], itemId);
  if (!itemId && !itemName) return null;
  return {
    itemId,
    itemName,
    status: readString(rec, ["status"]),
    rejectMsg: readString(rec, ["reject_msg", "reason"]),
  };
}

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const url = new URL(request.url);
  const action = (url.searchParams.get("action") || "list").trim();

  if (action === "list") {
    const start = Math.max(0, Math.trunc(Number(url.searchParams.get("start")) || 0));
    const span = Math.min(50, Math.max(1, Math.trunc(Number(url.searchParams.get("span")) || 30)));

    const res = await mcDevGet(token, "activities/pe-review-activities/", { start, span });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "获取作品活动列表失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }

    const data = asRecord(extractData(res.data));
    const rawList = Array.isArray(data.data)
      ? data.data
      : Array.isArray(data.items)
        ? data.items
        : [];
    const nowSec = Math.floor(Date.now() / 1000);
    const thirtyDaysAgoSec = nowSec - 30 * 86400;
    const activities = rawList
      .map((entry) => parseSummary(entry, nowSec, thirtyDaysAgoSec))
      .filter((item): item is WorkActivitySummary => Boolean(item));
    const count = Math.trunc(readNumber(data, ["count"])) || activities.length;

    return json({ ok: true, activities, count, start, span });
  }

  if (action === "detail") {
    const activityId = (url.searchParams.get("activityId") || "").trim();
    if (!activityId || !isValidId(activityId)) {
      return json({ ok: false, error: "缺少有效的活动 ID" }, { status: 400 });
    }

    const detailRes = await mcDevGet(token, `activities/pe-review-activities/${activityId}/`);
    if (!detailRes.ok) {
      return json(
        { ok: false, error: detailRes.error || "获取活动详情失败" },
        { status: detailRes.status === 401 ? 401 : 502 },
      );
    }

    const data = asRecord(extractData(detailRes.data));
    const nowSec = Math.floor(Date.now() / 1000);
    const beginAt = Math.trunc(readNumber(data, ["begin_at"]));
    const endAt = Math.trunc(readNumber(data, ["end_at"]));
    const applyEndAt = Math.trunc(readNumber(data, ["apply_end_at"]) || endAt);
    const rawModules = Array.isArray(data.activity_modules) ? data.activity_modules : [];

    const modules: WorkActivityModule[] = await Promise.all(
      rawModules.map(async (rawMod): Promise<WorkActivityModule> => {
        const modRec = asRecord(rawMod);
        const moduleId = readString(modRec, ["module_id", "id"]);
        const moduleName = readString(modRec, ["module_name", "name"], `活动分区 #${moduleId}`);
        const moduleDescription = readString(modRec, ["module_description", "description"]);

        if (!moduleId) {
          return {
            moduleId: "",
            moduleName,
            moduleDescription,
            candidates: [],
            reviewingItems: [],
            acceptedItems: [],
            otherItems: [],
          };
        }

        const [candRes, itemsRes] = await Promise.all([
          mcDevGet(
            token,
            `activities/pe-review-activities/${activityId}/modules/${moduleId}/candidates/`,
          ),
          mcDevGet(
            token,
            `activities/pe-review-activities/${activityId}/modules/${moduleId}/items/`,
          ),
        ]);

        const candData = asRecord(extractData(candRes.data));
        const rawCandidates = Array.isArray(candData.items) ? candData.items : [];
        const candidates = rawCandidates
          .map(parseCandidate)
          .filter((v): v is WorkActivityCandidate => Boolean(v));

        const itemsData = asRecord(extractData(itemsRes.data));
        const rawSubmitted = Array.isArray(itemsData.items) ? itemsData.items : [];
        const submitted = rawSubmitted
          .map(parseSubmitted)
          .filter((v): v is WorkActivitySubmittedItem => Boolean(v));

        const reviewingItems = submitted.filter((s) => s.status === "reviewing");
        const acceptedItems = submitted.filter((s) => s.status === "accept");
        const otherItems = submitted.filter(
          (s) => s.status !== "reviewing" && s.status !== "accept",
        );

        return {
          moduleId,
          moduleName,
          moduleDescription,
          candidates,
          reviewingItems,
          acceptedItems,
          otherItems,
        };
      }),
    );

    const detail: WorkActivityDetail = {
      activityId,
      activityName: readString(data, ["activity_name", "name"], `活动 #${activityId}`),
      beginAt,
      endAt,
      applyEndAt,
      banner: readString(data, ["banner", "banner_url"]),
      activityDescription: readString(data, ["activity_description", "activity_instruction"]),
      deadline: endAt > 0 && endAt < nowSec,
      signEnd: applyEndAt > 0 && applyEndAt < nowSec,
      modules,
    };

    return json({ ok: true, detail });
  }

  return json({ ok: false, error: `不支持的查询动作：${action}` }, { status: 400 });
}

export async function POST(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  let body: Record<string, unknown>;
  try {
    body = asRecord(await request.json());
  } catch {
    return json({ ok: false, error: "请求体不是有效的 JSON" }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  if (action !== "join") {
    return json({ ok: false, error: `不支持的操作：${action}` }, { status: 400 });
  }

  const activityId = String(body.activityId || "").trim();
  const moduleId = String(body.moduleId || "").trim();
  if (!activityId || !isValidId(activityId) || !moduleId || !isValidId(moduleId)) {
    return json({ ok: false, error: "缺少有效的活动 ID 或分区 ID" }, { status: 400 });
  }

  const form = body.form as WorkActivityJoinInput | undefined;
  if (!form || !String(form.itemId || "").trim()) {
    return json({ ok: false, error: "请选择需要参加活动的作品" }, { status: 400 });
  }
  const plainIntro = String(form.applyIntro || "")
    .replace(/<[^>]*>/g, "")
    .trim();
  if (!plainIntro && !String(form.applyIntro || "").includes("<img")) {
    return json({ ok: false, error: "请填写作品介绍" }, { status: 400 });
  }

  const payload = buildWorkActivityJoinPayload(form);
  const res = await mcDevPost(
    token,
    `activities/pe-review-activities/${activityId}/modules/${moduleId}/join/`,
    payload,
  );
  if (!res.ok) {
    return json(
      { ok: false, error: res.error || "报名参加活动失败" },
      { status: res.status === 401 ? 401 : 400 },
    );
  }

  return json({ ok: true });
}
