// ============================================================
// 每日推播（週一到週五 09:00 由資料庫排程呼叫，09:30、10:00 再各補一次）
// 每位已綁定 LINE 的業務員：
//   1. 今天的財經日報截圖；送到哪裡依 line_links.report_channel：line／discord／none
//   2. 到期前 N 天內、還沒提醒過的保單（N = line_links.remind_days）
//   3. 到期前 10 天的「最後提醒」
//   4. 今天到期、指派給他的家族待辦（fo_tasks；同一天只提醒一次，記在 fo_task_remind_log）
//   2～4 送到哪裡依 line_links.remind_channel：line（預設）／discord（dkyp2377）
// discord：提醒含客戶資料，由 A.R.T.H.U.R. 機器人私訊該業務員本人（arthur_discord.discord_user_id，Secret DISCORD_BOT_TOKEN）；
//          沒綁 Discord 帳號或私訊不通才用 Secret DISCORD_REPORT_WEBHOOK 發到頻道；兩者都沒有就照常發 LINE，避免漏收（主人 115/12/03）
// 財經日報訂閱者（report_subscribers：客戶的 LINE，不需要帳號；主人 115/12/07）：只收日報圖，記在 report_subscriber_log。
// body {"find_followers": true}：列出官方帳號好友的顯示名稱與 LINE ID，用來把客戶加進訂閱者。
// body {"booking_remind": true}：每天 12:00 呼叫，對明天已確認的面談，用官方 LINE 提醒客戶本人
//   （LINE 好友名稱＝預約單上的 LINE 名稱、且只對到一人才發；同一筆只發一次，記在 booking_client_remind_log；主人 115/12/10）。
// 呼叫時必須帶 x-cron-token。body {"dry_run": true}：只回報會發什麼。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
import { buildReminderTexts, daysUntil, type DueRow, lineApi } from "./line.ts";

const REPORT_BASE = "https://raw.githubusercontent.com/eastonesd/eastone.com/daily-report";
const FINAL_DAYS = 10;

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

async function todaysReport(todayIso: string): Promise<{ image: string; preview: string } | null> {
  const image = `${REPORT_BASE}/market-${todayIso}.jpg`;
  const preview = `${REPORT_BASE}/market-${todayIso}-preview.jpg`;
  try { const res = await fetch(image, { method: "HEAD" }); return res.ok ? { image, preview } : null; } catch { return null; }
}

async function discordReport(webhook: string, imageUrl: string, todayIso: string) {
  const img = await fetch(imageUrl);
  if (!img.ok) return { ok: false, text: `fetch image ${img.status}` };
  const form = new FormData();
  form.append("payload_json", JSON.stringify({ content: `📈 財經日報 ${todayIso}`, username: "東石家族辦公室" }));
  form.append("files[0]", new Blob([await img.arrayBuffer()], { type: "image/jpeg" }), `market-${todayIso}.jpg`);
  const res = await fetch(webhook, { method: "POST", body: form });
  return { ok: res.ok, text: res.ok ? "" : `${res.status} ${(await res.text()).slice(0, 200)}` };
}

// Discord 單則訊息上限 2000 字，長的拆成多則
async function discordTexts(webhook: string, texts: string[]) {
  for (const t of texts) {
    for (let i = 0; i < t.length; i += 1900) {
      const res = await fetch(webhook, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: t.slice(i, i + 1900), username: "東石家族辦公室" }) });
      if (!res.ok) return { ok: false, text: `${res.status} ${(await res.text()).slice(0, 200)}` };
    }
  }
  return { ok: true, text: "" };
}

// 機器人私訊：先開私訊頻道，再逐則送出（單則上限 2000 字）
async function discordDm(userId: string, texts: string[]) {
  const bot = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
  if (!bot) return { ok: false, text: "no DISCORD_BOT_TOKEN" };
  const H = { Authorization: `Bot ${bot}`, "Content-Type": "application/json" };
  const dm = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: userId }) });
  if (!dm.ok) return { ok: false, text: `open dm ${dm.status}` };
  const ch = (await dm.json()).id;
  for (const t of texts) {
    for (let i = 0; i < t.length; i += 1900) {
      const res = await fetch(`https://discord.com/api/v10/channels/${ch}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: t.slice(i, i + 1900) }) });
      if (!res.ok) return { ok: false, text: `${res.status} ${(await res.text()).slice(0, 200)}` };
    }
  }
  return { ok: true, text: "" };
}

// deno-lint-ignore no-explicit-any
function byOwner(rows: any[]) {
  const m = new Map<string, DueRow[]>();
  for (const r of rows) { if (!m.has(r.owner)) m.set(r.owner, []); m.get(r.owner)!.push(r); }
  return m;
}

type Task = { id: string; title: string; detail: string | null; assignee: string | null; family_id: string; due: string; repeat_days: number | null };
const roc = (iso: string) => `${Number(iso.slice(0, 4)) - 1911}/${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
function buildTaskText(tasks: Task[], famName: Map<string, string>, today: string): string {
  const lines = tasks.map((t, i) => {
    const fam = famName.get(t.family_id);
    const rep = t.repeat_days ? `（每 ${t.repeat_days} 天）` : "";
    return `\n${i + 1}. ${t.title}${fam ? `｜${fam}` : ""}${rep}${t.due < today ? `（原訂 ${roc(t.due)}）` : ""}${t.detail ? `\n   ${t.detail}` : ""}`;
  });
  return `📌 家族待辦（${tasks.length} 項）${lines.join("")}\n\n完成後到家族頁勾選，重複的待辦會自動排下一次。`;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = adminClient();
  const { data: allowed } = await db.rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!allowed) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const dryRun = !!body.dry_run;
  if (body.find_followers) {
    const tok = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
    const ids: string[] = [];
    let start = "";
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`https://api.line.me/v2/bot/followers/ids?limit=1000${start ? `&start=${start}` : ""}`, { headers: { Authorization: `Bearer ${tok}` } });
      if (!r.ok) return json({ error: `followers ${r.status} ${(await r.text()).slice(0, 200)}` }, 502);
      const j = await r.json();
      ids.push(...(j.userIds ?? []));
      if (!j.next) break;
      start = j.next;
    }
    const people = await Promise.all(ids.map(async (id) => {
      const r = await fetch(`https://api.line.me/v2/bot/profile/${id}`, { headers: { Authorization: `Bearer ${tok}` } });
      return { id, name: r.ok ? (await r.json()).displayName : null };
    }));
    return json({ followers: people });
  }
  if (body.booking_remind) return json(await bookingRemind(db, dryRun));
  const todayIso = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  // 推播只在平日跑：週末到期的家族待辦，下一個平日補提醒（往回看 7 天、還沒提醒過的）
  const weekAgo = new Date(Date.parse(todayIso) - 7 * 864e5).toISOString().slice(0, 10);

  const [dueRes, finalRes, linksRes, sentRes, report, taskRes, taskLogRes, famRes, dcRes] = await Promise.all([
    db.rpc("due_reminders", { days: 30 }),
    db.rpc("due_reminders_final", { days: FINAL_DAYS }),
    db.from("line_links").select("owner, line_user_id, remind_days, report_channel, remind_channel"),
    db.from("daily_report_log").select("owner").eq("report_date", todayIso),
    todaysReport(todayIso),
    db.from("fo_tasks").select("id, title, detail, assignee, family_id, due, repeat_days").gte("due", weekAgo).lte("due", todayIso).neq("status", "done").order("due"),
    db.from("fo_task_remind_log").select("task_id").gte("remind_date", weekAgo),
    db.from("families").select("id, name"),
    db.from("arthur_discord").select("owner, discord_user_id"),
  ]);
  const err = dueRes.error || finalRes.error || linksRes.error || sentRes.error || taskRes.error || taskLogRes.error || famRes.error;
  if (err) return json({ error: err.message }, 500);

  const dueByOwner = byOwner(dueRes.data ?? []);
  const finalByOwner = byOwner(finalRes.data ?? []);
  const imageSent = new Set((sentRes.data ?? []).map((r: { owner: string }) => r.owner));
  const linked = new Set((linksRes.data ?? []).map((l: { owner: string }) => l.owner));
  const taskSent = new Set((taskLogRes.data ?? []).map((r: { task_id: string }) => r.task_id));
  const famName = new Map((famRes.data ?? []).map((f: { id: string; name: string }) => [f.id, f.name]));
  const accessToken = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
  const discordHook = Deno.env.get("DISCORD_REPORT_WEBHOOK") ?? "";
  const dmOf = new Map(((dcRes.data ?? []) as { owner: string; discord_user_id: string | null }[]).filter((d) => d.discord_user_id).map((d) => [d.owner, d.discord_user_id!]));
  const report_ = [];

  for (const link of linksRes.data ?? []) {
    const owner: string = link.owner;
    const rows = dueByOwner.get(owner) ?? [];
    const firstKeys = new Set(rows.map((r) => `${r.policy_id}|${r.end_date}`));
    const finals = (finalByOwner.get(owner) ?? []).filter((r) => !firstKeys.has(`${r.policy_id}|${r.end_date}`));
    const myTasks = ((taskRes.data ?? []) as Task[]).filter((t) => t.assignee === owner && !taskSent.has(t.id));
    let channel: string = link.report_channel || "line";
    if (channel === "discord" && !discordHook) channel = "line";
    let remindCh: string = link.remind_channel || "line";
    const dmId = dmOf.get(owner);
    if (remindCh === "discord" && !discordHook && !dmId) remindCh = "line";
    const wantImage = !!report && !imageSent.has(owner) && channel !== "none";

    const texts = rows.length ? buildReminderTexts(rows, todayIso) : [];
    const finalTexts = finals.length
      ? buildReminderTexts(finals.map((r) => ({ ...r, remind_days: FINAL_DAYS })), todayIso)
        .map((t, i) => (i === 0 ? t.replace("📋 保單到期提醒", "⏰ 保單到期最後提醒") : t))
      : [];
    const reminderTexts = [...(myTasks.length ? [buildTaskText(myTasks, famName, todayIso)] : []), ...texts, ...finalTexts];

    const messages: unknown[] = [];
    if (wantImage && channel === "line") messages.push({ type: "image", originalContentUrl: report!.image, previewImageUrl: report!.preview });
    if (remindCh === "line") reminderTexts.slice(0, 5 - messages.length).forEach((text) => messages.push({ type: "text", text }));

    const entry: Record<string, unknown> = { owner, report_channel: channel, remind_channel: remindCh, image: wantImage, policies: rows.length, final_policies: finals.length, tasks: myTasks.length };
    let imageDone = false;
    let remindDone = false;

    if (wantImage && channel === "discord") {
      if (dryRun) entry.discord_report = "would post " + report!.image;
      else { const d = await discordReport(discordHook, report!.image, todayIso); entry.discord_report = d.ok ? "sent" : "error " + d.text; imageDone = d.ok; }
    }
    if (reminderTexts.length && remindCh === "discord") {
      if (dryRun) entry.discord_remind = { via: dmId ? "dm" : "webhook", texts: reminderTexts };
      else {
        let d = dmId ? await discordDm(dmId, reminderTexts) : { ok: false, text: "no dm" };
        entry.discord_via = d.ok ? "dm" : "webhook";
        if (!d.ok && discordHook) d = await discordTexts(discordHook, reminderTexts);   // 私訊不通才退回頻道
        entry.discord_remind = d.ok ? "sent" : "error " + d.text; remindDone = d.ok;
      }
    }

    if (!messages.length) {
      entry.line = "nothing to send";
    } else if (dryRun) {
      entry.line_preview = messages;
    } else if (!accessToken) {
      entry.line = "skipped: LINE_CHANNEL_ACCESS_TOKEN not set";
    } else {
      const res = await lineApi("push", accessToken, { to: link.line_user_id, messages });
      entry.line = res.ok ? "sent" : `LINE error ${res.status}: ${res.text}`;
      if (res.ok) {
        if (remindCh === "line" && reminderTexts.length) remindDone = true;
        if (wantImage && channel === "line") imageDone = true;
      }
    }
    if (remindDone && !dryRun) {
      const logs = [
        ...rows.map((r) => ({ owner, policy_id: r.policy_id, end_date: r.end_date, kind: "30d" })),
        ...rows.filter((r) => daysUntil(todayIso, r.end_date) <= FINAL_DAYS).map((r) => ({ owner, policy_id: r.policy_id, end_date: r.end_date, kind: "10d" })),
        ...finals.map((r) => ({ owner, policy_id: r.policy_id, end_date: r.end_date, kind: "10d" })),
      ];
      if (logs.length) {
        const { error: e1 } = await db.from("reminder_log").upsert(logs, { onConflict: "owner,policy_id,end_date,kind", ignoreDuplicates: true });
        if (e1) entry.log_error = e1.message;
      }
      if (myTasks.length) {
        const { error: e3 } = await db.from("fo_task_remind_log").upsert(myTasks.map((t) => ({ task_id: t.id, remind_date: todayIso })), { onConflict: "task_id,remind_date", ignoreDuplicates: true });
        if (e3) entry.log_error = e3.message;
      }
    }
    if (imageDone && !dryRun) {
      const { error: e2 } = await db.from("daily_report_log").insert({ owner, report_date: todayIso });
      if (e2) entry.log_error = e2.message;
    }
    report_.push(entry);
  }
  // 財經日報訂閱者（客戶）：只送日報圖
  if (report) {
    const [subRes, subLog] = await Promise.all([
      db.from("report_subscribers").select("line_user_id, name").eq("active", true),
      db.from("report_subscriber_log").select("line_user_id").eq("report_date", todayIso),
    ]);
    const done = new Set((subLog.data ?? []).map((r: { line_user_id: string }) => r.line_user_id));
    for (const sub of (subRes.data ?? []) as { line_user_id: string; name: string }[]) {
      if (done.has(sub.line_user_id)) continue;
      if (dryRun || !accessToken) { report_.push({ subscriber: sub.name, line: dryRun ? "would send" : "no token" }); continue; }
      const res = await lineApi("push", accessToken, { to: sub.line_user_id, messages: [{ type: "image", originalContentUrl: report.image, previewImageUrl: report.preview }] });
      if (res.ok) await db.from("report_subscriber_log").insert({ line_user_id: sub.line_user_id, report_date: todayIso });
      report_.push({ subscriber: sub.name, line: res.ok ? "sent" : `LINE error ${res.status}` });
    }
  }
  for (const [owner, rows] of dueByOwner) {
    if (!linked.has(owner)) report_.push({ owner, policies: rows.length, result: "skipped: LINE not bound" });
  }
  return json({ today: todayIso, dry_run: dryRun, report_ready: !!report, discord_ready: !!discordHook, recipients: report_.length, report: report_ });
});

// 明天的面談：官方 LINE 提醒客戶
async function bookingRemind(db: ReturnType<typeof adminClient>, dryRun: boolean) {
  const tok = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
  const tw = (t: number) => new Date(t + 8 * 3600_000);
  const tomorrow = tw(Date.now() + 864e5).toISOString().slice(0, 10);
  const { data: bks } = await db.from("bookings").select("id, name, line_name, mode, area, confirmed_slot").eq("status", "confirmed").not("confirmed_slot", "is", null);
  const ids = (bks ?? []).map((b) => b.confirmed_slot);
  const { data: slots } = ids.length ? await db.from("booking_slots").select("id, start_at").in("id", ids) : { data: [] };
  const S = new Map((slots ?? []).map((s) => [s.id, s.start_at as string]));
  const { data: done } = await db.from("booking_client_remind_log").select("booking_id");
  const sent = new Set((done ?? []).map((d) => d.booking_id));
  const out: unknown[] = [];
  for (const b of bks ?? []) {
    const st = S.get(b.confirmed_slot);
    if (!st || sent.has(b.id)) continue;
    const t = tw(Date.parse(st));
    if (t.toISOString().slice(0, 10) !== tomorrow) continue;
    const who = (b.line_name || b.name || "").trim();
    const { data: cs } = await db.from("line_contacts").select("line_user_id, display_name").eq("display_name", who);
    if (!cs || cs.length !== 1) { out.push({ id: b.id, skip: `LINE 好友對到 ${cs?.length ?? 0} 人` }); continue; }
    const hm = t.toISOString().slice(11, 16);
    const md = `${t.getUTCMonth() + 1}/${t.getUTCDate()}`;
    const wk = "日一二三四五六"[t.getUTCDay()];
    const where = b.mode === "實體" && b.area ? `地點在${b.area}` : b.mode ? `這次是${b.mode}面談` : "";
    const text = `${cs[0].display_name}午安～我是東逵😊\n提醒您，我們明天${md}（${wk}）${hm}有預約\n${where ? where + "\n" : ""}沒問題的話回覆「確認」，如果要調整時間可以跟我說，明天見！`;
    if (dryRun) { out.push({ id: b.id, to: who, text }); continue; }
    const res = await lineApi("push", tok, { to: cs[0].line_user_id, messages: [{ type: "text", text }] });
    if (res.ok) await db.from("booking_client_remind_log").insert({ booking_id: b.id });
    out.push({ id: b.id, to: who, ok: res.ok, status: res.status });
  }
  return { tomorrow, results: out };
}
