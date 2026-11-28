// ============================================================
// 產險條款：AI 讀取條款 PDF → 回傳草稿（不直接寫入資料庫，只有條款、沒有費率）
// 呼叫者：policies/（管理員登入後），帶使用者 JWT
// body: { clause_pdf?: base64, clause_url?: string, company?: string }
// 回傳: { clause, usage, warnings }
// Secrets：ANTHROPIC_API_KEY；選填 KB_MODEL（預設 claude-sonnet-5-5）
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function adminClient() {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const key = keys ? JSON.parse(keys)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
}
// 助理（staff_assistants）沿用主管的權限：回傳實際代表的帳號 email
// deno-lint-ignore no-explicit-any
async function effectiveEmail(db: any, user: { id: string; email?: string }) {
  const { data: sa } = await db.from("staff_assistants").select("principal").eq("assistant", user.id).maybeSingle();
  if (!sa?.principal) return (user.email || "").toLowerCase();
  const { data: p } = await db.auth.admin.getUserById(sa.principal);
  return (p?.user?.email || user.email || "").toLowerCase();
}
const MODEL = () => Deno.env.get("KB_MODEL") || "claude-sonnet-5-5";

async function fetchPdf(url: string): Promise<string> {
  if (!/^https:\/\//.test(url)) throw new Error("PDF 網址必須是 https 開頭");
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`下載 PDF 失敗（${res.status}）`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > 25 * 1024 * 1024) throw new Error("PDF 超過 25MB");
  if (String.fromCharCode(...buf.slice(0, 4)) !== "%PDF") throw new Error("這個網址不是 PDF 檔");
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

const lineItem = { type: "object", properties: { text: { type: "string" }, clause: { type: "string", description: "出處，例 第5條" } }, required: ["text", "clause"] };
const TOOL = {
  name: "save_clause",
  description: "把產險（汽機車、個人傷害等）條款整理成重點",
  input_schema: {
    type: "object",
    properties: {
      company: { type: "string", description: "保險公司，例 富邦產險" },
      code: { type: "string", description: "險種代號，例 21、31、50B、0J、KP05；條款上沒有就空字串" },
      name: { type: "string", description: "條款全名" },
      version: { type: "string", description: "條款版本／核准文號／日期" },
      section: { type: "string", enum: ["強制險", "車損險", "責任險", "附加條款", "個人險", "其他"] },
      summary: { type: "string", description: "一兩句白話說明這張條款在保什麼" },
      coverage: {
        type: "array",
        description: "保障／給付項目",
        items: { type: "object", properties: {
          item: { type: "string", description: "給付項目，例 每一個人體傷、每一事故財損、代車費用每日" },
          limit: { type: "string", description: "給付方式與上限，例 依保險金額、每日 1,000 元最多 15 日" },
          deductible: { type: "string", description: "自負額，沒有就空字串" },
          clause: { type: "string" },
        }, required: ["item", "limit", "deductible", "clause"] },
      },
      notes: { type: "array", items: lineItem, description: "理賠條件、通知期限、理賠次數、要提醒客戶的重點 4～10 條" },
      exclusions: { type: "array", items: lineItem, description: "不保事項重點（酒駕、無照、營業用、天災等）" },
      warnings: { type: "array", items: { type: "string" }, description: "讀不清楚或需要人工確認的地方" },
    },
    required: ["company", "code", "name", "version", "section", "summary", "coverage", "notes", "exclusions", "warnings"],
  },
};

const PROMPT = (company: string) => `你是台灣產險（汽機車保險）商品分析師，要幫保險業務員做車險健診。請閱讀這份${company || ""}條款，用 save_clause 工具整理重點。
規則：
1. 只整理條款內容，沒有費率。
2. coverage 列出每個給付項目與上限、自負額，照條款寫，不要自己編數字。
3. notes 寫業務員該提醒客戶的事：理賠條件、通知期限、等待或追溯、次數上限、需附文件、與其他險種的關係。
4. exclusions 只挑常見、客戶容易誤會的不保事項。
5. 繁體中文、台灣用語、簡短白話；每條都標出處。不確定的寫進 warnings，不要猜。

請直接呼叫 save_clause 工具輸出結果，不要回覆其他文字。`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = adminClient();
  const auth = req.headers.get("authorization") ?? "";
  const { data: u } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!u?.user) return json({ error: "請先登入" }, 401);
  const { data: role } = await db.from("kb_roles").select("role").eq("email", await effectiveEmail(db, u.user)).maybeSingle();
  if (role?.role !== "admin") return json({ error: "只有管理員可以使用 AI 讀取條款" }, 403);
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "伺服器尚未設定 ANTHROPIC_API_KEY" }, 503);

  const body = await req.json().catch(() => ({}));
  let pdf = "";
  try {
    pdf = typeof body.clause_pdf === "string" ? body.clause_pdf : body.clause_url ? await fetchPdf(String(body.clause_url)) : "";
  } catch (e) { return json({ error: String((e as Error).message ?? e) }, 400); }
  if (!pdf) return json({ error: "請上傳條款 PDF 或貼網址" }, 400);

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL(), max_tokens: 10000, tools: [TOOL], tool_choice: { type: "auto" },
      messages: [{ role: "user", content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } },
        { type: "text", text: PROMPT(String(body.company || "")) },
      ] }],
    }),
    signal: AbortSignal.timeout(140_000),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) return json({ error: `Claude API ${res.status}: ${out?.error?.message ?? ""}` }, 502);
  const use = (out.content ?? []).find((c: { type: string }) => c.type === "tool_use");
  if (!use) return json({ error: "AI 沒有回傳結構化結果" }, 502);
  const warnings = [...(use.input.warnings || [])];
  if (out.stop_reason === "max_tokens") warnings.push("條款太長，AI 的回覆被截斷，內容可能不完整");
  return json({ model: MODEL(), clause: use.input, usage: out.usage, warnings });
});
