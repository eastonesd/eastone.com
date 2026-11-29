// ============================================================
// 手動續保通告：把某位業務員指定月份到期的車險／個人保險，依月份整理後發到 Discord
// 排版沿用每日「保單到期提醒」（發給業務員 LINE 的樣式），標題加上業務員名稱與月份。
// 呼叫時必須帶 x-cron-token（與 expiry-reminders 同一組）。
// body：{ "owner": uuid, "months": ["2026-12","2027-01"], "label": "陳思穎 tpbu8544", "category": "vehicle"（選填）,
//        "plates": { "2026-12": ["MHT8102"] }（選填：該月只發這些車牌）, "channel": "discord"（預設）| "line"（推給該業務員綁定的 LINE）, "dry_run": false }
// 另可帶 "message": "自訂文字"（此時不需 months）：直接把這段文字發到同一個頻道，例如建檔完成後的待補清單。
// 已退保（data.policy_status = 退保註銷）的保單不列入續保通告。
// 只發通知，不寫 reminder_log，不影響業務員原本的每日提醒。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
const rocDate = (iso: string) => { const [y, m, d] = iso.split("-"); return `${Number(y) - 1911}/${m}/${d}`; };
const daysUntil = (a: string, b: string) =>
  Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000);
const isIso = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

type Row = { id: number; end: string; category: string; name: string; plate: string; items: string };

function buildTexts(rows: Row[], todayIso: string, title: string, monthLabel: string, maxLen = 1900): string[] {
  const header = `📋 保單到期提醒（${title}）\n以下 ${rows.length} 張保單將在 ${monthLabel} 到期：\n`;
  const footer = "\n\n請記得聯絡客戶辦理續保。";
  const lines = rows.map((r, i) => {
    const left = daysUntil(todayIso, r.end);
    const kind = r.category === "personal" ? "個人保險" : "車險";
    const what = r.category === "personal" ? (r.items || "—") : (r.plate || "—");
    const when = left === 0 ? "今天到期" : left < 0 ? `已過期 ${-left} 天` : `剩 ${left} 天`;
    return `\n${i + 1}. ${kind}｜${r.name || "（未填姓名）"}｜${what}\n   到期日 ${rocDate(r.end)}（${when}）`;
  });
  const texts: string[] = [];
  let cur = header;
  for (const line of lines) { if ((cur + line + footer).length > maxLen) { texts.push(cur); cur = "（續）"; } cur += line; }
  texts.push(cur + footer);
  return texts;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = adminClient();
  const { data: allowed } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!allowed) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const owner = String(body.owner || "");
  const months: string[] = (body.months || []).filter((m: string) => /^\d{4}-\d{2}$/.test(m));
  const title = String(body.label || "");
  const dryRun = !!body.dry_run;
  const onlyCat = body.category ? String(body.category) : "";
  const plateFilter: Record<string, string[]> = body.plates || {};
  const channel = body.channel === "line" ? "line" : "discord";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!owner || (!months.length && !message)) return json({ error: "owner / months (or message) required" }, 400);

  const hook = Deno.env.get("DISCORD_REPORT_WEBHOOK") ?? "";
  const lineToken = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
  let lineTo = "";
  if (channel === "line") {
    const { data: link } = await db.from("line_links").select("line_user_id").eq("owner", owner).maybeSingle();
    lineTo = link?.line_user_id || "";
    if (!dryRun && (!lineTo || !lineToken)) return json({ error: "LINE not bound or token missing" }, 500);
  } else if (!hook && !dryRun) return json({ error: "DISCORD_REPORT_WEBHOOK not set" }, 500);

  const send = (t: string) => channel === "line"
    ? fetch("https://api.line.me/v2/bot/message/push", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${lineToken}` },
        body: JSON.stringify({ to: lineTo, messages: [{ type: "text", text: t }] }) })
    : fetch(hook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: t, username: "東石系統" }) });

  // 自訂文字：依長度切段後直接發送
  if (message) {
    const max = channel === "line" ? 4800 : 1900;
    const parts: string[] = [];
    let cur = "";
    for (const line of message.split("\n")) {
      if (cur && (cur + "\n" + line).length > max) { parts.push(cur); cur = line; } else cur = cur ? cur + "\n" + line : line;
    }
    if (cur) parts.push(cur);
    if (dryRun) return json({ dry_run: true, parts });
    for (const t of parts) {
      const res = await send(t);
      if (!res.ok) return json({ error: `send failed ${res.status} ${(await res.text()).slice(0, 200)}` }, 502);
    }
    return json({ sent: parts.length });
  }

  const { data, error } = await db.from("policies").select("id, data").eq("owner", owner);
  if (error) return json({ error: error.message }, 500);

  const todayIso = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const all: Row[] = [];
  for (const p of data ?? []) {
    const d = p.data || {};
    if (onlyCat && (d.category || "vehicle") !== onlyCat) continue;
    if (d.policy_status === "退保註銷") continue; // 已退保的保單不發續保通告
    // 與每日提醒相同：保單到期日＋任意險到期日（相同日期只算一次）
    const ends = new Set([d.policy_end_date, d.voluntary_end_date].filter(isIso));
    for (const end of ends) {
      all.push({
        id: p.id, end, category: d.category || "vehicle", name: d.insured_name || "", plate: d.plate_number || "",
        items: (d.personal_items || []).map((i: { item?: string }) => i.item).filter(Boolean).join("、"),
      });
    }
  }

  const out: Record<string, unknown>[] = [];
  for (const m of months) {
    const pf = plateFilter[m];
    const rows = all.filter((r) => r.end.startsWith(m) && (!pf || pf.includes(r.plate))).sort((a, b) => a.end.localeCompare(b.end) || a.id - b.id);
    const [y, mm] = m.split("-");
    const monthLabel = `${Number(y) - 1911}年${Number(mm)}月`;
    if (!rows.length) { out.push({ month: m, policies: 0, result: "nothing" }); continue; }
    const texts = buildTexts(rows, todayIso, title, monthLabel);
    if (dryRun) { out.push({ month: m, policies: rows.length, texts }); continue; }
    let result = "sent";
    for (const t of texts) {
      const res = await send(t);
      if (!res.ok) { result = `error ${res.status} ${(await res.text()).slice(0, 200)}`; break; }
    }
    out.push({ month: m, policies: rows.length, result });
  }
  return json({ today: todayIso, dry_run: dryRun, report: out });
});
