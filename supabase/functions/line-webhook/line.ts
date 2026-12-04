// ============================================================
// LINE 提醒共用邏輯（簽章驗證、指令判讀、訊息排版）
// ============================================================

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

export type Command = { type: "code"; code: string } | { type: "unlink" } | { type: "help" } | { type: "claim" } | { type: "change" } | { type: "ignore" };

export function parseCommand(text: string): Command {
  const t = (text || "").trim().toUpperCase().replace(/\s+/g, "");
  if (["解除綁定", "取消綁定", "解除", "UNLINK"].includes(t)) return { type: "unlink" };
  const m = t.replace(/^綁定[:：]?/, "").match(/^[A-HJ-NP-Z2-9]{8}$/);
  if (m) return { type: "code", code: m[0] };
  if (["理賠服務", "理賠", "申請理賠"].includes(t)) return { type: "claim" };
  if (["契約變更", "保單變更"].includes(t)) return { type: "change" };
  if (["綁定", "綁定碼", "如何綁定", "說明", "HELP", "?", "？"].includes(t)) return { type: "help" };
  return { type: "ignore" };
}

export const HELP_TEXT =
  "您好，這裡是東石家族辦公室的到期提醒。\n\n" +
  "綁定方式：\n1. 登入東石家族辦公室，點右上方頭像選單的「LINE 提醒」\n2. 按「產生綁定碼」\n3. 把 8 碼綁定碼傳到這裡\n\n" +
  "要停止提醒，請傳「解除綁定」。\n下次需要這份說明，傳「綁定」即可。";

export const CLAIM_TEXT =
  "收到您的理賠需求，顧問與助理會盡快與您聯繫，協助您辦理。\n\n" +
  "先幫您準備這些文件（拍照傳到這裡即可）：\n" +
  "1. 診斷證明書\n2. 醫療費用收據與費用明細（實支實付須正本）\n3. 住院或手術者：出院病歷摘要或手術證明\n" +
  "4. 意外事故：事故證明（例如警方紀錄）\n5. 被保險人身分證、受益人存摺封面\n\n" +
  "也請告訴我們：被保險人姓名、事故或就醫日期、就醫醫院。\n" +
  "提醒您：理賠申請自事故發生日起 2 年內有效，請不要拖太久。";

export const CHANGE_TEXT =
  "收到您的契約變更需求，顧問與助理會盡快與您聯繫。\n\n" +
  "常見的變更項目：\n・地址、電話、Email\n・繳費方式、扣款帳戶\n・受益人、要保人\n・保額調整、附約加保或取消\n・保單借款、解約\n\n" +
  "請告訴我們：被保險人姓名（或保單號碼）和想變更的項目，我們會確認需要的文件並協助您辦理。";

export async function lineApi(path: "push" | "reply", accessToken: string, body: unknown): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch(`https://api.line.me/v2/bot/message/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}
