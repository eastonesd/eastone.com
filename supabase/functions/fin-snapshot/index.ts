// ============================================================
// 資產負債報表：由伺服器端產生最新版快照（與資產負債頁「更新給客戶」相同邏輯）
// 讀該客戶全部 fin_* 資料＋匯率＋每單位配息 → FinCalc.compute → 存 fin_snapshots
// body：{ "owner": uuid, "client_id": "A222271702", "share": true（分享給客戶並收回舊分享）, "dry_run": false }
// 呼叫時必須帶 x-cron-token。計算核心即時讀取網站上的 clients/finance-calc.js。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
// 計算核心直接讀網站上的 clients/finance-calc.js，與資產負債頁永遠同一版
const CALC_URL = "https://eastonesd.github.io/eastone.com/clients/finance-calc.js";
// deno-lint-ignore no-explicit-any
let C: any = null;
async function loadCalc() {
  if (C) return C;
  const code = await (await fetch(CALC_URL, { cache: "no-store" })).text();
  const box: { FinCalc?: unknown } = {};
  new Function("self", "module", code)(box, undefined);
  C = box.FinCalc;
  if (!C) throw new Error("FinCalc 載入失敗");
  return C;
}
const STOCK_SITE = "https://eastonesd.github.io/eastone.stock/";
const TABLES: Record<string, string> = {
  assets: "fin_assets", assetValues: "fin_asset_values", liabilities: "fin_liabilities", liabilityBalances: "fin_liability_balances",
  collateralLinks: "fin_collateral_links", fundingLinks: "fin_funding_links", cashEvents: "fin_cash_events",
  cashSchedules: "fin_cash_schedules", documents: "fin_documents",
};
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const fmt = (big: unknown) => big === null || big === undefined ? "—" : C.toNum(big).toLocaleString("zh-TW", { maximumFractionDigits: 0 });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = adminClient();
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const owner = String(body.owner || ""), cid = String(body.client_id || "");
  if (!owner || !cid) return json({ error: "owner / client_id required" }, 400);
  try { await loadCalc(); } catch (e) { return json({ error: String(e) }, 500); }

  const { data: cl } = await db.from("clients").select("data").eq("owner", owner).eq("id", cid).maybeSingle();
  if (!cl) return json({ error: "client not found" }, 404);
  const data: Record<string, unknown[]> = {};
  for (const [k, t] of Object.entries(TABLES)) {
    const { data: rows, error } = await db.from(t).select("*").eq("owner", owner).eq("client_id", cid).order("created_at");
    if (error) return json({ error: `${t}: ${error.message}` }, 500);
    data[k] = rows || [];
  }
  const { data: fx } = await db.from("fin_fx_quotes").select("*").or(`owner.is.null,owner.eq.${owner}`).order("quote_date", { ascending: false }).limit(2000);
  // 每單位配息（只抓排程「依單位數試算」用到的基金）
  const divRates: Record<string, { date: string; amount: number }[]> = {};
  const ids = new Set<string>();
  // deno-lint-ignore no-explicit-any
  (data.cashSchedules as any[]).forEach((s) => { const m = s.meta || {}; if (m.calc === "units_div") (m.assets || []).forEach((id: string) => { const a = (data.assets as any[]).find((x) => x.id === id); if (a?.identifier) ids.add(a.identifier); }); });
  await Promise.all([...ids].map(async (id) => {
    try {
      const r = await fetch(`${STOCK_SITE}data/funds/div/${encodeURIComponent(id)}.csv`);
      if (!r.ok) return;
      divRates[id] = (await r.text()).trim().split("\n").slice(1).map((l) => { const [date, amount] = l.split(","); return { date, amount: Number(amount) }; }).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date) && x.amount > 0);
    } catch { /* 讀不到就用排程金額 */ }
  }));
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const input = { ...data, fx: fx || [], asOf: today, periodFrom: today.slice(0, 8) + "01", periodTo: today, divRates };
  const res = C.compute(input);
  const summary = { net: fmt(res.bs.net), assets: fmt(res.bs.assetsTotal), liabilities: fmt(res.bs.liabTotal), complete: res.bs.complete };
  const { data: tm } = await db.from("team_members").select("name, life_license").eq("user_id", owner).maybeSingle();
  const name = (cl.data as { name?: string }).name || "";
  const row = {
    owner, client_id: cid, as_of: today, period_from: res.period.from, period_to: res.period.to,
    title: `${name} 資產負債報表 ${today}`, rules_version: C.RULES_VERSION,
    payload: C.serialize({ ...input, client: { id: cid, name }, agent: tm ? { name: tm.name, license: tm.life_license || "" } : null, generatedAt: new Date().toISOString() }),
    result: { ...C.serialize(res), summary },
  };
  if (body.dry_run) return json({ dry_run: true, summary, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])), divRates: Object.keys(divRates) });
  const { data: ins, error } = await db.from("fin_snapshots").insert(row).select("id").single();
  if (error) return json({ error: error.message }, 500);
  let unshared = 0;
  if (body.share) {
    const now = new Date().toISOString();
    const { data: old } = await db.from("fin_snapshots").select("id").eq("owner", owner).eq("client_id", cid).not("shared_at", "is", null);
    await db.from("fin_snapshots").update({ shared_at: now }).eq("id", ins.id);
    const oldIds = (old || []).map((o) => o.id).filter((i) => i !== ins.id);
    if (oldIds.length) { await db.from("fin_snapshots").update({ shared_at: null }).in("id", oldIds); unshared = oldIds.length; }
  }
  return json({ id: ins.id, title: row.title, summary, shared: !!body.share, unshared });
});
