// ============================================================
// 產險快速報價（LINE 對話流程）
// 帳戶 → 險種 → （車險）機車／汽車 → 強制／任意／強制＋任意 → 駕照 → 行照 → 電話 → 電子郵件（選填）→ 送出
// 進度存在 line_quote_sessions；送出後寫入 line_quote_requests，照片存私有空間 quote-docs，並通知負責的業務員
// ============================================================
// deno-lint-ignore-file no-explicit-any
export const ACCOUNTS = ["tpbu8544", "dkyp2377", "minnie0707"];
const PRODUCTS: Record<string, string> = { car: "車險", travel: "旅平險", personal: "個人險" };
const VEHICLES: Record<string, string> = { motorcycle: "機車", car: "汽車" };
const COVERAGES: Record<string, string> = { compulsory: "強制險", voluntary: "任意險", both: "強制＋任意" };
const TIMEOUT_MIN = 30;
const ADMIN = "dkyp2377";

type Msg = Record<string, unknown>;
const pb = (label: string, data: string, displayText = label) => ({ type: "action", action: { type: "postback", label, data, displayText } });
const ask = (text: string, items: unknown[]): Msg => ({ type: "text", text, quickReply: { items } });
const CANCEL = pb("取消", "q=cancel", "取消報價");
const PHOTO = [
  { type: "action", action: { type: "camera", label: "拍照" } },
  { type: "action", action: { type: "cameraRoll", label: "從相簿選" } },
  CANCEL,
];

export const isQuoteStart = (t: string) => ["產險快速報價", "快速報價", "報價"].includes((t || "").trim().replace(/\s+/g, ""));

function accountStep(): Msg[] {
  return [ask("您好，這裡是東石產險快速報價 🚗\n請先選擇服務您的業務帳戶：", [...ACCOUNTS.map((a) => pb(a, `q=acct&v=${a}`)), CANCEL])];
}
function productStep(): Msg[] {
  return [ask("請選擇要報價的險種：", [...Object.entries(PRODUCTS).map(([k, l]) => pb(l, `q=prod&v=${k}`)), CANCEL])];
}
function vehicleStep(): Msg[] {
  return [ask("請選擇車種：", [...Object.entries(VEHICLES).map(([k, l]) => pb(l, `q=veh&v=${k}`)), CANCEL])];
}
function coverageStep(): Msg[] {
  return [ask("請選擇要投保的項目：", [...Object.entries(COVERAGES).map(([k, l]) => pb(l, `q=cov&v=${k}`)), CANCEL])];
}
const licenseStep = (): Msg[] => [ask("請上傳「駕照」照片（正面，字要清楚）📷", PHOTO)];
const regStep = (): Msg[] => [ask("請上傳「行照」照片（正面，字要清楚）📷", PHOTO)];
const phoneStep = (): Msg[] => [ask("請輸入聯絡電話（例：0912345678）", [CANCEL])];
const emailStep = (): Msg[] => [ask("請輸入電子郵件（選填，報價單可寄到信箱）", [pb("略過", "q=email&v=skip", "略過電子郵件"), CANCEL])];

export async function handleQuote(ctx: {
  db: any; ev: any; lineUserId: string; token: string;
  reply: (msgs: Msg[]) => Promise<unknown>; push: (to: string, msgs: Msg[]) => Promise<unknown>;
}): Promise<boolean> {
  const { db, ev, lineUserId, reply } = ctx;
  const text: string | null = ev.type === "message" && ev.message?.type === "text" ? String(ev.message.text || "").trim() : null;
  const postback: URLSearchParams | null = ev.type === "postback" ? new URLSearchParams(ev.postback?.data || "") : null;
  const image = ev.type === "message" && ev.message?.type === "image" ? ev.message : null;

  if ((text && isQuoteStart(text)) || postback?.get("q") === "start") {
    await saveSession(db, lineUserId, "acct", {});
    await reply(accountStep());
    return true;
  }

  const { data: s } = await db.from("line_quote_sessions").select("*").eq("line_user_id", lineUserId).maybeSingle();
  const q = postback?.get("q");
  if (!s) {
    if (q && q !== "start") { await reply([{ type: "text", text: "報價流程已結束或逾時，請點選單的「產險快速報價」重新開始。" }]); return true; }
    return false;
  }
  if (Date.now() - new Date(s.updated_at).getTime() > TIMEOUT_MIN * 60_000) {
    await db.from("line_quote_sessions").delete().eq("line_user_id", lineUserId);
    if (q || image) { await reply([{ type: "text", text: "報價流程閒置超過 30 分鐘已自動取消，請點選單的「產險快速報價」重新開始。" }]); return true; }
    return false;
  }
  if (q === "cancel" || (text && ["取消", "取消報價", "結束"].includes(text))) {
    await db.from("line_quote_sessions").delete().eq("line_user_id", lineUserId);
    await reply([{ type: "text", text: "已取消報價。需要時再點選單的「產險快速報價」即可。" }]);
    return true;
  }
  const data = s.data || {};
  const v = postback?.get("v") || "";

  switch (s.step) {
    case "acct":
      if (q === "acct" && ACCOUNTS.includes(v)) { await saveSession(db, lineUserId, "prod", { ...data, account: v }); await reply(productStep()); }
      else await reply([{ type: "text", text: "請點下方按鈕選擇業務帳戶。" }, ...accountStep()]);
      return true;
    case "prod":
      if (q === "prod" && PRODUCTS[v]) {
        if (v !== "car") {
          await saveSession(db, lineUserId, "phone", { ...data, product: v });
          await reply([{ type: "text", text: `${PRODUCTS[v]}的線上報價流程準備中，先留下聯絡方式，業務員會盡快與您聯繫。` }, ...phoneStep()]);
        } else { await saveSession(db, lineUserId, "veh", { ...data, product: v }); await reply(vehicleStep()); }
      } else await reply(productStep());
      return true;
    case "veh":
      if (q === "veh" && VEHICLES[v]) { await saveSession(db, lineUserId, "cov", { ...data, vehicle: v }); await reply(coverageStep()); }
      else await reply(vehicleStep());
      return true;
    case "cov":
      if (q === "cov" && COVERAGES[v]) { await saveSession(db, lineUserId, "license", { ...data, coverage: v }); await reply(licenseStep()); }
      else await reply(coverageStep());
      return true;
    case "license":
    case "reg": {
      if (!image) { await reply([{ type: "text", text: "請上傳照片（可以直接拍照或從相簿選）。" }, ...(s.step === "license" ? licenseStep() : regStep())]); return true; }
      const path = await storeImage(ctx, image.id, data.account, s.step);
      if (!path) { await reply([{ type: "text", text: "照片接收失敗，請再傳一次。" }]); return true; }
      if (s.step === "license") { await saveSession(db, lineUserId, "reg", { ...data, license: path }); await reply([{ type: "text", text: "已收到駕照 ✅" }, ...regStep()]); }
      else { await saveSession(db, lineUserId, "phone", { ...data, registration: path }); await reply([{ type: "text", text: "已收到行照 ✅" }, ...phoneStep()]); }
      return true;
    }
    case "phone": {
      const digits = (text || "").replace(/[\s\-()（）]/g, "").replace(/^\+886/, "0");
      if (!/^0\d{8,9}$/.test(digits)) { await reply([{ type: "text", text: "電話格式看起來不對，請輸入例如 0912345678 或 0223456789。" }, ...phoneStep()]); return true; }
      await saveSession(db, lineUserId, "email", { ...data, phone: digits });
      await reply(emailStep());
      return true;
    }
    case "email": {
      let email = "";
      if (q === "email" && v === "skip") email = "";
      else if (text && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) email = text;
      else { await reply([{ type: "text", text: "電子郵件格式看起來不對，請重新輸入，或按「略過」。" }, ...emailStep()]); return true; }
      await finish(ctx, { ...data, email });
      return true;
    }
  }
  return false;
}

async function saveSession(db: any, lineUserId: string, step: string, data: unknown) {
  await db.from("line_quote_sessions").upsert({ line_user_id: lineUserId, step, data, updated_at: new Date().toISOString() }, { onConflict: "line_user_id" });
}

async function ownerOf(db: any, account: string): Promise<string | null> {
  const { data } = await db.rpc("quote_owner_by_account", { acct: account });
  return data || null;
}

async function storeImage(ctx: { db: any; token: string; lineUserId: string }, messageId: string, account: string, kind: string): Promise<string | null> {
  const res = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, { headers: { Authorization: `Bearer ${ctx.token}` } });
  if (!res.ok) return null;
  const type = (res.headers.get("content-type") || "image/jpeg").split(";")[0];
  const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
  const owner = (await ownerOf(ctx.db, account)) || "unassigned";
  const path = `${owner}/${new Date().toISOString().slice(0, 10)}/${ctx.lineUserId.slice(-8)}-${kind}-${Date.now()}.${ext}`;
  const { error } = await ctx.db.storage.from("quote-docs").upload(path, new Uint8Array(await res.arrayBuffer()), { contentType: type });
  return error ? null : path;
}

async function finish(ctx: any, d: any) {
  const { db, lineUserId, reply, push, token } = ctx;
  const owner = await ownerOf(db, d.account);
  let name = "";
  try {
    const p = await fetch(`https://api.line.me/v2/bot/profile/${lineUserId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (p.ok) name = (await p.json()).displayName || "";
  } catch { /* 取不到暱稱不影響 */ }
  const row = {
    line_user_id: lineUserId, line_display_name: name, agent_account: d.account, owner, product: d.product,
    vehicle_type: d.vehicle || null, coverage: d.coverage || null, license_path: d.license || null,
    registration_path: d.registration || null, phone: d.phone, email: d.email || null,
  };
  const { error } = await db.from("line_quote_requests").insert(row);
  if (error) { await reply([{ type: "text", text: "送出時發生問題，請稍後再試一次，或直接留言給我們。" }]); return; }
  await db.from("line_quote_sessions").delete().eq("line_user_id", lineUserId);

  const summary = [
    `險種：${PRODUCTS[d.product]}`,
    d.vehicle ? `車種：${VEHICLES[d.vehicle]}` : "",
    d.coverage ? `投保：${COVERAGES[d.coverage]}` : "",
    `電話：${d.phone}`,
    d.email ? `電子郵件：${d.email}` : "",
  ].filter(Boolean).join("\n");
  await reply([{ type: "text", text: `✅ 已收到您的報價需求！\n\n${summary}\n\n業務員（${d.account}）會盡快與您聯繫，謝謝。` }]);

  let target = owner;
  let note = "";
  if (!target || !(await lineOf(db, target))) { target = await ownerOf(db, ADMIN); note = `\n（指定帳戶 ${d.account} 尚未綁定 LINE，轉給管理員）`; }
  const to = target && await lineOf(db, target);
  if (!to) return;
  const link = async (path: string | null) => {
    if (!path) return "";
    const { data } = await db.storage.from("quote-docs").createSignedUrl(path, 7 * 24 * 3600);
    return data?.signedUrl || "";
  };
  const [lic, reg] = await Promise.all([link(d.license), link(d.registration)]);
  await push(to, [{ type: "text", text:
    `🔔 新的產險報價需求${note}\n客戶：${name || "（未取得暱稱）"}\n${summary}` +
    (lic ? `\n\n駕照：${lic}` : "") + (reg ? `\n\n行照：${reg}` : "") +
    (lic || reg ? "\n\n（照片連結 7 天內有效，請勿轉傳）" : "") }]);
}

async function lineOf(db: any, owner: string): Promise<string | null> {
  const { data } = await db.from("line_links").select("line_user_id").eq("owner", owner).maybeSingle();
  return data?.line_user_id || null;
}
