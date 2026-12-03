// ============================================================
// 每天 08:25（台北時間）由資料庫排程呼叫：請 GitHub 立刻執行「Daily market snapshot」拍財經日報截圖。
// GitHub 自己的排程偶爾會延遲或漏跑，這裡是主要觸發；GitHub 排程當備援。
// 呼叫時必須帶 x-cron-token（存在資料庫 Vault 裡的通行碼），否則拒絕。
// 需要的 Secret：GITHUB_TOKEN（只對 eastonesd/eastone.com 有「Actions：讀寫」權限的 fine-grained token）
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const REPO = "eastonesd/eastone.com";
const WORKFLOW = "daily-snapshot.yml";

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

  const token = Deno.env.get("GITHUB_TOKEN") ?? "";
  if (!token) return json({ error: "GITHUB_TOKEN not set" }, 503);

  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "eastone-system-scheduler",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  // GitHub 成功時回 204（沒有內容）
  return json({ dispatched: res.status === 204, status: res.status, detail: res.status === 204 ? "" : await res.text() },
    res.status === 204 ? 200 : 502);
});
