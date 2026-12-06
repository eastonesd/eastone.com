// ============================================================
// 保障一頁：一個家庭的保障，一頁看懂（主人 115/12/06）
// 網址：onepage.html?family=<家族ID> 或 onepage.html?id=<客戶ID>
// 每個人：身故、意外、癌症、重大傷病、住院、實支、失能、長照八格，沒有的標紅「缺口」
// 下面：未來 12 個月的繳費日曆。所有數字來自 kbCompute（與健診報告同一份計算），不另外計算。
// 不放稅務（稅務屬家族資產健診，A8 以上另做）。
// ============================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => Math.round(Number(n) || 0).toLocaleString();
const roc = (iso) => { const [y, m, d] = String(iso).split("-").map(Number); return `${y - 1911}/${m}/${d}`; };

// 八格：依序找第一個有值的給付項目；都沒有就是缺口
const TILES = [
  { key: "death", label: "身故", codes: ["death"], hint: "家人能拿到的保險金" },
  { key: "acc", label: "意外身故", codes: ["acc_death"], hint: "意外時再加給" },
  { key: "cancer", label: "罹癌一次金", codes: ["cancer_major"], hint: "確診就給" },
  { key: "major", label: "重大傷病／重疾", codes: ["major_injury", "critical_illness", "specific_lump"], hint: "確診就給" },
  { key: "hosp", label: "住院日額", codes: ["hosp_daily"], hint: "每住一天" },
  { key: "misc", label: "實支實付", codes: ["misc_limit", "room_limit"], hint: "醫療雜費上限" },
  { key: "dis", label: "失能", codes: ["dis_monthly", "dis_lump", "tpd", "acc_disability"], hint: "失去工作能力" },
  { key: "ltc", label: "長期照顧", codes: ["ltc_monthly", "ltc_lump", "ltc_yearly"], hint: "需要被照顧時" },
];
const PERIODS = { 年繳: 1, 半年繳: 2, 季繳: 4, 月繳: 12 };

function tile(RES, t) {
  const code = t.codes.find((c) => RES.values[c]);
  const v = code && RES.values[code];
  if (!v) return `<div class="op-t gap"><span>${esc(t.label)}</span><b>缺口</b><small>${esc(t.hint)}</small></div>`;
  const amt = v.item.pay_type === "flag" ? "有" : `${v.min ? "至少 " : ""}${money(v.total)}`;
  const unit = v.item.pay_type === "flag" ? "" : v.item.unit_label || "";
  const lbl = code !== t.codes[0] ? v.item.name : t.label;
  return `<div class="op-t"><span>${esc(lbl)}</span><b>${amt}<em>${esc(unit)}</em></b><small>${esc(t.hint)}</small></div>`;
}

// 未來 12 個月的繳費：每張保單依生效日與繳別推算
function schedule(person, RES, today) {
  const byPolicy = new Map();
  RES.contracts.forEach((ct) => {
    if (ct.pending || !ct.paying) return;
    const k = `${ct.holderId}|${ct.policyIndex}`;
    const d = 1 - (ct.discount || 0) / 100;
    const p = byPolicy.get(k) || { company: ct.company, policy_no: ct.policy_no, mode: ct.pay_mode, eff: ct.effective, currency: ct.currency, annual: 0, annualTwd: 0, payYears: 0 };
    p.payYears = p.payYears === null || ct.payYears == null ? null : Math.max(p.payYears, ct.payYears); // 整張保單繳到最久的那一項
    p.annual += ct.annualPremium * d;
    p.annualTwd += ct.annualPremium * d * (ct.fxRate ?? 1);
    byPolicy.set(k, p);
  });
  const end = new Date(today); end.setFullYear(end.getFullYear() + 1);
  const out = [];
  byPolicy.forEach((p) => {
    if (!p.eff) return;
    const n = PERIODS[p.mode] || 1;
    const step = 12 / n;
    const e = new Date(p.eff + "T00:00:00");
    for (let i = 0; i < 12 * 80; i += step) {
      const dt = new Date(e.getFullYear(), e.getMonth() + i, e.getDate());
      if (dt > end) break;
      if (p.payYears != null && Math.floor(i / 12) + 1 > p.payYears) break; // 繳費期滿（含躉繳）就不再列
      if (dt < today) continue;
      out.push({ date: kbIso(dt), who: person, company: p.company, policy_no: p.policy_no, mode: p.mode, amt: p.annual / n, twd: p.annualTwd / n, currency: p.currency });
    }
  });
  return out;
}

document.addEventListener("DOMContentLoaded", async () => {
  await requireLogin("../");
  const q = new URLSearchParams(location.search);
  const famId = q.get("family"), oneId = (q.get("id") || "").toUpperCase();
  if (famId) $("op-back").href = `family.html#${encodeURIComponent(famId)}`;
  try {
    const [all, , fx] = await Promise.all([clientList(), KB.load(), kbFetchFx()]);
    let title = "", members = [];
    if (famId) {
      const [{ data: fam }, { data: mem }, { data: ppl }] = await Promise.all([
        sb.from("families").select("*").eq("id", famId).maybeSingle(),
        sb.from("family_members").select("*").eq("family_id", famId),
        sb.from("fo_people").select("*"),
      ]);
      if (!fam) throw new Error("查無此家族");
      title = fam.name;
      (mem || []).forEach((m) => {
        const p = (ppl || []).find((x) => x.id === m.person_id);
        const c = p && p.client_id && all.find((x) => x.id === p.client_id);
        if (c) members.push({ client: c, role: m.title || "" });
      });
    } else {
      const c = all.find((x) => x.id === oneId);
      if (!c) throw new Error("查無此客戶");
      title = c.name; members = [{ client: c, role: "" }];
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let pays = [], totalYear = 0;
    const people = members.map(({ client, role }) => {
      const RES = kbCompute({ allClients: all, insured: client, fx });
      pays = pays.concat(schedule(client.name, RES, today));
      totalYear += RES.premium.nextYear;
      const gaps = TILES.filter((t) => !t.codes.some((c) => RES.values[c])).length;
      const pending = RES.contracts.some((c) => c.pending || !c.product);
      return `<section class="op-p">
        <header><div class="op-av">${esc((client.name || "?").slice(0, 1))}</div>
          <div><b>${esc(client.name)}</b><span>${esc(role)}${role ? "・" : ""}${RES.contracts.filter((c) => !c.pending).length} 項保障・每年保費約 ${money(RES.premium.nextYear)} 元</span></div>
          ${gaps ? `<i class="op-gapn">${gaps} 個缺口</i>` : `<i class="op-ok">八項齊全</i>`}</header>
        <div class="op-tiles">${TILES.map((t) => tile(RES, t)).join("")}</div>
        ${pending ? `<p class="op-note">有保單資料待確認，數字可能偏低。</p>` : ""}
      </section>`;
    });
    pays.sort((a, b) => a.date.localeCompare(b.date));
    $("op").innerHTML = `
      <header class="op-head">
        <div><span class="op-eye">EASTONE｜保障一頁</span><h1>${esc(title)}${famId ? " 家" : ""}的保障</h1>
          <p>${roc(kbIso(today))} 製表・${members.length} 位家人・全家每年保費約 <b>${money(totalYear)}</b> 元<small>（不含躉繳與已繳清）</small></p></div>
      </header>
      ${people.length ? `<div class="op-people">${people.join("")}</div>` : `<p class="op-loading">這個家族的成員還沒有連結客戶資料。</p>`}
      <section class="op-pay"><h2>未來 12 個月繳費</h2>
        ${pays.length ? `<table><tbody>${pays.map((p) => `<tr><td>${roc(p.date)}</td><td>${esc(p.who)}</td><td>${esc(p.company)}<small>${esc(p.policy_no || "")}・${esc(p.mode)}</small></td>
          <td class="num">${p.currency !== "TWD" ? `${money(p.amt)} ${esc(p.currency)}<small>≈ ${money(p.twd)} 元</small>` : `${money(p.amt)} 元`}</td></tr>`).join("")}</tbody></table>`
          : `<p class="op-note">未來 12 個月沒有要繳的保費。</p>`}
      </section>
      <footer class="op-foot">依已建檔的保單整理，僅供參考；實際給付以保險契約條款及保險公司核定為準。外幣依最新匯率換算。</footer>`;
    $("op-print").addEventListener("click", () => window.print());
  } catch (e) {
    $("op").innerHTML = `<p class="op-loading">產生失敗：${esc(e.message || e)}</p>`;
  }
});
