// ============================================================
// 資產負債模組：自動匯率（臺灣銀行牌告，即期買入與即期賣出的中價）
// 口徑：1 單位外幣 = rate 台幣；只做報表估值參考，不代表實際換匯成交價
// 呼叫者：資料庫排程（x-cron-token）或已登入使用者（頁面「更新匯率」）
// 同一天 30 分鐘內重複呼叫直接回傳現有資料，不重抓
// 只寫入公開匯率（owner = null），不含任何客戶資料
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const SOURCE = "臺灣銀行牌告即期中價";
const CSV_URL = "https://rate.bot.com.tw/xrt/flcsv/0/day";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}

// CSV 每列：幣別, 本行買入, 現金, 即期, 遠期…, 本行賣出, 現金, 即期, 遠期…
export function parseBotCsv(text: string) {
  const out: { currency: string; rate: number; buy: number; sell: number }[] = [];
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/).slice(1)) {
    const c = line.split(",").map((x) => x.trim());
    if (!/^[A-Z]{3}$/.test(c[0] || "")) continue;
    const sellIdx = c.indexOf("本行賣出");
    if (sellIdx < 0) continue;
    const buy = Number(c[3]), sell = Number(c[sellIdx + 2]);
    if (!(buy > 0) || !(sell > 0)) continue; // 沒有即期報價的幣別（例如只有現金）跳過，不用 0 充數
    out.push({ currency: c[0], rate: Math.round(((buy + sell) / 2) * 1e6) / 1e6, buy, sell });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = adminClient();
  const cron = req.headers.get("x-cron-token");
  if (cron !== null) {
    const { data: ok } = await db.rpc("check_reminder_token", { t: cron });
    if (!ok) return json({ error: "unauthorized" }, 401);
  } else {
    const { data: u } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
    if (!u?.user) return json({ error: "請先登入" }, 401);
  }

  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const { data: recent } = await db.from("fin_fx_quotes").select("fetched_at").is("owner", null)
    .eq("quote_date", today).eq("source", SOURCE).order("fetched_at", { ascending: false }).limit(1);
  if (recent?.length && Date.now() - new Date(recent[0].fetched_at).getTime() < 30 * 60_000) {
    return json({ ok: true, cached: true, date: today, fetched_at: recent[0].fetched_at });
  }

  let rows;
  try {
    const res = await fetch(CSV_URL, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`臺灣銀行回應 ${res.status}`);
    rows = parseBotCsv(await res.text());
    if (!rows.length) throw new Error("讀不到任何匯率（格式可能改變）");
  } catch (e) {
    // 失敗時不動既有資料，頁面會繼續用最後一次成功的匯率並標示日期
    return json({ ok: false, error: String((e as Error).message ?? e) }, 502);
  }
  const now = new Date().toISOString();
  await db.from("fin_fx_quotes").delete().is("owner", null).eq("quote_date", today).eq("source", SOURCE);
  const { error } = await db.from("fin_fx_quotes").insert(rows.map((r) => ({
    owner: null, currency: r.currency, quote_date: today, rate: r.rate, basis: "mid", source: SOURCE, is_manual: false, fetched_at: now,
  })));
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true, date: today, fetched_at: now, count: rows.length, rates: rows });
});
