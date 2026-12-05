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
  formatShanghaiDateTime,
  type MailCategoryCounts,
  type MailDetailData,
  type MailListData,
  type MailListItem,
} from "../../../../lib/mcdev-mailbox-types";

export const dynamic = "force-dynamic";

function parseCategoryCounts(value: unknown): MailCategoryCounts {
  const rec = asRecord(value);
  return {
    system_notice: readNumber(rec, ["system_notice"]),
    important_notice: readNumber(rec, ["important_notice"]),
    review_notice: readNumber(rec, ["review_notice"]),
    issue_feedback: readNumber(rec, ["issue_feedback"]),
    notify: readNumber(rec, ["notify"]),
  };
}

function parseMailList(raw: unknown): MailListData {
  const data = asRecord(extractData(raw));
  const rawItems = Array.isArray(data.mail) ? data.mail : [];
  const items: MailListItem[] = rawItems.map((entry) => {
    const rec = asRecord(entry);
    return {
      id: readString(rec, ["_id", "id"]),
      title: readString(rec, ["title"], "（无标题邮件）"),
      time: formatShanghaiDateTime(readString(rec, ["time", "create_time"])),
      mailType: readString(rec, ["mail_type", "mailType"]),
      haveRead: Boolean(rec.have_read ?? rec.haveRead),
    };
  });

  return {
    items,
    count: readNumber(data, ["count"]),
    readCount: readNumber(data, ["read_count"]),
    unreadCount: readNumber(data, ["unread_count"]),
    mailCounts: parseCategoryCounts(data.mail_counts),
    unreadMailCounts: parseCategoryCounts(data.unread_mail_counts),
  };
}

function parseMailDetail(mailId: string, raw: unknown): MailDetailData {
  const data = asRecord(extractData(raw));
  const extraRaw = data.extra_list;
  const extraList = Array.isArray(extraRaw)
    ? extraRaw.map((v) => String(v ?? "").trim()).filter(Boolean)
    : [];
  return {
    id: mailId,
    sender: readString(data, ["sender"], "网易我的世界开发者平台"),
    detail: readString(data, ["detail", "content"]),
    extraList,
  };
}

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const url = new URL(request.url);
  const action = (url.searchParams.get("action") || "list").trim();

  if (action === "unread") {
    const res = await mcDevGet(token, "mailbox/unread/count");
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "获取未读邮件数失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }
    const data = asRecord(extractData(res.data));
    return json({ ok: true, count: readNumber(data, ["count"]) });
  }

  if (action === "detail") {
    const mailId = (url.searchParams.get("mailId") || "").trim();
    if (!mailId) return json({ ok: false, error: "缺少 mailId 参数" }, { status: 400 });
    const res = await mcDevGet(token, `mailbox/${encodeURIComponent(mailId)}`);
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "读取邮件正文失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }
    return json({ ok: true, detail: parseMailDetail(mailId, res.data) });
  }

  // Default: paginated mail list
  const start = Math.max(0, Number.parseInt(url.searchParams.get("start") || "0", 10) || 0);
  const span = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get("span") || "20", 10) || 20));
  const initLoad = url.searchParams.get("initLoad") !== "false";
  const mailType = (url.searchParams.get("mail_type") || "").trim();
  const title = (url.searchParams.get("title") || "").trim();
  const haveReadParam = url.searchParams.get("have_read");

  const query: Record<string, string | number | boolean | undefined> = {
    start,
    span,
    initLoad,
  };
  if (mailType) query.mail_type = mailType;
  if (title) query.title = title;
  if (haveReadParam === "true") query.have_read = true;
  if (haveReadParam === "false") query.have_read = false;

  const res = await mcDevGet(token, "mailbox/", query);
  if (!res.ok) {
    return json(
      { ok: false, error: res.error || "获取邮件列表失败" },
      { status: res.status === 401 ? 401 : 502 },
    );
  }

  return json({ ok: true, list: parseMailList(res.data) });
}

export async function POST(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  let body: {
    action?: "read" | "read_all" | "delete";
    mailIds?: string[];
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ ok: false, error: "请求体格式无效" }, { status: 400 });
  }

  const action = body.action;
  const mailIds = Array.isArray(body.mailIds)
    ? body.mailIds.map((id) => String(id || "").trim()).filter(Boolean)
    : [];

  if (action === "read_all") {
    const res = await mcDevPost(token, "mailbox/read_mail/", {
      mail_id_list: [],
      read_all: true,
    });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "全部标记已读失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }
    return json({ ok: true });
  }

  if (action === "read") {
    if (!mailIds.length) return json({ ok: false, error: "缺少邮件 ID" }, { status: 400 });
    const res = await mcDevPost(token, "mailbox/read_mail/", {
      mail_id_list: mailIds,
      read_all: false,
    });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "标记已读失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }
    return json({ ok: true });
  }

  if (action === "delete") {
    if (!mailIds.length) return json({ ok: false, error: "请选择要删除的邮件" }, { status: 400 });
    const res = await mcDevPost(token, "mailbox/delete_many/", {
      mail_id_list: mailIds,
    });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "删除邮件失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }
    return json({ ok: true, deletedCount: mailIds.length });
  }

  return json({ ok: false, error: "不支持的操作类型" }, { status: 400 });
}
