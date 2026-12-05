import {
  getItems,
  getSessionToken,
  getSettlementPeriod,
  json,
  mcDevGet,
  mcDevGetPaged,
  unauthorized,
} from "../_lib";

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const requestUrl = new URL(request.url);
  const scope = requestUrl.searchParams.get("scope");
  const communityStartDate =
    normalizeDateParam(requestUrl.searchParams.get("communityStartDate")) ?? getShanghaiToday();
  const communityEndDate =
    normalizeDateParam(requestUrl.searchParams.get("communityEndDate")) ?? communityStartDate;

  if (scope === "core") {
    const [
      user,
      overview,
      resourcesPe,
      resourcesPc,
      mailbox,
      levelInfo,
    ] = await Promise.all([
      mcDevGet(token, "users/me"),
      mcDevGet(token, "data_analysis/overview"),
      mcDevGetPaged(token, "items/categories/pe", {}, 1200),
      mcDevGetPaged(token, "items/categories/pc", {}, 1200),
      mcDevGet(token, "mailbox/unread/count"),
      mcDevGet(token, "new_level"),
    ]);

    if (!user.ok) {
      return json(
        {
          ok: false,
          error: user.error ?? "登录态已过期，请重新登录",
        },
        { status: 401 },
      );
    }

    return json({
      ok: true,
      scope: "core",
      settlement: getSettlementPeriod(),
      endpoints: {
        user,
        overview,
        resourcesPe,
        resourcesPc,
        mailbox,
        levelInfo,
      },
    });
  }

  if (scope === "community") {
    const startedAt = Date.now();
    let userMs = 0;
    let commentsMs = 0;
    let feedbackMs = 0;
    let mailboxMs = 0;
    const [user, comments, feedback, mailbox] = await Promise.all([
      mcDevGet(token, "users/me", {}, { timeoutMs: 10_000 }).then((r) => {
        userMs = Date.now() - startedAt;
        return r;
      }),
      getComments(token, communityStartDate, communityEndDate).then((r) => {
        commentsMs = Date.now() - startedAt;
        return r;
      }),
      getFeedback(token, communityStartDate, communityEndDate).then((r) => {
        feedbackMs = Date.now() - startedAt;
        return r;
      }),
      mcDevGet(token, "mailbox/unread/count", {}, { timeoutMs: 10_000 }).then((r) => {
        mailboxMs = Date.now() - startedAt;
        return r;
      }),
    ]);

    console.info(
      "[mcdev community]",
      JSON.stringify({
        startDate: communityStartDate,
        endDate: communityEndDate,
        totalMs: Date.now() - startedAt,
        userMs,
        commentsMs,
        commentsOk: comments.ok,
        commentsStatus: comments.status,
        commentsCount: getItems(comments).length,
        feedbackMs,
        feedbackOk: feedback.ok,
        feedbackStatus: feedback.status,
        feedbackCount: getItems(feedback).length,
        mailboxMs,
      }),
    );

    if (!user.ok) {
      return json(
        {
          ok: false,
          error: user.error ?? "登录态已过期，请重新登录",
        },
        { status: 401 },
      );
    }

    return json({
      ok: true,
      scope: "community",
      settlement: getSettlementPeriod(),
      communityRange: {
        start: communityStartDate,
        end: communityEndDate,
      },
      endpoints: {
        user,
        comments,
        feedback,
        mailbox,
      },
    });
  }

  const [
    user,
    overview,
    resourcesPe,
    resourcesPc,
    incomePe,
    incomePc,
    comments,
    feedback,
    mailbox,
    levelInfo,
  ] = await Promise.all([
    mcDevGet(token, "users/me"),
    mcDevGet(token, "data_analysis/overview"),
    mcDevGetPaged(token, "items/categories/pe", {}, 1200),
    mcDevGetPaged(token, "items/categories/pc", {}, 1200),
    mcDevGet(token, "incomes", { platform: "pe", start: 0, span: 100 }),
    mcDevGet(token, "incomes", { platform: "pc", start: 0, span: 100 }),
    getComments(token, communityStartDate, communityEndDate),
    getFeedback(token, communityStartDate, communityEndDate),
    mcDevGet(token, "mailbox/unread/count"),
    mcDevGet(token, "new_level"),
  ]);

  if (!user.ok) {
    return json(
      {
        ok: false,
        error: user.error ?? "登录态已过期，请重新登录",
      },
      { status: 401 },
    );
  }

  return json({
    ok: true,
    settlement: getSettlementPeriod(),
    communityRange: {
      start: communityStartDate,
      end: communityEndDate,
    },
    endpoints: {
      user,
      overview,
      resourcesPe,
      resourcesPc,
      incomePe,
      incomePc,
      comments,
      feedback,
      mailbox,
      levelInfo,
    },
  });
}

function normalizeDateParam(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

async function getComments(token: string, startDate: string, endDate: string) {
  const dated = await mcDevGetPaged(
    token,
    "items/comment/pe/",
    {
      start_date: startDate,
      end_date: endDate,
    },
    300,
    { stopBeforeDate: startDate, maxPages: 4, timeoutMs: 12_000 },
  );

  if (dated.ok && getItems(dated).length > 0) return dated;

  const fallback = await mcDevGetPaged(
    token,
    "items/comment/pe/",
    {},
    100,
    { stopBeforeDate: startDate, maxPages: 1, timeoutMs: 12_000, noRetry: true },
  );
  if (fallback.ok) return fallback;
  return dated;
}

async function getFeedback(token: string, startDate: string, endDate: string) {
  const dated = await mcDevGetPaged(
    token,
    "items/feedback/pe/",
    {
      start_date: startDate,
      end_date: endDate,
      sort: "create_time",
      order: "DESC",
    },
    300,
    { stopBeforeDate: startDate, maxPages: 4, timeoutMs: 12_000 },
  );

  if (dated.ok && getItems(dated).length > 0) return dated;

  const fallback = await mcDevGetPaged(
    token,
    "items/feedback/pe/",
    { sort: "create_time", order: "DESC" },
    100,
    { stopBeforeDate: startDate, maxPages: 1, timeoutMs: 12_000, noRetry: true },
  );
  if (fallback.ok) return fallback;
  return dated.ok ? dated : fallback;
}

function getShanghaiToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
