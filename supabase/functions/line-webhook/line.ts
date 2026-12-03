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

export type Command = { type: "code"; code: string } | { type: "unlink" } | { type: "help" } | { type: "ignore" };

export function parseCommand(text: string): Command {
  const t = (text || "").trim().toUpperCase().replace(/\s+/g, "");
  if (["解除綁定", "取消綁定", "解除", "UNLINK"].includes(t)) return { type: "unlink" };
  const m = t.replace(/^綁定[:：]?/, "").match(/^[A-HJ-NP-Z2-9]{8}$/);
  if (m) return { type: "code", code: m[0] };
  if (["綁定", "綁定碼", "如何綁定", "說明", "HELP", "?", "？"].includes(t)) return { type: "help" };
  return { type: "ignore" };
}

export const HELP_TEXT =
  "您好，這裡是東石保險服務平台的到期提醒。\n\n" +
  "綁定方式：\n1. 登入東石保險服務平台，點右上方頭像選單的「LINE 提醒」\n2. 按「產生綁定碼」\n3. 把 8 碼綁定碼傳到這裡\n\n" +
  "要停止提醒，請傳「解除綁定」。\n下次需要這份說明，傳「綁定」即可。";

export async function lineApi(path: "push" | "reply", accessToken: string, body: unknown): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch(`https://api.line.me/v2/bot/message/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}
