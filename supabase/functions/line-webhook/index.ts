// ============================================================
// LINE 官方帳號 webhook：
//   1. 產險快速報價（圖文選單按鈕或傳「產險快速報價」開始，流程在 quote.ts）
//   2. 綁定碼、解除綁定、「綁定」說明（加好友與其他訊息都不回覆）
// 網址：https://<project>.supabase.co/functions/v1/line-webhook
// 需要的 Secrets：LINE_CHANNEL_SECRET、LINE_CHANNEL_ACCESS_TOKEN
// verify_jwt 必須關閉（LINE 不會帶 Supabase 的 JWT），改用 LINE 簽章驗證。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
import { HELP_TEXT, lineApi, parseCommand, verifyLineSignature } from "./line.ts";
import { handleQuote } from "./quote.ts";

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");

  const channelSecret = Deno.env.get("LINE_CHANNEL_SECRET") ?? "";
  const accessToken = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
  if (!channelSecret || !accessToken) return new Response("LINE not configured", { status: 503 });

  const raw = await req.text();
  if (!(await verifyLineSignature(channelSecret, raw, req.headers.get("x-line-signature")))) {
    return new Response("bad signature", { status: 401 });
  }

  const body = JSON.parse(raw || "{}");
  const db = adminClient();
  const reply = (replyToken: string, text: string) =>
    lineApi("reply", accessToken, { replyToken, messages: [{ type: "text", text }] });

  for (const ev of body.events ?? []) {
    try {
      const lineUserId: string | undefined = ev.source?.userId;
      if (!ev.replyToken || ev.source?.type !== "user" || !lineUserId) continue;

      // 產險快速報價：在流程中的訊息、照片、按鈕都由它處理
      const handled = await handleQuote({
        db, ev, lineUserId, token: accessToken,
        reply: (messages) => lineApi("reply", accessToken, { replyToken: ev.replyToken, messages: messages.slice(0, 5) }),
        push: (to, messages) => lineApi("push", accessToken, { to, messages }),
      });
      if (handled) continue;

      // 加好友時不回覆（官方帳號後台已有自己的歡迎訊息）
      if (ev.type !== "message" || ev.message?.type !== "text") continue;

      const cmd = parseCommand(ev.message.text);

      if (cmd.type === "unlink") {
        const { data } = await db.from("line_links").delete().eq("line_user_id", lineUserId).select("owner");
        await reply(ev.replyToken, data && data.length ? "已解除綁定，之後不會再收到到期提醒。" : "這個 LINE 目前沒有綁定任何帳號。");
        continue;
      }

      if (cmd.type === "code") {
        const { data: code } = await db.from("line_link_codes")
          .select("owner, expires_at").eq("code", cmd.code).maybeSingle();
        if (!code || new Date(code.expires_at) < new Date()) {
          await reply(ev.replyToken, "綁定碼錯誤或已過期（有效 30 分鐘）。請回到東石保險服務平台重新產生一組。");
          continue;
        }
        await db.from("line_links").delete().eq("line_user_id", lineUserId);
        const { error } = await db.from("line_links")
          .upsert({ owner: code.owner, line_user_id: lineUserId, linked_at: new Date().toISOString() }, { onConflict: "owner" });
        if (error) throw error;
        await db.from("line_link_codes").delete().eq("code", cmd.code);
        const { data: u } = await db.auth.admin.getUserById(code.owner);
        await reply(ev.replyToken,
          `綁定成功！帳號：${u?.user?.email ?? ""}\n之後保單到期前 30 天（可在東石保險服務平台「LINE 提醒」改成 60 或 90 天），會在週一到週五早上 9 點傳提醒到這裡。\n要停止提醒請傳「解除綁定」。`);
        continue;
      }

      if (cmd.type === "help") await reply(ev.replyToken, HELP_TEXT);
    } catch (err) {
      console.error("event failed", err);
    }
  }
  return new Response("ok");
});
