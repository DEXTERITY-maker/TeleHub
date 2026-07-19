// Netlify Function: TeleHub Telegram proxy.
// Обходит браузерный CORS, пересылая вызовы Bot API server-side.
// Роутинг задаётся в netlify.toml: /api/* -> /.netlify/functions/tg/:splat
export async function handler(event) {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json",
  };
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers, body: "" };
  }

  // event.path = "/.netlify/functions/tg[/<method>]"
  const p = (event.path || "").replace(/^\/\.netlify\/functions\/tg/, "");
  const method = p.replace(/^\//, "") || "connect";

  let data = {};
  try { data = event.body ? JSON.parse(event.body) : {}; } catch { data = {}; }

  const token = data.token || "";
  if (!token) {
    return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: "token required" }) };
  }

  const tgMethod = method === "connect" ? "getMe" : method;
  const params = Object.fromEntries(
    Object.entries(data).filter(([k]) => k !== "token")
  );

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${tgMethod}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    const txt = await res.text();
    return { statusCode: res.status, headers, body: txt };
  } catch (e) {
    return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: String(e) }) };
  }
}
