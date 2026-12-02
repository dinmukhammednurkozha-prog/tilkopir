// Тілкөпір API: GitHub Pages сайтынан келген сұрауды Gemini-ге жібереді.
// Кілт тек Render-дегі GEMINI_API_KEY айнымалысында сақталады, сайттың кодында көрінбейді.
const http = require("http");

const KEY = process.env.GEMINI_API_KEY;
const MODELS = (process.env.GEMINI_MODELS || "gemini-flash-latest,gemini-flash-lite-latest").split(",").map(s => s.trim()).filter(Boolean);
const ORIGINS = (process.env.ALLOWED_ORIGINS || "https://dinmukhammednurkozha-prog.github.io").split(",").map(s => s.trim());
const PER_MINUTE = +(process.env.PER_MINUTE || 20);

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > PER_MINUTE;
}

async function gemini(messages) {
  const contents = messages.slice(-20).map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content || "").slice(0, 20000) }],
  }));
  let last = null;
  for (const model of MODELS) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": KEY },
      body: JSON.stringify({ contents, generationConfig: { maxOutputTokens: 8192, temperature: 0.3 } }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
    last = { status: r.status, msg: j.error?.message };
    if (![404, 429, 500, 503].includes(r.status)) break; // try the next model only for these
  }
  const e = new Error(last?.msg || "upstream error");
  e.status = last?.status === 429 ? 429 : 502;
  throw e;
}

http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const cors = {
    "access-control-allow-origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "vary": "origin",
  };
  const send = (code, body) => {
    res.writeHead(code, { ...cors, "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  if (req.method === "GET") return send(200, { ok: true, key: !!KEY });
  if (req.method !== "POST" || req.url !== "/chat") return send(404, { error: "not found" });
  if (origin && !ORIGINS.includes(origin)) return send(403, { error: "origin not allowed" });

  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  if (limited(ip)) return send(429, { error: "too many requests" });

  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 200000) return send(413, { error: "too large" });
  }
  try {
    const { messages } = JSON.parse(body || "{}");
    if (!Array.isArray(messages) || !messages.length) return send(400, { error: "messages required" });
    if (!KEY) return send(500, { error: "GEMINI_API_KEY is not set" });
    send(200, { text: await gemini(messages) });
  } catch (e) {
    send(e.status || 500, { error: e.message });
  }
}).listen(process.env.PORT || 10000, () => console.log("tilkopir api ready"));
