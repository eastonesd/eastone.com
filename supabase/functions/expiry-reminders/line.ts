// LINE 提醒共用邏輯（簽章驗證、訊息排版）
export async function verifyLineSignature(secret: string, rawBody: string, signature: string | null): Promise<boolean> {
  if (!secret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
  let bin = "";
  for (const b of mac) bin += String.fromCharCode(b);
  const expected = btoa(bin);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
export function rocDate(iso: string): string { const [y, m, d] = iso.split("-"); return `${Number(y) - 1911}/${m}/${d}`; }
export function daysUntil(todayIso: string, endIso: string): number {
  const a = Date.UTC(+todayIso.slice(0, 4), +todayIso.slice(5, 7) - 1, +todayIso.slice(8, 10));
  const b = Date.UTC(+endIso.slice(0, 4), +endIso.slice(5, 7) - 1, +endIso.slice(8, 10));
  return Math.round((b - a) / 86400000);
}
export type DueRow = { policy_id: number; end_date: string; category: string | null; insured_name: string | null; plate_number: string | null; items: string | null; remind_days?: number | null };
export function buildReminderTexts(rows: DueRow[], todayIso: string, maxLen = 4800): string[] {
  const header = `📋 保單到期提醒\n以下 ${rows.length} 張保單將在 ${rows[0]?.remind_days || 30} 天內到期：\n`;
  const footer = "\n\n請記得聯絡客戶辦理續保。";
  const lines = rows.map((r, i) => {
    const left = daysUntil(todayIso, r.end_date);
    const kind = r.category === "personal" ? "個人保險" : "車險";
    const what = r.category === "personal" ? (r.items || "—") : (r.plate_number || "—");
    const when = left === 0 ? "今天到期" : `剩 ${left} 天`;
    return `\n${i + 1}. ${kind}｜${r.insured_name || "（未填姓名）"}｜${what}\n   到期日 ${rocDate(r.end_date)}（${when}）`;
  });
  const texts: string[] = [];
  let cur = header;
  for (const line of lines) { if ((cur + line + footer).length > maxLen) { texts.push(cur); cur = "（續）"; } cur += line; }
  texts.push(cur + footer);
  return texts;
}
export async function lineApi(path: "push" | "reply", accessToken: string, body: unknown): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch(`https://api.line.me/v2/bot/message/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, text: await res.text() };
}
