import {
  NETEASE_USER_COOKIE,
  mcDevGet,
  extractData,
} from "./_lib";
import { computeVdf, randomTid, rsaPkcs1EncryptBase64, sm4Encrypt } from "./_crypto";

const NETEASE_LOGIN_LINK = "https://dl.reg.163.com/";
const NETEASE_TOP_URL = "https://mcdev.webapp.163.com/#/login/";
const PD = "x19_developer";
const PKID = "kBSLIYY";
const PKHT = "mcdev.webapp.163.com";
const CHANNEL = 0;
const SM4_KEY = "BC60B8B9E4FFEFFA219E5AD77F11F9E2";
const RSA_KEY =
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC5gsH+AA4XWONB5TDcUd+xCz7ejOFHZKlcZDx+pF1i7Gsvi1vjyJoQhRtRSn950x498VUkx7rUxg1/ScBVfrRxQOZ8xFBye3pjAzfb22+RCuYApSVpJ3OO3KsEuKExftz9oFBv3ejxPlYc5yq7YiBO8XlTnQN0Sa4R4qhPO3I2MQIDAQAB";

type LoginResponse = Record<string, unknown> & {
  ret?: number | string;
  msg?: string;
  message?: string;
};

type PvInfo = {
  sid: string;
  hashFunc: string;
  needCheck: boolean;
  args: {
    mod: string;
    t: number;
    puzzle: string;
    x: string;
  };
  maxTime: number;
  minTime: number;
};

class CookieJar {
  private readonly cookies = new Map<string, string>();

  addSetCookieHeaders(headers: Headers) {
    const getSetCookie = (
      headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie;
    const setCookieHeaders =
      typeof getSetCookie === "function"
        ? getSetCookie.call(headers)
        : splitSetCookieHeader(headers.get("set-cookie"));

    for (const header of setCookieHeaders) {
      const cookie = header.split(";")[0] ?? "";
      const separator = cookie.indexOf("=");
      if (separator === -1) continue;

      const key = cookie.slice(0, separator).trim();
      const value = cookie.slice(separator + 1).trim();
      if (!key) continue;
      if (value) this.cookies.set(key, value);
      else this.cookies.delete(key);
    }
  }

  header() {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
  }

  get(key: string) {
    return this.cookies.get(key) ?? "";
  }

  keys() {
    return [...this.cookies.keys()];
  }
}

export async function loginWithPassword(email: string, password: string) {
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await loginWithPasswordOnce(email, password);
    } catch (error) {
      lastError = error;
      if (!isRetryablePasswordLoginError(error)) break;
    }
  }

  throw normalizePasswordLoginError(lastError);
}

async function loginWithPasswordOnce(email: string, password: string) {
  const jar = new CookieJar();

  await loginPost(
    jar,
    "dl/zj/mail/ini",
    {
      pd: PD,
      pkid: PKID,
      pkht: PKHT,
      channel: CHANNEL,
      topURL: "",
      rtid: randomTid(),
    },
    "init",
  );

  const power = await loginPost(
    jar,
    "dl/zj/mail/powGetP",
    {
      pkid: PKID,
      pd: PD,
      un: email,
      channel: CHANNEL,
      topURL: NETEASE_TOP_URL,
      rtid: randomTid(),
    },
    "getPower",
  );
  const pvInfo = (power.pVInfo ?? power.pvInfo) as PvInfo | undefined;
  if (!pvInfo?.args?.mod || !pvInfo.args.x) {
    throw new Error(readMessage(power) || "登录接口没有返回 VDF 参数");
  }

  const pvParam = computeVdf(pvInfo);
  const ticket = await loginPost(
    jar,
    "dl/zj/mail/gt",
    {
      un: email,
      pd: PD,
      pkid: PKID,
      channel: CHANNEL,
      topURL: NETEASE_TOP_URL,
      rtid: randomTid(),
    },
    "getTicket",
  );
  const tk = typeof ticket.tk === "string" ? ticket.tk : "";
  if (!tk) throw new Error(readMessage(ticket) || "登录接口没有返回 ticket");

  const encryptedPassword = rsaPkcs1EncryptBase64(password, RSA_KEY);
  await loginPost(
    jar,
    "dl/zj/mail/l",
    {
      un: email,
      pw: encryptedPassword,
      pd: PD,
      l: 0,
      d: 10,
      t: Date.now(),
      tk,
      pwdKeyUp: 1,
      pkid: PKID,
      domains: "",
      pvParam,
      channel: CHANNEL,
      topURL: NETEASE_TOP_URL,
      rtid: randomTid(),
    },
    "safeLogin",
  );

  const token = jar.get(NETEASE_USER_COOKIE);
  if (!token) {
    throw new Error("登录接口未返回 NTES_SESS，可能需要验证码或账号安全验证");
  }

  const cookieHeader = jar.header() || `${NETEASE_USER_COOKIE}=${token}`;
  const userResult = await mcDevGet(cookieHeader, "users/me");
  if (!userResult.ok) {
    throw new Error(userResult.error ?? "登录态校验失败，请确认账号有开发者后台权限");
  }

  return {
    token: cookieHeader,
    user: extractData(userResult.data),
  };
}

async function loginPost(
  jar: CookieJar,
  path: string,
  payload: Record<string, unknown>,
  step: string,
) {
  const url = new URL(path, NETEASE_LOGIN_LINK);
  const cookie = jar.header();
  const body = JSON.stringify({
    encParams: sm4Encrypt(JSON.stringify(payload), SM4_KEY),
  });

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "Content-Type": "application/json",
      Origin: "https://mcdev.webapp.163.com",
      Referer: NETEASE_TOP_URL,
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body,
  });
  jar.addSetCookieHeaders(response.headers);

  const data = (await parseJson(response)) as LoginResponse;
  if (!response.ok) {
    throw new Error(
      readMessage(data) || `网易登录接口 ${step} 请求失败：HTTP ${response.status}`,
    );
  }

  const ret = String(data.ret ?? "");
  if (ret !== "200" && ret !== "201" && ret.toLowerCase() !== "ok") {
    const message = readMessage(data);
    if (step === "safeLogin") {
      console.warn("NetEase safeLogin failed", {
        ret,
        message,
        cookieKeys: jar.keys(),
      });
    }
    throw new Error(
      `网易登录接口 ${step} 返回：${ret || "未知错误"}${message ? `，${message}` : ""}`,
    );
  }

  return data;
}

async function parseJson(response: Response) {
  const text = await response.text();
  if (!text) return {};

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { ret: response.status, msg: text };
  }
}

function readMessage(data: LoginResponse) {
  const message = data.msg ?? data.message ?? data.error;
  return typeof message === "string" ? message : "";
}

function isRetryablePasswordLoginError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /safeLogin 返回：806|登录接口未返回 NTES_SESS/.test(message);
}

function normalizePasswordLoginError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/safeLogin 返回：806/.test(message)) {
    return new Error(
      "网易登录接口 safeLogin 返回：806。账号密码流程已按 MCDevManager 源码参数重试 3 次，仍被网易安全校验拦截；这通常不是密码错误，请改用 NTES_SESS 或完整 Cookie 登录。",
    );
  }
  if (/登录接口未返回 NTES_SESS/.test(message)) {
    return new Error(
      "登录接口未返回 NTES_SESS。网易可能要求验证码或安全验证，请改用完整 Cookie 登录。",
    );
  }
  return error instanceof Error ? error : new Error("账号密码登录失败");
}

function splitSetCookieHeader(header: string | null) {
  if (!header) return [];

  const result: string[] = [];
  let start = 0;
  for (let index = 0; index < header.length; index += 1) {
    if (header[index] !== ",") continue;

    const rest = header.slice(index + 1);
    if (/^\s*[^=;,\s]+=/.test(rest)) {
      result.push(header.slice(start, index).trim());
      start = index + 1;
    }
  }
  result.push(header.slice(start).trim());
  return result.filter(Boolean);
}
