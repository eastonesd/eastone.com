// ============================================================
// 資產負債模組：台股行情（可替換的供應商介面）
// body: { items: [{ market: "TWSE"|"TPEX", symbol: "2330" }], realtime?: true }
// 只收商品代號，不收任何客戶資料、持有數量或金額
// realtime=true：先查證交所「基本市況報導」盤中最新成交價（上市、上櫃皆可，約數秒延遲），
//               查不到再用每日收盤價
// 每日收盤價：上市＝證交所 OpenAPI、上櫃＝櫃買中心 OpenAPI
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });
function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}

type Quote = { symbol: string; price: number; date: string; time?: string; currency: string; source: string; quote_type: string };
const cache = new Map<string, { at: number; map: Map<string, Quote> }>();

function toIso(d: string): string {
  const s = String(d || "").replace(/\D/g, "");
  if (s.length === 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
  if (s.length === 7) return `${Number(s.slice(0, 3)) + 1911}-${s.slice(3, 5)}-${s.slice(5)}`;
  return "";
}
const num = (x: unknown) => { const n = Number(String(x ?? "").replace(/,/g, "")); return n > 0 ? n : NaN; };

const PROVIDERS: Record<string, () => Promise<Map<string, Quote>>> = {
  async TWSE() {
    const res = await fetch("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`證交所回應 ${res.status}`);
    const m = new Map<string, Quote>();
    for (const r of await res.json()) {
      const price = num(r.ClosingPrice), date = toIso(r.Date);
      if (r.Code && price && date) m.set(String(r.Code).toUpperCase(), { symbol: r.Code, price, date, currency: "TWD", source: "臺灣證交所收盤價", quote_type: "close" });
    }
    return m;
  },
  async TPEX() {
    const res = await fetch("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes", { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`櫃買中心回應 ${res.status}`);
    const m = new Map<string, Quote>();
    for (const r of await res.json()) {
      const code = r.SecuritiesCompanyCode, price = num(r.Close), date = toIso(r.Date);
      if (code && price && date) m.set(String(code).toUpperCase(), { symbol: code, price, date, currency: "TWD", source: "櫃買中心收盤價", quote_type: "close" });
    }
    return m;
  },
};
async function marketMap(market: string) {
  const hit = cache.get(market);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.map;
  const map = await PROVIDERS[market]();
  cache.set(market, { at: Date.now(), map });
  return map;
}

// 證交所基本市況報導（上市 tse_、上櫃 otc_）：z＝最新成交價，y＝昨收，d＝日期，t＝時間
async function realtime(items: { market: string; symbol: string }[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  const keys = items.map((i) => `${i.market === "TPEX" ? "otc" : "tse"}_${i.symbol.toLowerCase()}.tw`);
  for (let k = 0; k < keys.length; k += 40) {
    const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?json=1&delay=0&ex_ch=${keys.slice(k, k + 40).join("|")}&_=${Date.now()}`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://mis.twse.com.tw/stock/index.jsp" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`基本市況報導回應 ${res.status}`);
    const body = await res.json();
    for (const r of body.msgArray ?? []) {
      const last = num(r.z);
      // 盤中尚未成交（z = "-"）時，用最佳買賣價中間值太不穩，改用昨收並標示
      const price = last || num(r.y);
      const date = toIso(r.d);
      if (!price || !date) continue;
      const time = String(r.t || "").slice(0, 5);
      out.set(String(r.c).toUpperCase(), {
        symbol: r.c, price, date, time, currency: "TWD", quote_type: last ? "intraday" : "prev_close",
        source: last ? `證交所基本市況成交價 ${time}` : "證交所基本市況（今日尚無成交，用昨收）",
      });
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = adminClient();
  const { data: u } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (!u?.user) return json({ error: "請先登入" }, 401);

  const body = await req.json().catch(() => ({}));
  const items: { market: string; symbol: string }[] = (Array.isArray(body.items) ? body.items : []).slice(0, 200)
    .map((i: { market?: string; symbol?: string }) => ({ market: String(i.market || "").toUpperCase(), symbol: String(i.symbol || "").trim().toUpperCase() }))
    .filter((i: { symbol: string }) => /^[A-Z0-9.\-]{1,15}$/.test(i.symbol));

  const results: Record<string, unknown>[] = [];
  const errors: Record<string, string> = {};
  const save: Record<string, unknown>[] = [];
  let rt = new Map<string, Quote>();
  const tw = items.filter((i) => i.market === "TWSE" || i.market === "TPEX");
  if (body.realtime && tw.length) {
    try { rt = await realtime(tw); } catch (e) { errors.realtime = String((e as Error).message ?? e); }
  }
  for (const market of [...new Set(items.map((i) => i.market))]) {
    const list = items.filter((i) => i.market === market);
    if (!PROVIDERS[market]) {
      list.forEach((i) => results.push({ ...i, ok: false, reason: market === "US" ? "美股由頁面改用 FinMind 查詢" : "不支援的市場" }));
      continue;
    }
    let map: Map<string, Quote> | null = null;
    for (const i of list) {
      let q = rt.get(i.symbol);
      if (!q || q.quote_type === "prev_close") {
        try { map = map || await marketMap(market); } catch (e) { errors[market] = String((e as Error).message ?? e); }
        const c = map?.get(i.symbol);
        if (c && (!q || c.date >= q.date)) q = c;
      }
      if (!q) { results.push({ ...i, ok: false, reason: errors[market] ? "行情來源暫時無法取得：" + errors[market] : "找不到這個代號（請確認市場與代號）" }); continue; }
      results.push({ ...i, ok: true, price: q.price, date: q.date, time: q.time || "", currency: q.currency, source: q.source, quote_type: q.quote_type });
      if (q.quote_type === "close") save.push({ market, symbol: i.symbol, quote_date: q.date, price: q.price, currency: q.currency, quote_type: "close", source: q.source });
    }
  }
  if (save.length) await db.from("fin_market_quotes").upsert(save, { onConflict: "market,symbol,quote_date,source" });
  return json({ ok: true, results, errors });
});
