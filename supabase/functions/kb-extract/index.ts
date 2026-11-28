// ============================================================
// 保單知識庫：AI 讀取條款／費率表 PDF → 回傳草稿（不直接寫入資料庫）
// 呼叫者：kb/index.html（管理員登入後），帶使用者 JWT
// body: { clause_pdf?: base64, rate_pdf?: base64, clause_url?, rate_url?, company?: string }
// 回傳: { product, rates, usage, warnings }
// 草稿由管理員在畫面上核對後，才用原本的儲存流程寫入（RLS 只允許管理員寫）。
// Secrets：ANTHROPIC_API_KEY；選填 KB_MODEL（預設 claude-sonnet-5-5）
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2.117.3";

const ADMIN_EMAIL = "dkyp2377@gmail.com";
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

// 呼叫 Claude，強制用指定工具回傳結構化 JSON
async function claude(pdf: string, prompt: string, tool: { name: string; description: string; input_schema: unknown }, maxTokens: number) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "", "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL(),
      max_tokens: maxTokens,
      tools: [tool],
      // 這一代模型不支援強制指定工具，改用 auto 並在提示裡要求一定要呼叫
      tool_choice: { type: "auto" },
      messages: [{
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } },
          { type: "text", text: prompt + `\n\n請直接呼叫 ${tool.name} 工具輸出結果，不要回覆其他文字。` },
        ],
      }],
    }),
    signal: AbortSignal.timeout(140_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${body?.error?.message ?? JSON.stringify(body).slice(0, 300)}`);
  const use = (body.content ?? []).find((c: { type: string }) => c.type === "tool_use");
  if (!use) throw new Error("AI 沒有回傳結構化結果" + (body.stop_reason === "max_tokens" ? "（內容太長被截斷）" : ""));
  return { data: use.input, usage: body.usage, truncated: body.stop_reason === "max_tokens" };
}

// 用網址下載 PDF（例如保險公司官網的條款連結）→ base64
async function fetchPdf(url: string): Promise<string> {
  if (!/^https:\/\//.test(url)) throw new Error("PDF 網址必須是 https 開頭");
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`下載 PDF 失敗（${res.status}）：${url}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > 25 * 1024 * 1024) throw new Error("PDF 超過 25MB");
  if (String.fromCharCode(...buf.slice(0, 4)) !== "%PDF") throw new Error("這個網址不是 PDF 檔：" + url);
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---------- 條款 ----------
const productTool = (itemCodes: string[]) => ({
  name: "save_product",
  description: "把保單條款整理成知識庫格式",
  input_schema: {
    type: "object",
    properties: {
      company: { type: "string", description: "保險公司，例 富邦人壽" },
      code: { type: "string", description: "商品代號（英數字，例 XWS5、PCC5）。條款版本號前面的英文字母數字通常就是代號" },
      name: { type: "string", description: "商品全名" },
      version: { type: "string", description: "條款版本／備查文號，例 XWS51111201" },
      kind: { type: "string", enum: ["main", "rider"], description: "主約 main；附約（名稱含「附約」）rider" },
      nature: { type: "string", enum: ["protection", "wealth"], description: "保障型 protection；分紅、利變、年金、還本、儲蓄、投資型 wealth" },
      category: { type: "string", description: "類別，例 壽險、醫療、實支實付、癌症、重大傷病、重大疾病、特定傷病、長照、失能、意外、豁免、分紅、利變、年金、儲蓄" },
      unit: { type: "string", enum: ["萬", "單位", "計劃", "附加"], description: "保額單位：以保險金額（萬元）投保填 萬；以單位數投保填 單位；以計劃別填 計劃；豁免等附加型填 附加" },
      currency: { type: "string", enum: ["TWD", "USD", "AUD", "CNY", "EUR", "JPY"] },
      coverage_to: { type: "string", description: "保障期間，例 終身、110歲、95歲、75歲、1年、繳費期滿" },
      pay_terms: { type: "array", items: { type: "string" }, description: "可選繳費年期，例 [\"6年\",\"10年\",\"20年\"]、[\"95歲\"]、[\"躉繳\"]" },
      assumed_rate: { type: ["number", "null"], description: "預定利率（%），沒有寫就 null" },
      notes: {
        type: "array",
        description: "條款重點提醒 4～10 條：等待期、除外責任重點、給付上限、身故給付計算方式、年齡限制、費率可調整、無解約金等業務員該提醒客戶的事",
        items: { type: "object", properties: { text: { type: "string" }, clause: { type: "string", description: "出處，例 第10條、附表一" } }, required: ["text", "clause"] },
      },
      benefits: {
        type: "array",
        description: "給付項目。金額一律換算成「每 1 個保額單位」給付多少（unit=萬 時就是每 1 萬保額給付多少元）。不同保單年度或年齡金額不同時，拆成多列",
        items: {
          type: "object",
          properties: {
            item_code: { type: "string", enum: itemCodes },
            basis: { type: "string", enum: ["unit", "paid_premium"], description: "依保額單位計算 unit；依已繳保費總和計算 paid_premium（amount 填倍數，例 1 或 1.06）" },
            amount: { type: "number", description: "每單位給付金額（元），或 paid_premium 的倍數；保費豁免填 0" },
            amount_low: { type: ["number", "null"], description: "金額是區間時的下限（例 失能 1～11 級依比例），否則 null" },
            from_year: { type: ["integer", "null"] }, to_year: { type: ["integer", "null"] },
            from_age: { type: ["integer", "null"] }, to_age: { type: ["integer", "null"] },
            min_label: { type: "boolean", description: "條款寫「取較大者」「至少」時為 true" },
            cond: { type: "string", description: "給付條件，簡短白話" },
            max_times: { type: "string", description: "次數／天數／累計上限，沒有就空字串" },
            clause: { type: "string", description: "條款出處，例 第15條" },
          },
          required: ["item_code", "basis", "amount", "min_label", "cond", "max_times", "clause"],
        },
      },
      warnings: { type: "array", items: { type: "string" }, description: "讀不清楚、無法對應到給付項目字典、需要人工確認的地方" },
    },
    required: ["company", "code", "name", "version", "kind", "nature", "category", "unit", "currency", "coverage_to", "pay_terms", "notes", "benefits", "warnings"],
  },
});

function productPrompt(items: { code: string; name: string; unit_label: string }[], company: string) {
  return `你是台灣壽險商品分析師。請閱讀這份${company || ""}保險商品條款，用 save_product 工具輸出知識庫資料。

規則：
1. 給付項目只能用下列字典（item_code｜名稱｜單位）。條款中的給付若找不到對應項目，不要硬套，寫進 warnings。
${items.map((i) => `${i.code}｜${i.name}｜${i.unit_label}`).join("\n")}
2. 金額換算成「每 1 個保額單位」：例如每萬元保額身故給付保額，amount=10000；每單位住院日額 1,200 元，amount=1200；保額的 0.3% 每日，unit=萬 時 amount=30。
3. 金額隨保單年度或年齡改變時拆成多列，用 from_year/to_year、from_age/to_age 標示區間。
4. 「取保額、保費總和、保價金較大者」這類，填保額那一列並 min_label=true，cond 說明。
5. 以「已繳保費總和」計算的給付，basis=paid_premium，amount 填倍數。
6. 文字用繁體中文、台灣用語，簡短白話。
7. 不確定的地方寧可寫進 warnings，不要猜。

參考範例（富邦人壽新平準終身壽險 XWS5 的其中幾列）：
{"item_code":"death","basis":"unit","amount":10000,"min_label":true,"cond":"取保額、年繳保費總和、保價金三者最大值","max_times":"","clause":"第15條"}
{"item_code":"elderly_hosp","basis":"unit","amount":30,"from_age":69,"min_label":false,"cond":"保險年齡屆滿 69 歲起因疾病或傷害住院，每日保額 0.3%","max_times":"累計最多保額 50%","clause":"第13條"}`;
}

// ---------- 費率表 ----------
const rateTool = {
  name: "save_rates",
  description: "把費率表整理成 年齡／男／女 的數字表",
  input_schema: {
    type: "object",
    properties: {
      code: { type: "string", description: "費率表上的商品代號（如有）" },
      table_unit: { type: "string", description: "費率表標示的計價單位，例 每萬元保額、每單位、每千元" },
      unit: { type: "string", enum: ["萬", "單位", "計劃", "附加"], description: "對應的保額單位" },
      rate_mode: { type: "string", enum: ["level", "attained", "none"], description: "依投保年齡、整期固定 level；每年依到達年齡調整（一年期、自然費率）attained；沒有可用的費率表 none" },
      modal_factors: {
        type: ["object", "null"],
        description: "費率表註明的繳別係數，沒寫就 null",
        properties: { 半年繳: { type: "number" }, 季繳: { type: "number" }, 月繳: { type: "number" } },
      },
      tables: {
        type: "array",
        description: "每個繳費年期（或計劃別）一張表。費率是年繳、每 1 個保額單位的保費（元）。只有一種性別欄位時男女填同一個數字",
        items: {
          type: "object",
          properties: {
            term: { type: "string", description: "繳費年期，例 20年、6年、95歲、1年；有計劃別時寫 計劃一 等" },
            rows: { type: "array", description: "[投保年齡, 男性費率, 女性費率]", items: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 } },
          },
          required: ["term", "rows"],
        },
      },
      warnings: { type: "array", items: { type: "string" } },
    },
    required: ["table_unit", "unit", "rate_mode", "tables", "warnings"],
  },
};

const RATE_PROMPT = `請閱讀這份保險商品費率表，用 save_rates 工具輸出。
規則：
1. 每個繳費年期一張表，每列 [投保年齡, 男, 女]，數字照抄、不要四捨五入，千分位逗號去掉。
2. 年繳費率；若表上同時有月繳／季繳等欄位，只取年繳，係數另外填 modal_factors。
3. 表上有「職業等級」「計劃別」等多個維度時，取第 1 類職業、各計劃各一張表，並在 warnings 說明。
4. 不確定的格子不要猜，跳過並寫進 warnings。`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const db = adminClient();
  // 管理員登入（JWT），或排程／測試用的 x-cron-token
  const cron = req.headers.get("x-cron-token");
  if (cron !== null) {
    const { data: ok } = await db.rpc("check_reminder_token", { t: cron });
    if (!ok) return json({ error: "unauthorized" }, 401);
  } else {
    const auth = req.headers.get("authorization") ?? "";
    const { data: u } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (!u?.user || (await effectiveEmail(db, u.user)) !== ADMIN_EMAIL) return json({ error: "只有知識庫管理員可以使用" }, 403);
  }
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "伺服器尚未設定 ANTHROPIC_API_KEY" }, 503);

  const body = await req.json().catch(() => ({}));
  let clause = "", rate = "";
  try {
    clause = typeof body.clause_pdf === "string" ? body.clause_pdf : body.clause_url ? await fetchPdf(String(body.clause_url)) : "";
    rate = typeof body.rate_pdf === "string" ? body.rate_pdf : body.rate_url ? await fetchPdf(String(body.rate_url)) : "";
  } catch (e) { return json({ error: String((e as Error).message ?? e) }, 400); }
  if (!clause && !rate) return json({ error: "請至少上傳條款或費率表其中一份 PDF" }, 400);

  const { data: items } = await db.from("kb_benefit_items").select("code,name,unit_label").order("sort");
  const list = items ?? [];

  const [p, r] = await Promise.allSettled([
    clause ? claude(clause, productPrompt(list, String(body.company || "")), productTool(list.map((i) => i.code)), 12000) : Promise.resolve(null),
    rate ? claude(rate, RATE_PROMPT, rateTool, 16000) : Promise.resolve(null),
  ]);

  const out: Record<string, unknown> = { model: MODEL(), warnings: [] as string[] };
  const warn = out.warnings as string[];
  const usage = { input_tokens: 0, output_tokens: 0 };
  if (p.status === "fulfilled" && p.value) {
    out.product = p.value.data;
    usage.input_tokens += p.value.usage?.input_tokens ?? 0; usage.output_tokens += p.value.usage?.output_tokens ?? 0;
    if (p.value.truncated) warn.push("條款內容太長，AI 的回覆被截斷，給付項目可能不完整");
  } else if (p.status === "rejected") warn.push("條款讀取失敗：" + String(p.reason?.message ?? p.reason));
  if (r.status === "fulfilled" && r.value) {
    out.rates = r.value.data;
    usage.input_tokens += r.value.usage?.input_tokens ?? 0; usage.output_tokens += r.value.usage?.output_tokens ?? 0;
    if (r.value.truncated) warn.push("費率表太長，AI 的回覆被截斷，部分年齡可能缺漏");
  } else if (r.status === "rejected") warn.push("費率表讀取失敗：" + String(r.reason?.message ?? r.reason));
  out.usage = usage;
  if (!out.product && !out.rates) return json(out, 502);
  return json(out);
});
