// ============================================================
// 財經日報行情：四大指數 + 台幣匯率
// 網址：https://<project>.supabase.co/functions/v1/market-data （GET，公開資料，不需登入）
// 瀏覽器不能直接讀 Yahoo Finance（沒開放跨網域），所以由這裡代抓再轉給網頁。
// 每個執行個體快取 60 秒，避免同時很多人開頁面時一直打外部服務。
// ============================================================

const INDICES = [
  { key: "dji", name: "道瓊", symbol: "^DJI" },
  { key: "spx", name: "標普500", symbol: "^GSPC" },
  { key: "ixic", name: "那斯達克", symbol: "^IXIC" },
  { key: "twii", name: "台指", symbol: "^TWII" },
];
// 1 單位外幣 = 多少台幣
const FX = [
  { key: "USD", symbol: "USDTWD=X" },
  { key: "AUD", symbol: "AUDTWD=X" },
  { key: "JPY", symbol: "JPYTWD=X" },
  { key: "CNY", symbol: "CNYTWD=X" },
];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info",
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const CACHE_MS = 60_000;
let cache: { at: number; body: string } | null = null;

type Quote = { price: number; prevClose: number | null; time: number | null; source: string };

async function yahoo(symbol: string): Promise<Quote> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`;
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) throw new Error(`yahoo ${symbol} HTTP ${res.status}`);
  const meta = (await res.json())?.chart?.result?.[0]?.meta;
  const price = Number(meta?.regularMarketPrice);
  if (!Number.isFinite(price)) throw new Error(`yahoo ${symbol} no price`);
  const prev = Number(meta?.chartPreviousClose ?? meta?.previousClose);
  return {
    price,
    prevClose: Number.isFinite(prev) ? prev : null,
    time: Number.isFinite(meta?.regularMarketTime) ? meta.regularMarketTime * 1000 : null,
    source: "yahoo",
  };
}

// 台指備援：證交所即時行情（加權指數 t00）
async function twse(): Promise<Quote> {
  const res = await fetch("https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0", {
    headers: { "User-Agent": UA, Referer: "https://mis.twse.com.tw/stock/index.jsp" },
  });
  if (!res.ok) throw new Error(`twse HTTP ${res.status}`);
  const row = (await res.json())?.msgArray?.[0];
  const prev = Number(row?.y);
  const last = Number(row?.z);
  const price = Number.isFinite(last) ? last : prev; // 收盤後 z 可能是 "-"，用昨收
  if (!Number.isFinite(price)) throw new Error("twse no price");
  return { price, prevClose: Number.isFinite(prev) ? prev : null, time: Number(row?.tlong) || null, source: "twse" };
}

async function build() {
  const [idx, fx] = await Promise.all([
    Promise.all(INDICES.map(async (i) => {
      let q: Quote | null = null;
      try { q = await yahoo(i.symbol); } catch (e) { console.error(String(e)); }
      if (!q && i.key === "twii") { try { q = await twse(); } catch (e) { console.error(String(e)); } }
      if (!q) return { key: i.key, name: i.name, error: true };
      const change = q.prevClose != null ? q.price - q.prevClose : null;
      return {
        key: i.key, name: i.name, price: q.price, change,
        changePct: change != null && q.prevClose ? (change / q.prevClose) * 100 : null,
        time: q.time, source: q.source,
      };
    })),
    Promise.all(FX.map(async (f) => {
      try { return [f.key, (await yahoo(f.symbol)).price] as const; }
      catch (e) { console.error(String(e)); return [f.key, null] as const; }
    })),
  ]);
  return { fetchedAt: Date.now(), indices: idx, fx: Object.fromEntries(fx) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "GET") return new Response("GET only", { status: 405, headers: CORS });

  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const data = await build();
    const body = JSON.stringify(data);
    // 只有至少抓到一筆資料才快取，避免把整批失敗的結果留 60 秒
    const anyOk = data.indices.some((i) => !("error" in i)) || Object.values(data.fx).some((v) => v != null);
    if (anyOk) cache = { at: Date.now(), body };
    else return new Response(body, { status: 502, headers: { ...CORS, "Content-Type": "application/json" } });
  }
  return new Response(cache.body, {
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "public, max-age=30" },
  });
});
