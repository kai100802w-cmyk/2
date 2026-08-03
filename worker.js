/* Cloudflare Worker — 中継サーバー
   ここに一度だけキーを置けば、アプリ側にはキーを入れなくても手書き読み取りが動く。
   無料枠(1日10万リクエスト)で足ります。
   置き方は README の「中継サーバーを立てる」を参照。 */

const MODELS = ["gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3.6-flash"];

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "POST") return new Response("POST only", { status: 405, headers: cors });
    if (!env.GEMINI_KEY) return json({ error: "サーバーにキーが設定されていません" }, 500, cors);

    let body;
    try { body = await request.json(); } catch (_) { return json({ error: "形式が不正です" }, 400, cors); }
    if (!body?.contents) return json({ error: "contents がありません" }, 400, cors);

    let last = "";
    for (const m of MODELS) {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`,
        { method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
          body: JSON.stringify(body) }
      );
      const data = await r.json().catch(() => ({}));
      if (r.ok) return json(data, 200, cors);
      last = data?.error?.message || `HTTP ${r.status}`;
      if (r.status !== 404 && !/not found|not supported/i.test(last)) return json({ error: last }, r.status, cors);
    }
    return json({ error: last || "使えるモデルがありません" }, 502, cors);
  },
};

const json = (o, s, h) => new Response(JSON.stringify(o), { status: s, headers: { ...h, "Content-Type": "application/json" } });
