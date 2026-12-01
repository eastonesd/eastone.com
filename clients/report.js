// ============================================================
// EASTONE｜保障內容健診報告（A4 直式，可下載 PDF 或直接列印）
// 網址：report.html?id=<被保人的客戶ID>
// 依顧問規格排版（醫療前中後合併一頁）；有理財保單時，在保費配置後多一頁「理財保單」。
// 每一節固定頁數：多數一節一頁（放不下就整節等比縮小），未來節點最多兩頁，條款重點不限頁數（自動分頁）。
// 結論頁固定落在單數頁（必要時前面補一頁健診筆記）。
// 所有數字都來自 kbCompute（同一份計算結果），不另外計算。
// ============================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => Math.round(Number(n) || 0).toLocaleString();
const AGENT_KEY = "eastone.policy.agent";
const DEFAULT_CONTACT = "0905-418-319"; // 封面聯絡方式預設值

// 保障六大領域（第 4 頁）與每個給付項目的歸屬
const ATLAS = [
  { key: "duty", name: "人生責任", desc: "身故與家庭責任", items: ["death", "tpd", "funeral", "acc_death", "cancer_death"] },
  { key: "medical", name: "醫療", desc: "住院、雜費、手術、門診", items: ["hosp_daily", "hosp_nursing", "surgery_nursing", "post_discharge", "surgery_in", "surgery_out", "elderly_hosp", "room_limit", "misc_limit", "reimb_surgery_in", "reimb_surgery_out", "acc_reimb", "acc_hosp"] },
  { key: "critical", name: "重大疾病", desc: "癌症、重大傷病、特定疾病", items: ["cancer_major", "cancer_minor", "cancer_hosp", "cancer_post", "cancer_outpatient", "cancer_chemo", "cancer_radio", "cancer_surgery", "cancer_surgery_out", "cancer_target", "cancer_care", "cancer_reimb_in", "cancer_reimb_out", "major_injury", "critical_illness", "specific_lump", "specific_monthly", "specific_yearly"] },
  { key: "accident", name: "意外", desc: "意外身故、傷害與失能", items: ["acc_death", "acc_disability", "acc_reimb", "acc_hosp"] },
  { key: "income", name: "收入中斷", desc: "失能及定期生活給付", items: ["tpd", "acc_disability", "dis_lump", "dis_monthly", "dis_yearly"] },
  { key: "ltc", name: "長期照顧", desc: "一次金、月給付及年給付", items: ["ltc_lump", "ltc_monthly", "ltc_yearly"] },
];
// 保費配置（第 3 頁）：商品類別 → 分類
const PREMIUM_GROUPS = [
  { key: "life", name: "壽險與責任", color: "#1B2A4A", cats: ["壽險", "房貸壽險", "小額終老保險", "小額終老"] },
  { key: "medical", name: "醫療", color: "#3E6FA8", cats: ["醫療", "實支實付", "定期醫療", "終身醫療", "住院醫療", "自負額", "還本醫療", "實支醫療", "定額醫療", "定額", "手術", "骨折", "一次金"] },
  { key: "critical", name: "重大疾病・重大傷病・特定傷病", color: "#B8892B", cats: ["重大傷病", "重大疾病", "特定傷病", "癌症", "重疾", "重傷", "特傷", "防癌"] },
  { key: "accident", name: "意外", color: "#6E8FB5", cats: ["意外", "意外險", "傷害", "身故與失能"] },
  { key: "ltc", name: "失能長照", color: "#8C6A2A", cats: ["失能扶助", "長期照顧", "長照", "失智", "失能"] },
  { key: "wealth", name: "理財", color: "#C9B27A", cats: [] },
  { key: "other", name: "複合／未拆分", color: "#B7B2A6", cats: [] },
];

let RES = null, INSURED = null, AGENT2 = "";

document.addEventListener("DOMContentLoaded", async () => {
  await requireLogin("../");
  const id = (new URLSearchParams(location.search).get("id") || "").toUpperCase();
  $("rp-back").href = VIEW_OWNER ? `team.html?member=${encodeURIComponent(VIEW_OWNER)}` : `checkup.html?id=${encodeURIComponent(id)}`;
  if (VIEW_OWNER) sb.rpc("team_log", { p_owner: VIEW_OWNER, p_client: id, p_action: "report" }).then(() => {}, () => {});
  let agent = {};
  try { agent = JSON.parse(localStorage.getItem(AGENT_KEY) || "{}"); } catch { /* 沒存過 */ }
  try {
    const [all, , fx] = await Promise.all([clientList(), KB.load(), kbFetchFx()]);
    INSURED = all.find((c) => c.id === id);
    if (!INSURED) { $("rp-pages").innerHTML = `<p class="rp-loading">查無此客戶</p>`; return; }
    RES = kbCompute({ allClients: all, insured: INSURED, fx });
    // 業務員：先用這台裝置上次填的服務人員，沒有就用這位客戶最近一張保單上的服務人員
    if (!agent.name) {
      const withAgent = RES.contracts.filter((c) => !c.pending).map((c) => all.find((x) => x.id === c.holderId).policies[c.policyIndex].life.agent).find((a) => a && a.name);
      if (withAgent) agent = withAgent;
    }
    // 次要服務人員：這位被保人各張保單上設定的（去重）
    AGENT2 = [...new Set(RES.contracts.filter((c) => !c.pending).map((c) => { const L = all.find((x) => x.id === c.holderId).policies[c.policyIndex].life || {}; return L.agent2 && L.agent2.name; }).filter((n) => n && n !== agent.name))].join("、");
    $("rp-agent-name").value = agent.name || "";
    $("rp-agent-contact").value = agent.contact || DEFAULT_CONTACT;
    render();
    ["rp-agent-name", "rp-agent-contact"].forEach((k) => $(k).addEventListener("input", () => {
      document.querySelectorAll(".rp-agent-name").forEach((e) => (e.textContent = $("rp-agent-name").value || "—"));
      document.querySelectorAll(".rp-agent-contact").forEach((e) => (e.textContent = $("rp-agent-contact").value || "—"));
    }));
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    layoutPages();
    $("rp-print").disabled = false;
    $("rp-print").addEventListener("click", printReport);
    fitScreen();
    window.addEventListener("resize", fitScreen);
  } catch (err) {
    $("rp-pages").innerHTML = `<p class="rp-loading">報告產生失敗：${esc(err.message || err)}</p>`;
  }
});

function printReport() {
  try { localStorage.setItem(AGENT_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(AGENT_KEY) || "{}"), name: $("rp-agent-name").value.trim(), contact: $("rp-agent-contact").value.trim() })); } catch { /* 記不住也沒關係 */ }
  // 存 PDF 時的預設檔名
  const old = document.title;
  document.title = `EASTONE保障內容健診報告_${INSURED.name}_${RES.asOf}`;
  window.print();
  setTimeout(() => (document.title = old), 1000);
}

// ---------------- 排版：每頁固定一張 A4 ----------------
// data-fit：整節只能一頁，放不下就把內容等比縮小；data-flow="N"：可延伸成多頁（0＝不限），超過 N 頁才縮小
const MIN_ZOOM = 0.62;
const overflow = (pg) => {
  const b = pg.querySelector(".pg-body"), f = pg.querySelector(".pg-fit");
  return f.getBoundingClientRect().height > b.getBoundingClientRect().height + 0.5;
};
function shrinkToFit(pg) {
  const f = pg.querySelector(".pg-fit");
  let z = 1;
  f.style.zoom = "";
  while (overflow(pg) && z > MIN_ZOOM) { z = Math.round((z - 0.02) * 100) / 100; f.style.zoom = String(z); }
}
function contPage(first) {
  const pg = first.cloneNode(true);
  pg.removeAttribute("data-flow");
  pg.classList.add("cont");
  pg.querySelector(".pg-need")?.remove();
  const h = pg.querySelector(".pg-title h2");
  if (h) h.textContent += "（續）";
  pg.querySelector(".pg-fit").innerHTML = "";
  return pg;
}
// 一張條款卡太長、自己就超過一頁時，按條列拆成兩張
function splitItem(item) {
  const lis = [...item.querySelectorAll("li")];
  if (!item.classList.contains("rc") || lis.length < 2) return null;
  const a = item.cloneNode(true), b = item.cloneNode(true);
  const half = Math.ceil(lis.length / 2);
  [...a.querySelectorAll("li")].slice(half).forEach((li) => li.remove());
  [...b.querySelectorAll("li")].slice(0, half).forEach((li) => li.remove());
  const h = b.querySelector(".rc-h"); if (h) h.insertAdjacentHTML("beforeend", "<small>（續）</small>");
  return [a, b];
}
function paginate(first, zoom) {
  const items = [...first.querySelector(".pg-fit").children];
  const pages = [first];
  let pg = first, fit = pg.querySelector(".pg-fit");
  fit.innerHTML = ""; fit.style.zoom = zoom === 1 ? "" : String(zoom);
  while (items.length) {
    const it = items.shift();
    fit.appendChild(it);
    if (!overflow(pg)) continue;
    if (fit.children.length === 1) {          // 一個項目就塞不下一頁：能拆就拆
      const parts = splitItem(it);
      if (parts) { it.remove(); items.unshift(...parts); }
      continue;
    }
    it.remove();
    pg = contPage(first); fit = pg.querySelector(".pg-fit"); fit.style.zoom = zoom === 1 ? "" : String(zoom);
    pages[pages.length - 1].after(pg); pages.push(pg);
    items.unshift(it);
  }
  return pages;
}
function layoutPages() {
  const root = document.documentElement;
  const old = root.style.getPropertyValue("--rp-scale");
  root.style.setProperty("--rp-scale", "1");
  document.querySelectorAll(".page[data-fit]").forEach(shrinkToFit);
  document.querySelectorAll(".page[data-flow]").forEach((first) => {
    const max = Number(first.dataset.flow) || 0;
    const original = [...first.querySelector(".pg-fit").children].map((n) => n.cloneNode(true));
    let z = 1, pages = paginate(first, z);
    while (max && pages.length > max && z > MIN_ZOOM) {
      pages.slice(1).forEach((p) => p.remove());
      first.querySelector(".pg-fit").replaceChildren(...original.map((n) => n.cloneNode(true)));
      z = Math.round((z - 0.04) * 100) / 100;
      pages = paginate(first, z);
    }
    pages.forEach((p) => { if (overflow(p)) shrinkToFit(p); });
  });
  // 結論頁要落在單數頁：不是的話，前面補一頁健診筆記
  const all = () => [...document.querySelectorAll(".rp-pages > .page")];
  const end = document.querySelector(".page[data-key=end]");
  if (end && (all().indexOf(end) + 1) % 2 === 0) end.before(notesPage());
  all().forEach((p, i) => {
    const n = p.querySelector(".pg-num"); if (n) n.textContent = String(i + 1).padStart(2, "0");
    const f = p.querySelector(".pg-foot span:last-child"); if (f) f.textContent = i + 1;
  });
  if (old) root.style.setProperty("--rp-scale", old);
}
function notesPage() {
  const wrap = document.createElement("div");
  wrap.innerHTML = page("", "NOTES", "健診筆記", "", `<div class="notes-lines">${"<i></i>".repeat(22)}</div>`, { fit: true }).trim();
  return wrap.firstElementChild;
}

// 手機上把 A4 頁面縮到螢幕寬度
function fitScreen() {
  const w = Math.min(window.innerWidth - 16, 794);
  document.documentElement.style.setProperty("--rp-scale", (w / 794).toFixed(4));
}

// ---------------- 共用小工具 ----------------
const val = (code) => RES.values[code];
function valueText(v) {
  if (!v) return "—";
  if (v.item.pay_type === "flag") return "有";
  const range = v.hasLow && v.low !== v.total ? `${money(v.low)}～${money(v.total)}` : money(v.total);
  return `${v.min ? "至少 " : ""}${range}`;
}
function unitText(v) { return v && v.item.pay_type !== "flag" ? v.item.unit_label : ""; }
function sources(v) {
  return [...new Set(v.rows.map((r) => `${r.ct.code}`))].join("、");
}
function honorific(c) { return c.gender === "女" ? "女士" : c.gender === "男" ? "先生" : ""; }
function mask(no) { return String(no || ""); }

let pageNo = 0;
function page(num, eyebrow, title, need, body, opts = {}) {
  pageNo += 1;
  num = String(pageNo).padStart(2, "0");
  const attrs = opts.flow != null ? ` data-flow="${opts.flow}"` : " data-fit";
  return `<section class="page${opts.cls ? " " + opts.cls : ""}"${attrs}${opts.key ? ` data-key="${opts.key}"` : ""}>
    <header class="pg-head"><span>EASTONE｜保障內容健診報告</span><span>${esc(INSURED.name)}　${fmtDate(RES.asOf)}</span></header>
    <div class="pg-title">
      <div class="pg-num">${num}</div>
      <div><div class="pg-eyebrow">${eyebrow}</div><h2>${title}</h2></div>
    </div>
    ${need ? `<div class="pg-need">${need}</div>` : ""}
    <div class="pg-body"><div class="pg-fit">${body}</div></div>
    <footer class="pg-foot"><span>本報告依已提供之保單資料整理，僅供說明參考，非理賠承諾；實際給付以保險契約條款及保險公司核定為準。</span><span>${pageNo}</span></footer>
  </section>`;
}

function valueCard(code, opts = {}) {
  const v = val(code);
  const item = v ? v.item : KB.item(code);
  if (!item) return "";
  return `<div class="vc${v ? "" : " empty"}">
    <div class="vc-name">${esc(opts.label || item.name)}</div>
    <div class="vc-val">${v ? valueText(v) : "—"}<small>${v ? esc(unitText(v)) : ""}</small></div>
    ${v ? `<div class="vc-src">來源 ${esc(sources(v))}</div>` : `<div class="vc-src">目前沒有對應保障</div>`}
    ${v && v.item.pay_type === "limit" && v.rows.length > 1 ? `<div class="vc-warn">多張限額合計，實際依理賠協調</div>` : ""}
  </div>`;
}
function phaseCards(phase, extraFilter) {
  const list = Object.values(RES.values).filter((v) => v.item.phase === phase && v.item.pay_type !== "flag" && (!extraFilter || extraFilter(v)))
    .sort((a, b) => a.item.sort - b.item.sort);
  return list.length ? `<div class="vc-grid">${list.map((v) => valueCard(v.item.code)).join("")}</div>`
    : `<div class="rp-empty">目前已建檔的保單中，沒有這個階段的對應保障${RES.contracts.some((c) => c.pending || !c.product) ? "（尚有保單資料待確認）" : ""}。</div>`;
}

// 醫療前中後：「前」固定列出六項（沒有也顯示，方便看出缺口）；「中」「後」分組，只列有保障的項目
const MED_BEFORE = ["major_injury", "critical_illness", "specific_lump", "selected_illness", "cancer_minor", "cancer_major"];
const MED_DURING = [
  ["住院醫療・定額", ["hosp_daily", "hosp_nursing", "elderly_hosp"]],
  ["住院醫療・實支", ["room_limit", "misc_limit"]],
  ["手術", ["surgery_in", "surgery_out", "surgery_nursing", "reimb_surgery_in", "reimb_surgery_out"]],
  ["意外住院醫療", ["acc_hosp", "acc_reimb", "acc_fracture"]],
  ["癌症醫療", ["cancer_hosp", "cancer_outpatient", "cancer_chemo", "cancer_radio", "cancer_target", "cancer_surgery", "cancer_surgery_out", "cancer_reimb_in", "cancer_reimb_out"]],
];
const MED_AFTER = [
  ["長照給付", ["ltc_lump", "ltc_monthly", "ltc_yearly"]],
  ["失能給付", ["dis_lump", "dis_monthly", "dis_yearly", "acc_disability"]],
  ["出院療養與其他", ["post_discharge", "cancer_post", "cancer_care", "specific_monthly", "specific_yearly"]],
];
function medGroups(groups, cols) {
  const html = groups.map(([title, codes]) => {
    const has = codes.filter((c) => val(c));
    return `<div class="mg"><div class="mg-h">${esc(title)}</div>${has.length
      ? `<div class="vc-grid">${has.map((c) => valueCard(c)).join("")}</div>`
      : `<div class="mg-none">目前沒有對應保障${RES.contracts.some((c) => c.pending || !c.product) ? "（尚有保單資料待確認）" : ""}</div>`}</div>`;
  }).join("");
  return cols ? `<div class="mg-cols">${html}</div>` : html;
}

// 兩組並排在同一行：卡片總數不超過 4 張時，每張卡一樣寬、排成一列（例：手術 1 張＋意外住院 3 張）
function medRow(groups) {
  const n = groups.map(([, codes]) => Math.max(1, codes.filter((c) => val(c)).length));
  const total = n[0] + n[1];
  if (total > 4) return `<div class="mg-row2">${medGroups(groups)}</div>`;
  const html = groups.map((g, i) => medGroups([g]).replace('<div class="vc-grid">', `<div class="vc-grid" style="grid-template-columns:repeat(${n[i]},1fr)">`)).join("");
  return `<div class="mg-row2" style="grid-template-columns:${n[0]}fr ${n[1]}fr">${html}</div>`;
}

// ---------------- 各頁 ----------------
function render() {
  pageNo = 0;
  const { contracts, premium } = RES;
  const ok = contracts.filter((c) => !c.pending);
  const pending = contracts.filter((c) => c.pending);
  const noKb = ok.filter((c) => !c.product);
  const policies = [...new Set(ok.filter((c) => c.covered || c.paying).map((c) => c.policy_no))];
  const lit = ATLAS.filter((a) => a.items.some((code) => val(code)));
  const wealth = ok.filter((c) => c.nature === "wealth");
  const age = kbInsuranceAge(INSURED.birthday, RES.asOf);
  const reportId = `ES-${RES.asOf.replace(/-/g, "")}-${String(Date.now()).slice(-4)}`;
  const fxLine = RES.foreign.length ? `外幣以 ${RES.foreign.map((f) => f.rate ? `${f.currency}/TWD ${f.rate.toFixed(3)}` : `${f.currency}（未換算）`).join("、")} 換算新臺幣。` : "";

  // 封面
  const cover = `<section class="page cover">
    <div class="cv-top">
      <div class="cv-brand"><img src="../icons/logo.png?v=3" alt=""><div><b>EASTONE</b><span>東石家族辦公室</span></div></div>
      <div class="cv-eyebrow">COVERAGE CHECK REPORT</div>
      <h1>保障內容健診報告</h1>
      <div class="cv-client">${esc(INSURED.name)} <small>${honorific(INSURED)}</small></div>
      <div class="cv-meta">健診日期 ${fmtDate(RES.asOf)}　資料基準日 ${fmtDate(RES.asOf)}　報告編號 ${reportId}</div>
    </div>
    <div class="cv-body">
      <div class="cv-kpis">
        <div><span>有效保單</span><b>${policies.length}</b><em>張</em></div>
        <div><span>目前年繳化保費</span><b>${money(premium.thisYear)}</b><em>元</em></div>
        <div><span>已辨識保障領域</span><b>${lit.length}</b><em>／6</em></div>
        <div><span>已確認契約</span><b>${ok.length - noKb.length}</b><em>項${pending.length + noKb.length ? `・${pending.length + noKb.length} 項待核對` : ""}</em></div>
      </div>
      <div class="cv-say">「這份報告盤點了您目前提供的保單；我們先看現況，再談需求。」</div>
      <div class="cv-contents">
        <div><b>01</b> 保單與保費</div><div><b>02</b> 保障與權益</div><div><b>03</b> 結論與行動</div>
      </div>
      <div class="cv-agent"><div><span>服務業務員</span><b class="rp-agent-name">${esc($("rp-agent-name").value || "—")}</b>${AGENT2 ? `<small class="cv-agent2">次要服務人員 ${esc(AGENT2)}</small>` : ""}</div>
        <div><span>聯絡方式</span><b class="rp-agent-contact">${esc($("rp-agent-contact").value || "—")}</b></div></div>
      <p class="cv-note">本報告依客戶提供之保單資料整理，數字僅供說明參考，非理賠承諾。${esc(fxLine)}</p>
    </div>
  </section>`;
  pageNo = 1;

  // 保單目錄與繳費總覽
  const byPolicy = {};
  ok.forEach((c) => (byPolicy[c.policy_no] = byPolicy[c.policy_no] || []).push(c));
  const paidUp = ok.filter((c) => c.kind === "main" && c.covered && !c.paying).length;
  // 受益人：法定繼承人要特別提醒
  const isLegal = (b) => !b.name || /法定/.test(b.name);
  const beneHtml = (list) => {
    if (!list || !list.length) return `<span class="sub">未填</span>`;
    const sorted = [...list].sort((x, y) => (Number(x.order) || 1) - (Number(y.order) || 1));
    const rows = sorted.map((b) => `<div class="${isLegal(b) ? "bene-legal" : ""}">${sorted.length > 1 ? `${esc(b.order || "1")}. ` : ""}${esc(b.name || "法定繼承人")}${b.relation && !isLegal(b) ? `<span class="sub">（${esc(b.relation)}）</span>` : ""}${b.equal || !b.ratio ? (sorted.length > 1 ? "（均分）" : "") : `（${esc(b.ratio)}%）`}</div>`).join("");
    return rows + (sorted.some(isLegal) ? `<div class="bene-warn">⚠ 請確認是否指定</div>` : "");
  };
  const legalPolicies = Object.entries(byPolicy).filter(([, list]) => list[0].beneficiaries && list[0].beneficiaries.length && list[0].beneficiaries.some(isLegal)).map(([no]) => no);

  const pInv = page("", "POLICY INVENTORY", "保單目錄與繳費總覽", "我有哪些保單？主附約怎麼組成？目前每年繳多少？", `
    <table class="rp-table">
      <thead><tr><th>保單號碼</th><th class="nw">主約／附約</th><th class="nw">保額</th><th class="nw">年期</th><th class="num">保費</th><th class="nw">受益人</th></tr></thead>
      <tbody>${Object.entries(byPolicy).map(([no, list]) => list.map((c, i) => `<tr class="${c.kind === "rider" ? "rider" : "main"}${c.covered ? "" : " off"}">
        <td class="pno">${i === 0 ? `<b>${esc(no)}</b><div class="sub">${esc(c.company || "—")}<br>${esc(c.pay_mode)}・生效 ${fmtDate(c.effective)}${c.applicant && c.applicant !== INSURED.name ? `<br>要保人 ${esc(c.applicant)}` : ""}</div>` : ""}</td>
        <td>${c.kind === "rider" ? "↳ " : ""}<b>${esc(c.code || "")}</b> ${esc(c.name || "")}<div class="sub">${c.nature === "wealth" ? "理財" : "保障"}${c.status && c.status !== "正常" ? "・" + esc(c.status) : ""}</div></td>
        <td class="nw">${c.sa !== "" && c.sa != null ? esc(c.sa) + esc(c.saUnit || "") + (c.currency !== "TWD" ? " " + esc(c.currency) : "") : "—"}</td>
        <td class="nw">${esc(c.term || "—")}<div class="sub">${esc(c.coverageText || "—")}</div></td>
        <td class="num">${c.currency !== "TWD" ? esc(c.currency) + " " : ""}${money(c.premium)}</td>
        <td class="bene">${i === 0 ? (c.pending ? "—" : beneHtml(c.beneficiaries)) : ""}</td></tr>`).join("")).join("")
        || `<tr><td colspan="6" class="rp-empty">沒有以 ${esc(INSURED.name)} 為被保人的保單</td></tr>`}</tbody>
    </table>
    <div class="rp-sum">
      <div><span>目前年繳化保費</span><b>${money(premium.thisYear)}</b></div>
      <div><span>明年預計總繳</span><b>${money(premium.nextYear)}</b><em>${premium.nextYear - premium.thisYear === 0 ? "今年 +0" : `今年 ${premium.nextYear > premium.thisYear ? "+" : "−"}${money(Math.abs(premium.nextYear - premium.thisYear))}`}</em></div>
      <div><span>已繳清保單</span><b>${paidUp}</b><em>張</em></div>
    </div>
    <p class="rp-note">年繳化保費＝每期保費 × 每年期數（月繳 ×12、季繳 ×4、半年繳 ×2），已扣保費折扣。${esc(fxLine)}</p>`);

  // 保費配置分析
  const groups = Object.fromEntries(PREMIUM_GROUPS.map((g) => [g.key, { ...g, sum: 0 }]));
  const yrOf = (c) => c.annualPremium * (1 - (c.discount || 0) / 100) * (c.fxRate ?? 1);
  ok.filter((c) => c.paying).forEach((c) => {
    let key = "other";
    if (c.nature === "wealth") key = "wealth";
    else {
      const cat = (c.product && c.product.category) || c.cat1 || "";
      const g = PREMIUM_GROUPS.find((x) => x.cats.includes(cat));
      if (g) key = g.key;
    }
    groups[key].sum += yrOf(c);
  });
  const total = Object.values(groups).reduce((s, g) => s + g.sum, 0);
  const usedGroups = Object.values(groups).filter((g) => g.sum > 0);
  const top = ok.filter((c) => c.paying).map((c) => ({ c, yr: yrOf(c) })).sort((a, b) => b.yr - a.yr).slice(0, 6);
  const pAlloc = page("", "PREMIUM ALLOCATION", "保費配置分析", "讓您知道保費投入在哪些保障與商品，這一頁不評判分配好壞。", `
    <div class="alloc-total">年度保費合計 <b>${money(premium.thisYear)}</b> 元<span>保障 ${money(premium.protection)}　理財 ${money(premium.wealth)}</span></div>
    <div class="alloc-bar">${usedGroups.map((g) => `<i style="width:${(g.sum / (total || 1) * 100).toFixed(2)}%;background:${g.color}"></i>`).join("")}</div>
    <table class="rp-table"><thead><tr><th>分類</th><th class="num">年繳化保費</th><th class="num">占比</th></tr></thead>
      <tbody>${usedGroups.map((g) => `<tr><td><i class="dot" style="background:${g.color}"></i>${g.name}</td><td class="num">${money(g.sum)}</td><td class="num">${(g.sum / (total || 1) * 100).toFixed(1)}%</td></tr>`).join("") || `<tr><td colspan="3" class="rp-empty">目前沒有繳費中的保單</td></tr>`}
      <tr class="total"><td>合計</td><td class="num">${money(total)}</td><td class="num">100%</td></tr></tbody></table>
    <h3>保費較高的主約／附約</h3>
    <table class="rp-table"><thead><tr><th>商品</th><th>保費型態</th><th class="num">年繳化</th></tr></thead>
      <tbody>${top.map((t) => `<tr><td><b>${esc(t.c.code)}</b> ${esc(t.c.name)}</td><td>${t.c.product && t.c.product.rate_mode === "attained" ? "依年齡逐年調整" : "平準保費"}・${esc(t.c.term || "")}</td><td class="num">${money(t.yr)}</td></tr>`).join("")}</tbody></table>
    <p class="rp-note">分類依商品類別歸屬；一張商品含多重保障時不另行拆分保費。「理財」包含儲蓄、分紅、利變、年金、投資型等商品。本頁只呈現支出結構，不以保費比例推論需求缺口。</p>`);

  // 理財保單（有才出現）
  const pWealth = wealth.length ? page("", "WEALTH POLICIES", "理財保單", "保障以外，為未來準備的資金在哪裡。", `
    ${wealth.map((c) => {
      const paid = c.annualStd * c.paidYears * (1 - (c.discount || 0) / 100);
      const p = c.product || {};
      const dr = (p.declared || [])[0];
      const isDiv = (p.category || c.cat1) === "分紅" || c.cat2 === "分紅";
      return `<div class="wl">
        <div class="wl-h"><b>${esc(c.code)}</b> ${esc(c.name)}<span>${esc(c.policy_no)}・生效 ${fmtDate(c.effective)}</span></div>
        <div class="wl-grid">
          <div><span>幣別</span><b>${esc(c.currency)}</b></div>
          <div><span>年繳保費</span><b>${money(c.annualStd)}</b></div>
          <div><span>繳費進度</span><b>第 ${c.paidYears}／${c.payYears ?? "—"} 年</b></div>
          <div><span>累積已繳（估）</span><b>${money(paid)}</b>${c.currency !== "TWD" && c.fxRate ? `<em>≈ ${money(paid * c.fxRate)} 元</em>` : ""}</div>
          ${p.assumed_rate != null ? `<div><span>預定利率</span><b>${p.assumed_rate}%</b></div>` : ""}
          ${dr ? `<div><span>宣告利率（${String(dr.month).slice(0, 7)}）</span><b>${dr.rate}%</b></div>` : ""}
          ${isDiv && p.best_dividend_rate != null ? `<div class="hl"><span>最可能紅利情境</span><b>${p.best_dividend_rate}%</b></div>` : ""}
        </div>
        ${isDiv ? `<p class="rp-note">分紅保單：紅利依公司實際經營績效分配，<b>非保證給付</b>；${p.best_dividend_rate != null ? `「最可能紅利 ${p.best_dividend_rate}%」為保險公司紅利情境假設，實際可能較高或較低。` : ""}年度紅利以增額繳清增加保額，另有終期紅利。</p>` : ""}
      </div>`;
    }).join("")}
    ${(() => {
      const ev = RES.events.filter((e) => wealth.includes(e.ct));
      return ev.length ? `<h3>領取與重要節點</h3><ul class="rp-list">${ev.map((e) => `<li><b>${fmtDate(e.date)}（${e.age} 歲）</b>${esc(e.text)}</li>`).join("")}</ul>` : "";
    })()}
    <p class="rp-note">累積已繳依年繳保費 × 已繳年數估算；宣告利率每月變動。保單價值準備金、帳戶價值請以保險公司週年報告為準。</p>`) : "";

  // 保障視圖
  const pendingAny = pending.length || noKb.length;
  const seg = (i, n, on) => {
    const a0 = (i / n) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2;
    const R = 96, r = 50, cx = 100, cy = 100, p = (a, rad) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
    const [tx, ty] = p((a0 + a1) / 2, 73).split(",");
    return `<path d="M${p(a0 + 0.02, R)} A${R},${R} 0 0 1 ${p(a1 - 0.02, R)} L${p(a1 - 0.02, r)} A${r},${r} 0 0 0 ${p(a0 + 0.02, r)} Z" fill="${on ? "#1B2A4A" : "#E7E2D6"}"/>
      <text x="${tx}" y="${(Number(ty) + 3.5).toFixed(2)}" text-anchor="middle" class="wh-l${on ? " on" : ""}">${ATLAS[i].name}</text>`;
  };
  const pAtlas = page("", "COVERAGE VIEW", "保障視圖", "先看哪些風險領域已有對應保單；亮燈不是理賠保證，也不是保障充足評分。", `
    <div class="atlas-wheel"><svg viewBox="0 0 200 200" class="wheel">${ATLAS.map((a, i) => seg(i, ATLAS.length, lit.includes(a))).join("")}
      <circle cx="100" cy="100" r="44" fill="#FFFFFF"/><text x="100" y="98" text-anchor="middle" class="wh-n">${lit.length}/6</text><text x="100" y="114" text-anchor="middle" class="wh-t">已辨識領域</text></svg></div>
    <div class="atlas-cards">${ATLAS.map((a) => {
      const on = lit.includes(a);
      const vs = a.items.map(val).filter(Boolean).filter((v) => v.item.pay_type !== "flag").slice(0, 3);
      const state = on ? "已辨識" : pendingAny ? "待確認" : "未找到";
      return `<div class="ac ${on ? "on" : pendingAny ? "wait" : "off"}"><div class="ac-h"><b>${a.name}</b><span>${on ? "●" : pendingAny ? "◐" : "○"} ${state}</span></div>
        <div class="ac-d">${a.desc}</div>${vs.map((v) => `<div class="ac-v"><span>${esc(v.item.name)}</span><b>${valueText(v)}</b></div>`).join("")}</div>`;
    }).join("")}</div>
    <p class="rp-note">● 已辨識：至少一張有效保單有對應給付。◐ 待確認：尚有保單未補齊資料或商品未建檔。○ 未找到：目前提供的保單中沒有對應給付。本頁不輸出充足／不足評級。</p>`);

  // 人生責任
  const pDuty = page("", "LIFE & RESPONSIBILITY", "人生責任保障", "人生責任不只關於住院，更關乎家庭在風險發生後的生活安排。", `
    <h3>身故保障</h3><div class="vc-grid">${["death", "acc_death", "cancer_death", "funeral"].filter((c) => val(c) || c === "death").map((c) => valueCard(c)).join("")}</div>
    <h3>失能／收入中斷</h3><div class="vc-grid">${["tpd", "acc_disability", "dis_lump", "dis_monthly", "dis_yearly"].map((c) => valueCard(c)).join("")}</div>
    <h3>長期照顧</h3><div class="vc-grid">${["ltc_lump", "ltc_monthly", "ltc_yearly"].map((c) => valueCard(c)).join("")}</div>
    <p class="rp-note">不同觸發事故、給付條件或年期的金額，不能無條件加總成「總保障」。「至少」表示條款為多項取大，實際給付可能較高。</p>`);

  // 醫療前・中・後（同一頁）
  const pMed = page("", "MEDICAL JOURNEY", "醫療保障｜前・中・後", "從確診、治療到康復，每個階段可能由哪些保單支援。", `
    <div class="ph ph-before"><div class="ph-h"><b>前</b>診斷與確診<span>確診後的一次性資金</span></div>
      <div class="vc-grid">${MED_BEFORE.map((c) => valueCard(c)).join("")}</div></div>
    <div class="ph ph-during"><div class="ph-h"><b>中</b>住院與治療<span>住院、意外、癌症治療期間</span></div>${medRow(MED_DURING.slice(0, 2))}${medRow(MED_DURING.slice(2, 4))}${medGroups(MED_DURING.slice(4))}</div>
    <div class="ph ph-after"><div class="ph-h"><b>後</b>康復與照護<span>長期照顧與失能</span></div>${medGroups(MED_AFTER, true)}</div>
    <p class="rp-note">不同保單對「癌症」「重大疾病」的認定條件不一定相同；實支實付的多張限額不代表單次事故必然可領取總和。每日、每次、每年度的單位請留意。</p>`);

  // 保障年齡時間軸（依保險公司分組）
  const live = ok.filter((c) => c.issueAge != null && !["停效", "失效", "解約"].includes(c.status)
    && (c.coverEnd == null || age == null || c.coverEnd > age)); // 已到期的附約不畫
  const startAge = age ?? 0;
  const endAge = Math.min(110, Math.max(startAge + 10, ...live.map((c) => (c.coverEnd != null && c.coverEnd < 900 ? c.coverEnd : 110))));
  const X = (a) => Math.max(0, Math.min(100, ((a - startAge) / Math.max(1, endAge - startAge)) * 100));
  const ticks = []; for (let a = Math.ceil(startAge / 10) * 10; a <= endAge; a += 10) if (X(a) > 8) ticks.push(a);
  // 同一家公司放在一起（合併過的公司視為同一家）；組內依保單排列，主約在前、附約跟在後面
  const byCompany = {};
  live.forEach((c) => {
    const co = c.company || (c.product && c.product.company) || "其他";
    const key = kbCompanyGroup(co);
    (byCompany[key] = byCompany[key] || { name: co, list: [] }).list.push(c);
  });
  Object.values(byCompany).forEach((g) => {
    const order = [...new Set(g.list.map((c) => c.policy_no))];
    g.list.sort((a, b) => order.indexOf(a.policy_no) - order.indexOf(b.policy_no) || (a.kind === "main" ? 0 : 1) - (b.kind === "main" ? 0 : 1));
  });
  const pTime = page("", "PROTECTION TIMELINE", "保障年齡時間軸", "保單不只看今天的保障，也要知道它何時可能改變或終止。", `
    <div class="tl">
      <div class="tl-axis">${ticks.map((a) => `<span style="left:${X(a)}%">${a}歲</span>`).join("")}<span class="now" style="left:0%">現在 ${startAge}</span></div>
      ${Object.values(byCompany).map(({ name: co, list }) => `<div class="tl-co">${esc(co)}</div>${list.map((c) => {
        const ce = c.coverEnd != null && c.coverEnd < 900 ? c.coverEnd : 110;
        const pe = c.payYears != null && c.payYears < 900 ? c.issueAge + c.payYears : null;
        return `<div class="tl-row"><div class="tl-name"><b>${esc(c.code)}</b><span>${esc(c.name)}</span></div>
          <div class="tl-track"><div class="tl-cover" style="width:${X(ce)}%"></div>${pe && pe > startAge ? `<div class="tl-pay" style="width:${X(pe)}%"></div>` : ""}
          <span class="tl-end" style="left:${X(ce)}%">${c.coverEnd >= 900 ? "終身" : ce + "歲"}</span>${pe && pe > startAge && pe < ce - 3 ? `<span class="tl-pend" style="left:${X(pe)}%">繳至 ${pe}歲</span>` : ""}</div></div>`;
      }).join("")}`).join("") || `<div class="rp-empty">沒有可呈現的保單</div>`}
      <div class="tl-legend"><span><i class="c"></i>保障期間</span><span><i class="p"></i>繳費期間</span></div>
    </div>
    <p class="rp-note">保障期間與繳費期間分開呈現：繳費期滿不代表保障終止。年齡為保險年齡。</p>`);

  // 未來重要節點（獨立一頁，字放大）
  const pEvents = page("", "KEY DATES", "未來重要節點", "哪一年、幾歲時，保障或繳費會有變化。", `
    <p class="rp-note ev-key">紅字為保障終止、金色為給付變動或開始；其餘為繳費期滿。日期依各契約生效日推算。</p>
    ${RES.events.map((e) => `<div class="ev ev-${e.kind}"><b>${fmtDate(e.date)}（${e.age} 歲）</b><span>${esc(e.ct && e.ct.name ? e.text.replace(" " + e.ct.name, "") : e.text)}</span></div>`).join("") || `<div class="ev">目前沒有未來節點</div>`}`, { flow: 2 });

  // 條款重點
  const byProd = {};
  RES.notes.forEach((n) => (byProd[n.product.code] = byProd[n.product.code] || { p: n.product, list: [] }).list.push(n));
  const pRights = page("", "RIGHTS & CONDITIONS", "條款重點與保單權益提醒", "不需要閱讀整份條款，我把真正可能影響權益的地方講清楚。", `
    ${Object.values(byProd).map(({ p, list }) => `<div class="rc"><div class="rc-h"><b>${esc(p.code)}</b> ${esc(p.name)}</div>
      <ul>${list.map((n) => `<li>${esc(n.text)}${n.clause ? `<i>${esc(n.clause)}</i>` : ""}</li>`).join("")}</ul></div>`).join("") || `<div class="rp-empty">尚無可提醒的條款重點</div>`}
    <div class="agent-sign">
      <p>本人已親自詳閱本報告所列各保單之保險條款，並對本保單健診報告書之內容負責。</p>
      <div class="sign"><div>業務員簽名<span></span></div><div class="sm">日期<span></span></div></div>
      <div class="agent-line">服務業務員　<b class="rp-agent-name">${esc($("rp-agent-name").value || "—")}</b>　聯絡方式　<b class="rp-agent-contact">${esc($("rp-agent-contact").value || "—")}</b>${AGENT2 ? `　次要服務人員　<b>${esc(AGENT2)}</b>` : ""}</div>
    </div>`, { flow: 0 });

  // 結論與下一步（填滿整頁）
  const keep = lit.map((a) => a.name);
  const confirm = [...legalPolicies.map((no) => `${no} 受益人為法定，確認是否指定`), ...noKb.map((c) => `核對 ${c.code} ${c.name || ""} 條款`),
    ...RES.foreign.filter((f) => !f.rate).map((f) => `${f.currency} 匯率`)];
  const pEnd = page("", "CONCLUSION & ACTIONS", "健診結論與下一步", "哪些保障值得維持、哪些問題要確認、哪些需求值得後續討論？", `
    <div class="cols3">
      <div class="concl keep"><h4>維持的權益</h4><ul>${keep.map((k) => `<li>${k}保障</li>`).join("")}</ul><div contenteditable="true" class="fill area"></div></div>
      <div class="concl check"><h4>待確認的資料</h4><ul>${confirm.map((k) => `<li>${esc(k)}</li>`).join("") || "<li>目前無</li>"}</ul><div contenteditable="true" class="fill area"></div></div>
      <div class="concl next"><h4>優先討論的需求</h4><div contenteditable="true" class="fill area"></div></div>
    </div>
    <h3>共同確認的待辦事項</h3>
    <table class="rp-table todo"><thead><tr><th style="width:46%">事項</th><th>負責人</th><th>期限</th><th>狀態</th></tr></thead>
      <tbody>${[1, 2, 3, 4, 5, 6, 7, 8].map(() => `<tr><td contenteditable="true" class="fill"></td><td contenteditable="true" class="fill"></td><td contenteditable="true" class="fill"></td><td contenteditable="true" class="fill"></td></tr>`).join("")}</tbody></table>
    <div class="sign client"><div>客戶簽名<span></span></div><div class="sm">日期<span></span></div></div>
    <p class="rp-note">不因缺口指標自動建議解約或替換既有保單；涉及舊保單轉換時，應評估重新核保、等待期間、既有權益與成本。資料基準日 ${fmtDate(RES.asOf)}；本報告非理賠承諾。</p>`, { cls: "end-page", key: "end" });

  $("rp-pages").innerHTML = cover + pInv + pAlloc + pWealth + pAtlas + pDuty + pMed + pTime + pEvents + pRights + pEnd;
}
