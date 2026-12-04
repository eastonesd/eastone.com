// ============================================================
// fund-watch：客戶持有基金的異常通知（主人 115/12/05）
// 每個交易日 11:30（台北）檢查 fin_assets 裡所有基金部位（T-／F-／I- 開頭的東石行情基金 ID），
// 資料讀 eastone.stock 公開的淨值與配息檔（GitHub Pages），符合下列任一條件就通知該業務員：
//   dd15／dd25：淨值比近一年最高點回落 15%／25%（同一個高點只通知一次）
//   m8        ：近 30 天跌 8% 以上（同一個月只通知一次）
//   cut       ：最新一次配息比上一次少 5% 以上（同一次除息只通知一次）
//   cap50     ：最新一次配息有一半以上來自本金（同一次除息只通知一次）
// 通知內容含客戶姓名 → 一律私訊：主人與助理走 Discord 私訊（arthur_discord／arthur_settings.booking_dm），
// 其他業務員走自己綁定的 LINE。紀錄在 fund_alert_log，不重複通知。
// 呼叫：POST，帶 x-cron-token；body {"dry_run": true} 只回報會通知什麼
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const DATA = "https://eastonesd.github.io/eastone.stock/data/funds/";
const API = "https://discord.com/api/v10";
const GOLD = 0xf5b43a;
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const bot = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bot ${Deno.env.get("DISCORD_BOT_TOKEN") ?? ""}`, "Content-Type": "application/json" } });
const roc = (iso: string) => `${+iso.slice(0, 4) - 1911}/${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
const pct = (x: number) => (x > 0 ? "+" : "") + (x * 100).toFixed(1) + "%";

type Nav = [string, number];
type Div = { d: string; amt: number; inc: number | null; cap: number | null };

async function csv(path: string): Promise<string[][]> {
  const r = await fetch(DATA + path, { headers: { "Cache-Control": "no-cache" } });
  if (!r.ok) return [];
  return (await r.text()).trim().split("\n").slice(1).map((l) => l.split(","));
}

async function check(fid: string) {
  const nav: Nav[] = (await csv(`nav/${encodeURIComponent(fid)}.csv`)).map(([d, v]) => [d, Number(v)] as Nav).filter(([d, v]) => /^\d{4}-\d\d-\d\d$/.test(d) && v > 0);
  const divs: Div[] = (await csv(`div/${encodeURIComponent(fid)}.csv`)).map(([d, a, i, c]) => ({ d, amt: Number(a), inc: i ? Number(i) : null, cap: c ? Number(c) : null })).filter((x) => x.amt > 0);
  const hits: { kind: string; key: string; text: string }[] = [];
  if (nav.length >= 2) {
    const [lastD, last] = nav[nav.length - 1];
    const yearAgo = new Date(Date.parse(lastD) - 365 * 864e5).toISOString().slice(0, 10);
    const yr = nav.filter(([d]) => d >= yearAgo);
    const [hiD, hi] = yr.reduce((m, x) => (x[1] > m[1] ? x : m), yr[0]);
    const dd = last / hi - 1;
    const span = Math.round((Date.parse(lastD) - Date.parse(yr[0][0])) / 864e5);
    const basis = span >= 300 ? "近一年最高" : `近 ${span} 天最高`;
    if (dd <= -0.25) hits.push({ kind: "dd25", key: hiD, text: `淨值 ${last}，比${basis}（${roc(hiD)} ${hi}）回落 ${pct(dd)}` });
    else if (dd <= -0.15) hits.push({ kind: "dd15", key: hiD, text: `淨值 ${last}，比${basis}（${roc(hiD)} ${hi}）回落 ${pct(dd)}` });
    const monthAgo = new Date(Date.parse(lastD) - 30 * 864e5).toISOString().slice(0, 10);
    const base = [...nav].reverse().find(([d]) => d <= monthAgo);
    if (base) {
      const m = last / base[1] - 1;
      if (m <= -0.08) hits.push({ kind: "m8", key: lastD.slice(0, 7), text: `近 30 天淨值 ${pct(m)}（${roc(base[0])} ${base[1]} → ${roc(lastD)} ${last}）` });
    }
  }
  if (divs.length) {
    const cur = divs[divs.length - 1], prev = divs[divs.length - 2];
    if (prev && cur.amt < prev.amt * 0.95) hits.push({ kind: "cut", key: cur.d, text: `配息調降：每單位 ${prev.amt} → ${cur.amt}（${pct(cur.amt / prev.amt - 1)}，除息日 ${roc(cur.d)}）` });
    if (cur.cap != null && cur.cap >= 50) hits.push({ kind: "cap50", key: cur.d, text: `最新一次配息有 ${cur.cap}% 來自本金（除息日 ${roc(cur.d)}），實際報酬低於配息率` });
  }
  return { nav: nav.length, last: nav[nav.length - 1] ?? null, hits };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const dry = !!(await req.json().catch(() => ({}))).dry_run;

  const { data: assets, error } = await db.from("fin_assets").select("owner, client_id, name, identifier, status")
    .eq("category", "fund").like("identifier", "_-%");
  if (error) return json({ error: error.message }, 500);
  const live = (assets ?? []).filter((a) => a.status !== "closed" && /^[TFI]-/.test(a.identifier ?? ""));
  const ids = [...new Set(live.map((a) => a.identifier as string))];
  const result = new Map<string, Awaited<ReturnType<typeof check>>>();
  for (const id of ids) result.set(id, await check(id));

  // 基金名稱：讀東石行情的清單
  const fundName = new Map<string, string>();
  try {
    const idx = await (await fetch(DATA + "index.json")).json();
    for (const r of idx.funds as string[][]) if (ids.includes(r[0])) fundName.set(r[0], r[1]);
  } catch { /* 沒有名稱就用 ID */ }

  // 依業務員分組；同一位客戶同一檔基金只列一次
  const owners = [...new Set(live.map((a) => a.owner as string))];
  const { data: cl } = await db.from("clients").select("owner, id, data").in("owner", owners);
  const clientName = new Map((cl ?? []).map((c: { owner: string; id: string; data: { name?: string } }) => [`${c.owner}|${c.id}`, c.data?.name || "（未填姓名）"]));
  const { data: logs } = await db.from("fund_alert_log").select("owner, fund_id, kind, key").in("owner", owners);
  const seen = new Set((logs ?? []).map((l) => `${l.owner}|${l.fund_id}|${l.kind}|${l.key}`));

  const { data: hub } = await db.from("arthur_hub").select("owner").limit(1).maybeSingle();
  const { data: dc } = await db.from("arthur_discord").select("owner, discord_user_id");
  const { data: st } = await db.from("arthur_settings").select("value").eq("key", "booking_dm").maybeSingle();
  const assistants = String(st?.value ?? "").split(/[,\s]+/).filter((x) => /^\d{15,22}$/.test(x));
  const { data: ll } = await db.from("line_links").select("owner, line_user_id");
  const report: unknown[] = [];

  for (const owner of owners) {
    const lines: string[] = [];
    const newLogs: { owner: string; fund_id: string; kind: string; key: string; detail: unknown }[] = [];
    const done = new Set<string>();
    for (const a of live.filter((x) => x.owner === owner)) {
      const k = `${a.client_id}|${a.identifier}`;
      if (done.has(k)) continue;
      done.add(k);
      const r = result.get(a.identifier)!;
      const fresh = r.hits.filter((h) => !seen.has(`${owner}|${a.identifier}|${h.kind}|${h.key}`));
      if (!fresh.length) continue;
      lines.push(`**${clientName.get(`${owner}|${a.client_id}`) ?? "（客戶）"}**｜${fundName.get(a.identifier) ?? a.identifier}\n` + fresh.map((h) => `・${h.text}`).join("\n"));
      fresh.forEach((h) => { newLogs.push({ owner, fund_id: a.identifier, kind: h.kind, key: h.key, detail: { text: h.text } }); seen.add(`${owner}|${a.identifier}|${h.kind}|${h.key}`); });
    }
    if (!lines.length) { report.push({ owner, alerts: 0 }); continue; }
    const body = lines.join("\n\n") + "\n\n這是聯絡客戶、說明市場狀況與討論調整的時機。";
    const entry: Record<string, unknown> = { owner, alerts: newLogs.length };
    if (dry) { entry.preview = body; report.push(entry); continue; }

    const mine = (dc ?? []).find((d) => d.owner === owner)?.discord_user_id;
    const targets = [...new Set([...(mine ? [mine] : []), ...(owner === hub?.owner ? assistants : [])])];
    let sent = 0;
    for (const uid of targets) {
      const ch = await bot("/users/@me/channels", { method: "POST", body: JSON.stringify({ recipient_id: uid }) });
      if (!ch.ok) continue;
      const r = await bot(`/channels/${(await ch.json()).id}/messages`, { method: "POST", body: JSON.stringify({
        embeds: [{ title: "📉 客戶基金異常提醒", description: body.slice(0, 4000), color: GOLD,
          author: { name: "A.R.T.H.U.R.｜東石家族辦公室" }, footer: { text: "資料：東石行情（投信投顧公會、集保）" }, timestamp: new Date().toISOString() }] }) });
      if (r.ok) sent++;
    }
    if (!targets.length) {
      const line = (ll ?? []).find((l) => l.owner === owner)?.line_user_id;
      const token = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN");
      if (line && token) {
        const r = await fetch("https://api.line.me/v2/bot/message/push", { method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ to: line, messages: [{ type: "text", text: ("📉 客戶基金異常提醒\n\n" + body.replace(/\*\*/g, "")).slice(0, 4900) }] }) });
        if (r.ok) sent++;
      }
    }
    entry.sent = sent;
    if (sent) {
      const { error: e } = await db.from("fund_alert_log").upsert(newLogs, { onConflict: "owner,fund_id,kind,key", ignoreDuplicates: true });
      if (e) entry.log_error = e.message;
    }
    report.push(entry);
  }
  return json({ dry_run: dry, funds: ids.length, checked: [...result].map(([id, r]) => ({ id, nav: r.nav, last: r.last, hits: r.hits.map((h) => h.kind) })), report });
});
