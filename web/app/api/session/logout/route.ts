import { clearSessionCookie, json } from "../../mcdev/_lib";

export async function POST(request: Request) {
  return json(
    { ok: true },
    {
      headers: {
        "Set-Cookie": clearSessionCookie(new URL(request.url).protocol === "https:"),
      },
    },
  );
}
