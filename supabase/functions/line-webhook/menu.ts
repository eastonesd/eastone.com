// ============================================================
// LINE「我的東石」按鈕卡片選單（115/12/08）：客戶全程用按的，不用打字
//   首頁卡片 → 我的保單／強制險保險證／理賠／契約變更／財經日報／找顧問
//   強制險保險證：每輛車一張卡片，按「傳保險證給我」→ 保險證圖片直接傳進聊天室
// 只有客戶專區帳號綁定過 LINE 的客戶看得到自己的資料（line_client_summary）
// ============================================================
const NAVY = "#1B2A4A", GOLD = "#B8892B", CREAM = "#FBF8F0", INK = "#16213A", MUTED = "#8A93A6";
const MY = "https://eastonesd.github.io/eastone.com/my/";
const REPORT_BASE = "https://raw.githubusercontent.com/eastonesd/eastone.com/daily-report";

export type Car = { id: number; plate?: string; vehicle_type?: string; cert?: string; company?: string; policy_no?: string; start?: string; end?: string };
export type Summary = { name?: string; life: { policy_no?: string; company?: string; name?: string; status?: string; insured?: string }[]; cars: Car[] };

const roc = (d?: string) => (d && /^\d{4}-\d\d-\d\d$/.test(d) ? `${+d.slice(0, 4) - 1911}/${d.slice(5, 7)}/${d.slice(8, 10)}` : "—");
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const days = (d?: string) => (d ? Math.round((Date.parse(d) - Date.parse(today())) / 864e5) : NaN);

function header(title: string, sub: string) {
  return {
    type: "box", layout: "vertical", backgroundColor: NAVY, paddingAll: "18px", spacing: "xs",
    contents: [
      { type: "text", text: "EASTONE FAMILY OFFICE", size: "xxs", color: GOLD, weight: "bold" },
      { type: "text", text: title, size: "xl", color: "#FFFFFF", weight: "bold" },
      { type: "text", text: sub, size: "xs", color: "#C9CFDB", wrap: true },
    ],
  };
}
// deno-lint-ignore no-explicit-any
function tile(icon: string, label: string, action: any) {
  return {
    type: "box", layout: "vertical", flex: 1, backgroundColor: CREAM, cornerRadius: "12px", paddingAll: "12px",
    borderColor: "#E6DECB", borderWidth: "1px", spacing: "xs", action,
    contents: [
      { type: "text", text: icon, size: "xl", align: "center" },
      { type: "text", text: label, size: "sm", weight: "bold", color: INK, align: "center" },
    ],
  };
}
const pb = (data: string, label: string) => ({ type: "postback", data, label, displayText: label });
const msg = (text: string, label: string) => ({ type: "message", text, label });

export function homeFlex(name?: string) {
  const row = (a: unknown, b: unknown) => ({ type: "box", layout: "horizontal", spacing: "sm", contents: [a, b] });
  return {
    type: "flex", altText: "我的東石",
    contents: {
      type: "bubble", size: "mega",
      header: header("我的東石", name ? `${name} 您好，按一下就能查` : "按一下就能查，不用打字"),
      body: {
        type: "box", layout: "vertical", spacing: "sm", paddingAll: "14px",
        contents: [
          row(tile("📋", "我的保單", pb("m=pol", "我的保單")), tile("🚗", "強制險保險證", pb("m=cars", "強制險保險證"))),
          row(tile("🏥", "理賠", msg("理賠服務", "理賠")), tile("✍️", "契約變更", msg("契約變更", "契約變更"))),
          row(tile("📈", "財經日報", pb("m=daily", "財經日報")), tile("💬", "找顧問", msg("我想找顧問", "找顧問"))),
        ],
      },
      footer: {
        type: "box", layout: "vertical", paddingAll: "12px",
        contents: [{ type: "button", style: "link", height: "sm", color: GOLD, action: { type: "uri", label: "開啟客戶專區", uri: MY } }],
      },
    },
  };
}

export function notLinkedFlex() {
  return {
    type: "flex", altText: "請先連結您的帳號",
    contents: {
      type: "bubble",
      header: header("先連結您的帳號", "連結一次，之後在 LINE 按一下就能查保單和保險證"),
      body: {
        type: "box", layout: "vertical", spacing: "sm", paddingAll: "16px",
        contents: [
          { type: "text", wrap: true, size: "sm", color: INK, text: "1. 按下方按鈕登入客戶專區（第一次請用顧問給的邀請碼註冊）" },
          { type: "text", wrap: true, size: "sm", color: INK, text: "2. 在「保單資料」按「收財經日報」，把畫面上的 8 碼傳到這裡" },
          { type: "text", wrap: true, size: "xs", color: MUTED, text: "完成後再按一次「我的東石」就好。" },
        ],
      },
      footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: GOLD, action: { type: "uri", label: "登入客戶專區", uri: MY } }] },
    },
  };
}

export function carsFlex(s: Summary) {
  if (!s.cars.length) return { type: "text", text: "目前沒有您的車險紀錄。若您有投保，請按「找顧問」，我們幫您確認。" };
  const bubbles = s.cars.slice(0, 10).map((c) => {
    const n = days(c.end), st = days(c.start);
    const [label, color] = st > 0 ? [`${roc(c.start)} 起生效`, GOLD] : n < 0 ? ["已到期", "#B4452F"] : n <= 30 ? [`剩 ${n} 天到期`, GOLD] : ["有效中", "#2E7552"];
    const kv = (k: string, v: string) => ({ type: "box", layout: "horizontal", contents: [
      { type: "text", text: k, size: "xs", color: MUTED, flex: 2 }, { type: "text", text: v, size: "sm", color: INK, weight: "bold", flex: 5, wrap: true }] });
    return {
      type: "bubble", size: "kilo",
      header: { type: "box", layout: "vertical", backgroundColor: NAVY, paddingAll: "14px", contents: [
        { type: "text", text: "強制汽車責任保險", size: "xxs", color: GOLD, weight: "bold" },
        { type: "text", text: c.plate || "—", size: "xxl", color: "#FFFFFF", weight: "bold" },
        { type: "text", text: (c.vehicle_type || "").replace(/^\d+\s*/, "") || " ", size: "xs", color: "#C9CFDB" }] },
      body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "14px", contents: [
        { type: "text", text: label, size: "sm", weight: "bold", color },
        kv("保險公司", c.company || "—"), kv("保險證號", c.policy_no || "—"), kv("保險期間", `${roc(c.start)}～${roc(c.end)}`)] },
      footer: { type: "box", layout: "vertical", contents: [c.cert
        ? { type: "button", style: "primary", color: GOLD, action: pb(`m=cert&id=${c.id}`, "傳保險證給我") }
        : { type: "button", style: "secondary", action: msg(`請幫我上傳 ${c.plate || ""} 的強制險保險證`, "請顧問上傳保險證") }] },
    };
  });
  return { type: "flex", altText: "我的強制險保險證", contents: { type: "carousel", contents: bubbles } };
}

export function policiesFlex(s: Summary) {
  const lines = s.life.slice(0, 8).map((p) => ({
    type: "box", layout: "vertical", paddingTop: "6px", contents: [
      { type: "text", text: p.name || "（商品名稱未建檔）", size: "sm", weight: "bold", color: INK, wrap: true },
      { type: "text", text: [p.company, p.insured && `被保險人 ${p.insured}`, p.status].filter(Boolean).join("・"), size: "xs", color: MUTED, wrap: true }] }));
  const carLine = s.cars.length ? [{ type: "text", text: `🚗 車險 ${s.cars.length} 張：${s.cars.map((c) => c.plate).filter(Boolean).join("、")}`, size: "sm", color: INK, wrap: true, margin: "md" }] : [];
  return {
    type: "flex", altText: "我的保單",
    contents: {
      type: "bubble", size: "mega",
      header: header("我的保單", `壽險 ${s.life.length} 張・產險 ${s.cars.length} 張`),
      body: { type: "box", layout: "vertical", paddingAll: "14px", contents: [
        ...(lines.length ? lines : [{ type: "text", text: "目前沒有建檔的壽險保單。", size: "sm", color: MUTED }]),
        ...(s.life.length > 8 ? [{ type: "text", text: `…還有 ${s.life.length - 8} 張，請到客戶專區看完整內容`, size: "xs", color: MUTED, margin: "sm" }] : []),
        ...carLine] },
      footer: { type: "box", layout: "horizontal", spacing: "sm", contents: [
        { type: "button", style: "secondary", height: "sm", action: pb("m=cars", "強制險保險證") },
        { type: "button", style: "primary", color: GOLD, height: "sm", action: { type: "uri", label: "完整內容", uri: MY } }] },
    },
  };
}

// 最近一份財經日報（週末、假日往前找）
export async function latestReport() {
  for (let i = 0; i < 5; i++) {
    const d = new Date(Date.now() + 8 * 3600e3 - i * 864e5).toISOString().slice(0, 10);
    const image = `${REPORT_BASE}/market-${d}.jpg`;
    try { if ((await fetch(image, { method: "HEAD" })).ok) return { image, preview: `${REPORT_BASE}/market-${d}-preview.jpg` }; } catch { /* 下一天 */ }
  }
  return null;
}
