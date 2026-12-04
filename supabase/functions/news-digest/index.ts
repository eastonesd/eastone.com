// ============================================================
// news-digest：財經日報頭條的 AI 重點摘要（主人 115/12/04）
// 問題：直接抓 Google 新聞前 5 則，常常 5 則都在講同一件事，標題又多半是聳動的釣魚標題。
// 做法：抓中央社、經濟日報、Yahoo 股市、自由財經的官方 RSS（標題＋導言，約 60～80 則）→ Claude 把同一事件的報導合併，
//       挑出 5 個「不同主題」、對家族資產最有影響的事件，改寫成中性標題＋一句重點。
//   GET  ：回傳最新一份摘要（網頁與每日截圖使用；公開，只含新聞摘要，不含任何客戶資料）
//   POST ：重新產生（排程每天 07:55、12:55、18:55 台北時間；須帶 x-cron-token）
// 不用 Google 新聞 RSS：它限個人非商業使用，而且會擋雲端主機（503）。
// 原則：只寫標題與導言看得出來的事實，不加推測、不給任何買賣建議或個股推薦（避免投顧爭議）。
// Secrets：ANTHROPIC_API_KEY；模型可用 NEWS_MODEL 覆寫
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const FEEDS = [
  { url: "https://feeds.feedburner.com/rsscna/finance", source: "中央社" },
  { url: "https://money.udn.com/rssfeed/news/1001/5588?ch=money", source: "經濟日報" },
  { url: "https://money.udn.com/rssfeed/news/1001/5590?ch=money", source: "經濟日報" },
  { url: "https://tw.stock.yahoo.com/rss?category=tw-market", source: "Yahoo股市" },
  { url: "https://tw.stock.yahoo.com/rss?category=intl-markets", source: "Yahoo股市" },
  { url: "https://news.ltn.com.tw/rss/business.xml", source: "自由財經" },
];
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "GET, OPTIONS" };
const json = (o: unknown, s = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json", ...extra } });

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}

type Item = { title: string; source: string; link: string; ts: number; lead: string };
const decode = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const tag = (x: string, t: string) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return m ? decode(m[1]) : ""; };

const fetchLog: string[] = [];
const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").replace(/…+$/, "").trim();
async function fetchRss(f: { url: string; source: string }): Promise<Item[]> {
  try {
    const r = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0 (EastoneDigest)" } });
    const xml = await r.text();
    fetchLog.push(`${f.source}:${r.status}`);
    if (!r.ok) return [];
    const since = Date.now() - 30 * 3600_000;
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 25).map((m) => {
      const x = m[1];
      return { title: strip(tag(x, "title")), source: f.source, link: tag(x, "link"), ts: Date.parse(tag(x, "pubDate")) || 0,
        lead: strip(tag(x, "description")).slice(0, 110) };
    }).filter((i) => i.title && /^https:\/\//.test(i.link) && i.ts > since);
  } catch (e) { fetchLog.push(`${f.source}:ERR`); return []; }
}

const PROMPT = (list: string) => `你是東石家族辦公室的財經編輯。下面是過去一天的財經新聞（編號｜來源｜標題｜導言）。
很多則其實在講同一件事，標題也常常誇大或釣魚。請：
1. 把講同一件事的報導歸成一組；
2. 從中挑出 5 組「主題彼此不同」、對一般家庭的資產（利率、匯率、股市大盤、房市、稅制、保險、退休）影響最大的事件；
3. 每組改寫成：
   - title：中性、具體的標題，最多 18 個中文字，不用驚嘆號、不用問句、不要「狂」「暴」「慘」這類聳動字；
   - summary：一句重點，最多 34 個中文字，只寫標題與導言裡有的事實（誰、做了什麼、數字），不要推測原因或後續；
   - ids：屬於這組的新聞編號（至少 1 個，最重要的放第一個）。
嚴格規定：不得出現任何買進、賣出、加碼、減碼、推薦個股、目標價或「可以留意某檔股票」之類的建議；
個股新聞只有在影響大盤或整個產業時才選，而且只描述事實；名人八卦、緋聞、社會新聞與分析師喊盤一律不選。使用台灣慣用的繁體中文。
只輸出 JSON，格式：{"items":[{"title":"","summary":"","ids":[0]}]}，不要其他文字。

${list}`;

async function build() {
  const all: Item[] = (await Promise.all(FEEDS.map(fetchRss))).flat();
  const seen = new Set<string>();
  const uniq = all.filter((i) => { const k = i.title.replace(/\s/g, ""); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.ts - a.ts).slice(0, 90);
  if (uniq.length < 5) throw new Error(`新聞太少（${uniq.length} 則）${fetchLog.join(" ")}`);

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("沒有 ANTHROPIC_API_KEY");
  const model = Deno.env.get("NEWS_MODEL") || "claude-sonnet-5-5";
  const list = uniq.map((i, n) => `${n}｜${i.source}｜${i.title}｜${i.lead}`).join("\n");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: "user", content: PROMPT(list) }] }),
  });
  if (!r.ok) throw new Error(`Claude ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const resp = await r.json();
  const text = (resp.content ?? []).filter((c: { type?: string }) => c.type === "text").map((c: { text?: string }) => c.text ?? "").join("");
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`Claude 沒有回傳 JSON（stop=${resp.stop_reason}）：${text.slice(0, 300)}`);
  const raw = JSON.parse(m[0]).items ?? [];

  const BANNED = /買進|賣出|加碼|減碼|推薦|目標價|進場|出場|抄底|逢低/;
  const items = raw.map((x: { title?: string; summary?: string; ids?: number[] }) => {
    const ids = (x.ids ?? []).filter((n) => Number.isInteger(n) && uniq[n]);
    const srcs = ids.map((n) => uniq[n]);
    return {
      title: String(x.title ?? "").trim().slice(0, 24),
      summary: String(x.summary ?? "").trim().slice(0, 60),
      link: srcs[0]?.link ?? "",
      sources: [...new Set(srcs.map((s) => s.source).filter(Boolean))].slice(0, 4),
      count: srcs.length,
    };
  }).filter((x: { title: string; summary: string; link: string }) => x.title && x.summary && x.link && !BANNED.test(x.title + x.summary)).slice(0, 5);
  if (items.length < 3) throw new Error(`可用的摘要太少（${items.length} 則）`);
  return { items, source_count: uniq.length, model };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = adminClient();
  if (req.method === "GET") {
    const { data } = await db.from("news_digest").select("created_at, items").order("id", { ascending: false }).limit(1).maybeSingle();
    if (!data) return json({ items: [] }, 404);
    return json(data, 200, { "Cache-Control": "public, max-age=300" });
  }
  if (req.method !== "POST") return json({ error: "不支援" }, 405);
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  try {
    const d = await build();
    const { error } = await db.from("news_digest").insert(d);
    if (error) throw error;
    // 只留最近 60 份
    await db.rpc("news_digest_trim").then(() => {}, () => {});
    return json({ ok: true, ...d });
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message ?? e) }, 500);
  }
});
