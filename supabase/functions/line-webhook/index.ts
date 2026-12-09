// ============================================================
// LINE 官方帳號 webhook：
//   1. 客戶選單的「理賠服務」「契約變更」：自動回覆準備清單，原訊息留在聊天室給顧問與助理接手
//   2. 綁定碼、解除綁定、「綁定」說明（加好友與其他訊息都不回覆，由顧問與助理親自回）
//   （產險快速報價已於 115/12/04 停用，quote.ts 保留未接線）
// 網址：https://<project>.supabase.co/functions/v1/line-webhook
// 需要的 Secrets：LINE_CHANNEL_SECRET、LINE_CHANNEL_ACCESS_TOKEN
// verify_jwt 必須關閉（LINE 不會帶 Supabase 的 JWT），改用 LINE 簽章驗證。
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";
import { CHANGE_TEXT, CLAIM_TEXT, HELP_TEXT, lineApi, parseCommand, verifyLineSignature } from "./line.ts";
import { carsFlex, homeFlex, latestReport, notLinkedFlex, policiesFlex, type Summary } from "./menu.ts";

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
  // deno-lint-ignore no-explicit-any
  const replyMsgs = (replyToken: string, messages: any[]) => lineApi("reply", accessToken, { replyToken, messages });
  const summaryOf = async (uid: string) => ((await db.rpc("line_client_summary", { p_line_user: uid })).data ?? null) as Summary | null;

  // 「我的東石」按鈕卡片選單（115/12/08）：postback m=home|pol|cars|cert|daily
  async function menu(replyToken: string, uid: string, m: string, q: URLSearchParams) {
    if (m === "daily") {
      const r = await latestReport();
      return r ? replyMsgs(replyToken, [{ type: "image", originalContentUrl: r.image, previewImageUrl: r.preview }])
        : reply(replyToken, "今天的財經日報還在準備中，平日早上 9 點會更新。");
    }
    const s = await summaryOf(uid);
    if (m === "home") return replyMsgs(replyToken, [homeFlex(s?.name)]);
    if (!s) return replyMsgs(replyToken, [notLinkedFlex()]);
    if (m === "pol") return replyMsgs(replyToken, [policiesFlex(s)]);
    if (m === "cars") return replyMsgs(replyToken, [carsFlex(s)]);
    if (m === "cert") {
      const car = s.cars.find((c) => String(c.id) === q.get("id"));
      if (!car?.cert) return reply(replyToken, "這張保險證還沒上傳，請按「找顧問」，我們幫您補上。");
      const { data: u } = await db.storage.from("cali-certs").createSignedUrl(car.cert, 7 * 86400);
      if (!u?.signedUrl) return reply(replyToken, "保險證暫時打不開，請按「找顧問」。");
      if (/\.(jpe?g|png)$/i.test(car.cert)) {
        return replyMsgs(replyToken, [
          { type: "image", originalContentUrl: u.signedUrl, previewImageUrl: u.signedUrl },
          { type: "text", text: `${car.plate} 強制險保險證（長按可存到手機或轉傳）` }]);
      }
      return reply(replyToken, `${car.plate} 強制險保險證（7 天內有效）：\n${u.signedUrl}`);
    }
    return replyMsgs(replyToken, [homeFlex(s.name)]);
  }

  for (const ev of body.events ?? []) {
    try {
      const lineUserId: string | undefined = ev.source?.userId;
      if (!ev.replyToken || ev.source?.type !== "user" || !lineUserId) continue;

      // 記下傳過訊息的好友（ID＋顯示名稱），主人指定的客戶可加進財經日報訂閱（主人 115/12/07）
      if (ev.type === "message" || ev.type === "follow") {
        const p = await fetch(`https://api.line.me/v2/bot/profile/${lineUserId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
        const name = p.ok ? (await p.json()).displayName : null;
        await db.from("line_contacts").upsert({ line_user_id: lineUserId, display_name: name, last_at: new Date().toISOString() });
      }

      if (ev.type === "postback") {
        const q = new URLSearchParams(ev.postback?.data ?? "");
        await menu(ev.replyToken, lineUserId, q.get("m") ?? "home", q);
        continue;
      }

      // 加好友時不回覆（官方帳號後台已有自己的歡迎訊息）
      if (ev.type !== "message" || ev.message?.type !== "text") continue;

      const said = String(ev.message.text || "").trim();
      if (["我的東石", "客戶專區", "選單", "我的保單"].includes(said)) {
        await menu(ev.replyToken, lineUserId, said === "我的保單" ? "pol" : "home", new URLSearchParams());
        continue;
      }
      if (["強制險", "保險證", "強制險保險證"].includes(said)) {
        await menu(ev.replyToken, lineUserId, "cars", new URLSearchParams());
        continue;
      }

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
          await reply(ev.replyToken, "綁定碼錯誤或已過期（有效 30 分鐘）。請回到東石家族辦公室重新產生一組。");
          continue;
        }
        // 同一個 LINE 可同時綁一個業務員帳號＋一個客戶專區帳號；只換掉「同類」的舊綁定（115/12/09）
        const isPortal = async (uid: string) => ((await db.auth.admin.getUserById(uid)).data?.user?.email ?? "").endsWith("@phone.eastone.invalid");
        const { data: u } = await db.auth.admin.getUserById(code.owner);
        const newPortal = (u?.user?.email ?? "").endsWith("@phone.eastone.invalid");
        const { data: olds } = await db.from("line_links").select("owner").eq("line_user_id", lineUserId);
        for (const o of olds ?? []) {
          if (o.owner !== code.owner && (await isPortal(o.owner)) === newPortal) await db.from("line_links").delete().eq("owner", o.owner);
        }
        const { error } = await db.from("line_links")
          .upsert({ owner: code.owner, line_user_id: lineUserId, linked_at: new Date().toISOString() }, { onConflict: "owner" });
        if (error) throw error;
        await db.from("line_link_codes").delete().eq("code", cmd.code);
        // 客戶專區帳號（手機註冊）只收財經日報；業務員帳號收到期提醒（主人 115/12/07）
        if (newPortal) {
          await reply(ev.replyToken, "連結成功！週一到週五早上 9 點會把財經日報傳到這裡。\n之後按下方選單「客戶專區」，就能直接查保單、拿強制險保險證。\n不想收時傳「解除綁定」。");
          continue;
        }
        await reply(ev.replyToken,
          `綁定成功！帳號：${u?.user?.email ?? ""}\n之後保單到期前 30 天（可在東石家族辦公室「LINE 提醒」改成 60 或 90 天），會在週一到週五早上 9 點傳提醒到這裡。\n要停止提醒請傳「解除綁定」。`);
        continue;
      }

      if (cmd.type === "help") await reply(ev.replyToken, HELP_TEXT);
      if (cmd.type === "claim") await reply(ev.replyToken, CLAIM_TEXT);
      if (cmd.type === "change") await reply(ev.replyToken, CHANGE_TEXT);
    } catch (err) {
      console.error("event failed", err);
    }
  }
  return new Response("ok");
});
