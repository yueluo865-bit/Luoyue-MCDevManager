import {
  asRecord,
  getSessionToken,
  json,
  mcDevPut,
  readString,
  unauthorized,
} from "../_lib";

export async function POST(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const body = asRecord(await request.json().catch(() => null));
  const type = readString(body, ["type"]);
  const id = readString(body, ["id"]);
  const content = readString(body, ["content"]);

  if ((type !== "comment" && type !== "feedback") || !id || !content.trim()) {
    return json({ ok: false, error: "回复类型、ID 或内容不完整" }, { status: 400 });
  }

  const path =
    type === "comment"
      ? `items/comment/pe/${encodeURIComponent(id)}/reply`
      : `items/feedback/pe/${encodeURIComponent(id)}/reply`;
  const result = await mcDevPut(token, path, { content });

  if (!result.ok) {
    return json(
      {
        ok: false,
        error: result.error ?? "回复失败",
      },
      { status: result.status === 401 ? 401 : 502 },
    );
  }

  return json({ ok: true, result });
}
