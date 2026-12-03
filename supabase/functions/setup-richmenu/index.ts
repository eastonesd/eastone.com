// ============================================================
// 一次性設定：LINE 官方帳號下方的圖文選單（左：東石保險服務平台，中：產險快速報價，右：東石診股）
// 呼叫方式：POST，帶 x-cron-token（資料庫 Vault 的通行碼）。重跑會先刪掉舊的同名選單再建新的。
// 選單圖片放在 GitHub：eastone.com/tools/line-richmenu.jpg（2500×843，三等分）
// 需要的 Secret：LINE_CHANNEL_ACCESS_TOKEN
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const NAME = "eastone-main";
const imageUrl = (ref: string) => `https://raw.githubusercontent.com/eastonesd/eastone.com/${ref}/tools/line-richmenu.jpg`;
const LINKS = {
  system: "https://eastonesd.github.io/eastone.com/",
  stock: "https://eastonesd.github.io/eastone.stock/",
};

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const { data: allowed } = await adminClient().rpc("check_reminder_token", { t: req.headers.get("x-cron-token") ?? "" });
  if (!allowed) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const ref = /^[0-9a-f]{7,40}$/.test(body.ref ?? "") ? body.ref : "main";
  const token = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") ?? "";
  const auth = { Authorization: `Bearer ${token}` };
  const log: unknown[] = [];

  const list = await (await fetch("https://api.line.me/v2/bot/richmenu/list", { headers: auth })).json();
  for (const m of list.richmenus ?? []) {
    if (m.name === NAME) {
      const r = await fetch(`https://api.line.me/v2/bot/richmenu/${m.richMenuId}`, { method: "DELETE", headers: auth });
      log.push({ deleted: m.richMenuId, status: r.status });
    }
  }

  // 三等分：834 + 833 + 833
  const create = await fetch("https://api.line.me/v2/bot/richmenu", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      size: { width: 2500, height: 843 },
      selected: true,
      name: NAME,
      chatBarText: "東石選單",
      areas: [
        { bounds: { x: 0, y: 0, width: 834, height: 843 }, action: { type: "uri", label: "東石保險服務平台", uri: LINKS.system } },
        { bounds: { x: 834, y: 0, width: 833, height: 843 }, action: { type: "postback", label: "產險快速報價", data: "q=start", displayText: "產險快速報價" } },
        { bounds: { x: 1667, y: 0, width: 833, height: 843 }, action: { type: "uri", label: "東石診股", uri: LINKS.stock } },
      ],
    }),
  });
  const created = await create.json();
  if (!create.ok) return json({ step: "create", status: create.status, created, log }, 502);
  const id = created.richMenuId;

  const img = await fetch(imageUrl(ref));
  if (!img.ok) return json({ step: "fetch image", status: img.status, id, log }, 502);
  const bytes = new Uint8Array(await img.arrayBuffer());
  const up = await fetch(`https://api-data.line.me/v2/bot/richmenu/${id}/content`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "image/jpeg" },
    body: bytes,
  });
  if (!up.ok) return json({ step: "upload", status: up.status, detail: await up.text(), id, log }, 502);

  const def = await fetch(`https://api.line.me/v2/bot/user/all/richmenu/${id}`, { method: "POST", headers: auth });
  if (!def.ok) return json({ step: "set default", status: def.status, detail: await def.text(), id, log }, 502);

  return json({ ok: true, richMenuId: id, ref, imageBytes: bytes.length, log });
});
