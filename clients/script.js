// ========================= 全域狀態 =========================
let postalData = {};       // { "100": ["台北市","中正區"], ... }
let cityDistrictMap = {};  // { "台北市": { "中正區": "100", ... }, ... }
let insuranceCodes = {};   // { "WL": "終身壽險", ... }
let currentStep = 1;
let selectedGender = "";
let selectedBirthday = "";
let editingClientId = null; // 非null時代表目前正在編輯這個客戶ID，送出時要用更新而不是新增
let editingPolicies = [];
const TOTAL_STEPS = 4; // 第 5 步（保單）取消：建檔後直接進客戶資料卡，從那裡新增保單

// ========================= 初始化 =========================
document.addEventListener("DOMContentLoaded", async () => {
  // 沒登入會被導到登入頁；資料改存在雲端資料庫，不再需要要求瀏覽器保留本機資料
  const user = await requireLogin("../");

  await seedInsuranceCodesIfEmpty();
  await loadPostalData();
  await loadInsuranceCodes();
  buildGenderWheel();
  buildBirthdayWheels();
  bindTabs();
  bindWizardNav();
  bindEmailDomain();
  bindZipAndCity();
  bindPolicyTable();
  bindFormSubmit();
  bindFileList();
  bindCodeMaintenance();
  bindModal();
  bindBackup();
  bindEraSwitch();

  addPolicyRow(); // 預設一列
  // 從保單頁「← 返回客戶資料」回來時，直接打開客戶清單
  const backTo = decodeURIComponent((location.hash.match(/^#client=([\w-]+)/) || [])[1] || "");
  // 打開這一頁預設是客戶清單；#codes 才進人壽保險資料庫，#new 直接新增客戶
  if (location.hash === "#codes") document.querySelector('.tab-btn[data-tab="codes"]').click();
  else if (location.hash === "#new") document.querySelector('.tab-btn[data-tab="wizard"]').click();
  else document.querySelector('.tab-btn[data-tab="filelist"]').click();
  await refreshFileList();
  if (backTo) {
    history.replaceState(null, "", location.pathname + location.search + "#filelist");
    openDetail(backTo);
  }
  await refreshCodeList();

  // 這台裝置如果還有舊版存在本機的客戶資料，詢問是否搬到雲端（連同自訂的保單代號）
  await offerLocalMigration({
    dbName: "clientsDB", storeName: "clients", label: "客戶資料", user,
    importFn: async (rows) => {
      const count = await clientImportAll(rows);
      const codes = await readLocalStore("clientsDB", "insurance_codes");
      if (codes.length) {
        const map = {};
        codes.forEach((c) => { if (c && c.code) map[c.code] = c.name; });
        await codeImportAll(map);
      }
      return count;
    },
    onDone: async () => {
      await loadInsuranceCodes();
      await refreshFileList();
      await refreshCodeList();
    },
  });
});

function showToast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => (t.hidden = true), 2200);
}

// ========================= Tabs =========================
function bindTabs() {
  document.querySelectorAll(".tab-btn[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn[data-tab]").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
      if (btn.dataset.tab === "filelist") refreshFileList();
      if (btn.dataset.tab === "codes") refreshCodeList();
      if (window.cmSetModule) window.cmSetModule(btn.dataset.tab === "codes" ? "life" : "overview");
    });
  });
  // 上方模組列點「人壽管理／客戶總覽」只會改網址 #，同一頁要自己切分頁
  window.addEventListener("hashchange", () => {
    const t = location.hash === "#codes" ? "codes" : location.hash === "#filelist" ? "filelist" : null;
    if (t) document.querySelector(`.tab-btn[data-tab="${t}"]`).click();
  });
}

// ========================= 郵遞區號資料 =========================
async function loadPostalData() {
  postalData = POSTAL_DATA;
  cityDistrictMap = {};
  for (const [zip, [city, district]] of Object.entries(postalData)) {
    if (!cityDistrictMap[city]) cityDistrictMap[city] = {};
    cityDistrictMap[city][district] = zip;
  }
  const citySelect = document.getElementById("f-city");
  Object.keys(cityDistrictMap).forEach((city) => {
    const opt = document.createElement("option");
    opt.value = city;
    opt.textContent = city;
    citySelect.appendChild(opt);
  });
}

function bindZipAndCity() {
  const zipInput = document.getElementById("f-zip");
  const citySelect = document.getElementById("f-city");
  const districtSelect = document.getElementById("f-district");

  zipInput.addEventListener("input", () => {
    const zip = zipInput.value.trim();
    if (postalData[zip]) {
      const [city, district] = postalData[zip];
      citySelect.value = city;
      fillDistrictOptions(city, district);
    }
  });

  citySelect.addEventListener("change", () => {
    fillDistrictOptions(citySelect.value, null);
    zipInput.value = "";
  });

  districtSelect.addEventListener("change", () => {
    const city = citySelect.value;
    const district = districtSelect.value;
    if (city && district && cityDistrictMap[city] && cityDistrictMap[city][district]) {
      zipInput.value = cityDistrictMap[city][district];
    }
  });
}

function fillDistrictOptions(city, selectedDistrict) {
  const districtSelect = document.getElementById("f-district");
  districtSelect.innerHTML = '<option value="">請選擇鄉鎮市區</option>';
  if (!city || !cityDistrictMap[city]) return;
  Object.keys(cityDistrictMap[city]).forEach((district) => {
    const opt = document.createElement("option");
    opt.value = district;
    opt.textContent = district;
    if (district === selectedDistrict) opt.selected = true;
    districtSelect.appendChild(opt);
  });
}

// ========================= 保單代號 =========================
async function loadInsuranceCodes() {
  insuranceCodes = await codeList();
}

let codeKind = "main";      // 保單代號維護目前顯示主約或附約
let codeRowsCache = [];
let codeCompany = (() => { try { return localStorage.getItem("eastone.codeCompany") || "富邦人壽"; } catch { return "富邦人壽"; } })();
const CODE_COMPANIES = ["富邦人壽", "國泰人壽", "南山人壽", "新光人壽", "台灣人壽", "中國人壽", "凱基人壽", "全球人壽", "遠雄人壽", "玉山人壽", "安聯人壽", "台銀人壽", "宏泰人壽", "元大人壽", "保誠人壽", "第一金人壽", "合作金庫人壽", "法國巴黎人壽", "安達人壽", "友邦人壽", "康健人壽", "保德信人壽", "中華郵政", "其他"];

async function refreshCodeList() {
  codeRowsCache = await codeRows();
  insuranceCodes = {};
  codeRowsCache.forEach((r) => { insuranceCodes[r.code] = r.name; });
  renderCodeList();
}

const codeOpen = new Set();   // 保單資料庫：展開中的險種代號（版本列）

function renderCodeList() {
  const label = codeKind === "rider" ? "附約" : "主約";
  const other = codeKind === "rider" ? "主約" : "附約";
  document.querySelectorAll(".code-kind").forEach((b) => b.classList.toggle("active", b.dataset.kind === codeKind));
  document.getElementById("btn-add-code").textContent = `新增/更新${label}`;
  const sel = document.getElementById("code-company");
  const known = [...new Set([...CODE_COMPANIES, ...codeRowsCache.map((r) => r.company)])];
  const count = (c) => codeRowsCache.filter((r) => r.company === c).length;
  sel.innerHTML = known.map((c) => `<option value="${escHtml(c)}">${escHtml(c)}${count(c) ? `（${count(c)}）` : ""}</option>`).join("");
  sel.value = codeCompany;
  const rows = codeRowsCache.filter((r) => r.kind === codeKind && r.company === codeCompany);
  // 依險種（去掉版本數字的代號）分組；多個版本的只顯示一列，點開才看到各版本
  const fams = new Map();
  rows.forEach((r) => { const f = codeFamily(r.code); if (!fams.has(f)) fams.set(f, []); fams.get(f).push(r); });
  const tbody = document.getElementById("code-list-body");
  tbody.innerHTML = "";
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="code-empty">${escHtml(codeCompany)}還沒有${label}代號，請在上方新增。</td></tr>`;
    return;
  }
  const catCells = (r) => `<td>${escHtml(r.cat1 || "—")}</td><td>${escHtml(r.cat2 || "")}</td>`;
  const auto = (r) => (r.auto_created ? `<span class="code-auto" title="登打保單時自動建立，可抽查">自動建立</span>` : "");
  const acts = (r) => `<td class="code-acts"><button type="button" class="link-btn" data-move>改為${other}</button><button type="button" class="icon-btn" data-del>刪除</button></td>`;
  const bindActs = (tr, r) => {
    tr.querySelector("[data-del]").addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(`確定刪除代號 ${r.code}？`)) return;
      await codeDelete(r.code, r.company);
      showToast(`已刪除代號 ${r.code}`);
      refreshCodeList();
    });
    tr.querySelector("[data-move]").addEventListener("click", async (e) => {
      e.stopPropagation();
      await codeAdd(r.code, r.name, codeKind === "rider" ? "main" : "rider", null, false, r.company);
      showToast(`${r.code} 已改為${other}`);
      refreshCodeList();
    });
  };
  fams.forEach((list, fam) => {
    if (list.length === 1) {
      const r = list[0];
      const tr = document.createElement("tr");
      tr.className = "fam-first";
      tr.innerHTML = `<td><b>${escHtml(fam)}</b></td><td>${escHtml(r.code)}</td><td>${escHtml(r.name)}${auto(r)}</td>${catCells(r)}${acts(r)}`;
      bindActs(tr, r);
      tbody.appendChild(tr);
      return;
    }
    const latest = list[list.length - 1];
    const open = codeOpen.has(fam);
    const head = document.createElement("tr");
    head.className = "fam-first fam-toggle" + (open ? " open" : "");
    head.innerHTML = `<td><span class="fam-caret">${open ? "▾" : "▸"}</span><b>${escHtml(fam)}</b><span class="fam-count">${list.length} 版</span></td>
      <td class="fam-latest">最新 ${escHtml(latest.code)}</td><td>${escHtml(latest.name)}${list.some((r) => r.auto_created) ? `<span class="code-auto">含自動建立</span>` : ""}</td>${catCells(latest)}
      <td class="code-acts"><span class="fam-hint">${open ? "收合" : "展開版本"}</span></td>`;
    head.addEventListener("click", () => { if (open) codeOpen.delete(fam); else codeOpen.add(fam); renderCodeList(); });
    tbody.appendChild(head);
    if (!open) return;
    list.forEach((r) => {
      const tr = document.createElement("tr");
      tr.className = "fam-more";
      tr.innerHTML = `<td></td><td>${escHtml(r.code)}</td><td>${escHtml(r.name)}${auto(r)}</td>${catCells(r)}${acts(r)}`;
      bindActs(tr, r);
      tbody.appendChild(tr);
    });
  });
}

function bindCodeMaintenance() {
  // 類別欄：依目前是主約或附約，顯示各自的類別
  PICK_SOURCES["code-cat"] = () => CAT_LISTS[codeKind === "rider" ? "rider" : "main"];
  document.getElementById("code-company").addEventListener("change", (e) => {
    codeCompany = e.target.value;
    try { localStorage.setItem("eastone.codeCompany", codeCompany); } catch { /* 無痕模式 */ }
    codeOpen.clear();
    renderCodeList();
  });
  document.querySelectorAll(".code-kind").forEach((b) => b.addEventListener("click", () => {
    codeKind = b.dataset.kind;
    renderCodeList();
  }));
  document.getElementById("btn-add-code").addEventListener("click", async () => {
    const code = document.getElementById("code-input").value.trim().toUpperCase();
    const name = document.getElementById("code-name-input").value.trim();
    const c1 = document.getElementById("code-cat-input").value.trim();
    const c2 = document.getElementById("code-cat2-input").value.trim();
    if (!code || !name) {
      showToast("請輸入代號與險種名稱");
      return;
    }
    // 類別留白：已有代號就保留原本的類別
    const cats = !c1 ? null : c2 ? { cat1: splitCategory(c1, codeKind).cat1, cat2: splitCategory(c2, codeKind).cat1 } : splitCategory(c1, codeKind);
    const before = new Set(codeRowsCache.filter((r) => r.company === codeCompany).map((r) => r.code));
    await codeAdd(code, name, codeKind, cats, false, codeCompany);
    const added = codeEarlierVersions(code).filter((c) => !before.has(c));
    document.getElementById("code-input").value = "";
    document.getElementById("code-name-input").value = "";
    document.getElementById("code-cat-input").value = "";
    document.getElementById("code-cat2-input").value = "";
    showToast(`已儲存${codeCompany}${codeKind === "rider" ? "附約" : "主約"}代號 ${code}` + (added.length ? `，並補上前面版本 ${added.join("、")}` : ""));
    refreshCodeList();
  });
}

// ========================= 滾輪選單：性別 =========================
// 依客戶ID第一碼數字（字母後的第1個數字）自動帶出性別滾輪：1→男、2→女、其他→其他
function autoFillGenderFromId(idValue) {
  const firstDigit = idValue.charAt(1); // 第0碼是英文字母，第1碼是第一個數字
  if (!/^[0-9]$/.test(firstDigit)) return; // 還沒打到數字就先不動

  const genderIndex = firstDigit === "1" ? 0 : firstDigit === "2" ? 1 : 2; // 男/女/其他
  const wheel = document.getElementById("wheel-gender");
  setWheel(wheel, genderIndex);
  selectedGender = getWheelSelectedText(wheel);
}

function buildGenderWheel() {
  setupWheel(document.getElementById("wheel-gender"), () => {
    selectedGender = getWheelSelectedText(document.getElementById("wheel-gender"));
  });
}

// ========================= 滾輪選單：生日 =========================
function buildBirthdayWheels() {
  const yearWheel = document.getElementById("wheel-year");
  const monthWheel = document.getElementById("wheel-month");
  const dayWheel = document.getElementById("wheel-day");

  const thisYear = new Date().getFullYear();
  const years = [];
  for (let y = thisYear; y >= thisYear - 100; y--) years.push(y);
  fillYearWheel(yearWheel, years); // 畫面顯示民國年，內部仍以西元年計算

  fillWheel(monthWheel, Array.from({ length: 12 }, (_, i) => `${i + 1}月`));

  fillWheel(dayWheel, Array.from({ length: 31 }, (_, i) => `${i + 1}日`));

  [yearWheel, monthWheel, dayWheel].forEach((wheel) => {
    setupWheel(wheel, onBirthdayWheelChange);
  });
}

function fillWheel(wheelEl, items) {
  const track = wheelEl.querySelector(".wheel-track");
  track.innerHTML = "";
  items.forEach((text) => {
    const div = document.createElement("div");
    div.className = "wheel-item";
    div.textContent = text;
    track.appendChild(div);
  });
}

// 年份滾輪專用：畫面依「西元／民國」切換顯示，但每個項目用 data-year 屬性
// 保留真正的西元年，給星座／年齡計算與存檔使用，兩邊互不影響。
function fillYearWheel(wheelEl, westernYears) {
  const track = wheelEl.querySelector(".wheel-track");
  track.innerHTML = "";
  westernYears.forEach((y) => {
    const div = document.createElement("div");
    div.className = "wheel-item";
    div.textContent = fmtYear(y);
    div.dataset.year = y;
    track.appendChild(div);
  });
}

function setupWheel(wheelEl, onChange) {
  const items = wheelEl.querySelectorAll(".wheel-item");
  const itemHeight = 34;

  function updateSelected() {
    const scrollTop = wheelEl.scrollTop;
    const index = Math.round(scrollTop / itemHeight);
    items.forEach((it, i) => it.classList.toggle("selected", i === index));
    if (onChange) onChange();
  }

  wheelEl.addEventListener("scroll", () => {
    clearTimeout(wheelEl._scrollTimer);
    wheelEl._scrollTimer = setTimeout(updateSelected, 80);
  });

  items.forEach((item, i) => {
    item.addEventListener("click", () => {
      wheelEl.scrollTo({ top: i * itemHeight, behavior: "smooth" });
    });
  });

  // 預設捲到第一項
  setTimeout(updateSelected, 50);
}

function getWheelSelectedIndex(wheelEl) {
  const itemHeight = 34;
  return Math.round(wheelEl.scrollTop / itemHeight);
}

function getWheelSelectedText(wheelEl) {
  const items = wheelEl.querySelectorAll(".wheel-item");
  const idx = getWheelSelectedIndex(wheelEl);
  return items[idx] ? items[idx].textContent : "";
}

// 年份滾輪專用：回傳目前選到的「西元年」（讀 data-year，不是畫面上顯示的民國年文字）
function getWheelSelectedYear(wheelEl) {
  const items = wheelEl.querySelectorAll(".wheel-item");
  const idx = getWheelSelectedIndex(wheelEl);
  return items[idx] ? Number(items[idx].dataset.year) : null;
}

// 直接把滾輪捲到指定的項目索引（不做平滑捲動），編輯資料要預先帶入現有值時用
function setWheel(wheelEl, index) {
  if (index < 0) return;
  const itemHeight = 34;
  wheelEl.scrollTop = index * itemHeight;
  const items = wheelEl.querySelectorAll(".wheel-item");
  items.forEach((it, i) => it.classList.toggle("selected", i === index));
}

async function onBirthdayWheelChange() {
  const y = getWheelSelectedYear(document.getElementById("wheel-year"));
  const m = getWheelSelectedText(document.getElementById("wheel-month")).replace("月", "");
  const d = getWheelSelectedText(document.getElementById("wheel-day")).replace("日", "");
  if (!y || !m || !d) return;

  const mm = m.padStart(2, "0");
  const dd = d.padStart(2, "0");
  const birthday = `${y}-${mm}-${dd}`;
  selectedBirthday = birthday;

  try {
    const zodiac = getZodiac(Number(m), Number(d));
    const actualAge = calcActualAge(Number(y), Number(m), Number(d));
    const insuranceAge = calcInsuranceAge(Number(y), Number(m), Number(d));
    document.getElementById("out-zodiac").textContent = zodiac;
    document.getElementById("out-actual-age").textContent = actualAge + " 歲";
    document.getElementById("out-insurance-age").textContent = insuranceAge + " 歲";
  } catch (e) { /* 無效日期忽略 */ }
}

function getBirthdayValue() {
  return selectedBirthday;
}

// ========================= Email 網域自訂 =========================
function bindEmailDomain() {
  const domainSelect = document.getElementById("f-email-domain");
  const customInput = document.getElementById("f-email-custom");
  domainSelect.addEventListener("change", () => {
    customInput.hidden = domainSelect.value !== "__custom__";
  });
}

// ========================= 保單表格 =========================
function bindPolicyTable() {
  document.getElementById("btn-add-policy").addEventListener("click", addPolicyRow);
}

function addPolicyRow() {
  const tbody = document.getElementById("policy-tbody");
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td><input type="text" class="p-policy-no" placeholder="保單號碼"></td>
    <td><input type="text" class="p-main-code" placeholder="主約代號" style="text-transform:uppercase"></td>
    <td><input type="text" class="p-main-name" placeholder="自動帶入" readonly></td>
    <td>
      <select class="p-currency">
        <option value="TWD" selected>TWD</option>
        <option value="USD">USD</option>
        <option value="AUD">AUD</option>
      </select>
    </td>
    <td><button type="button" class="icon-btn p-remove">✕</button></td>
  `;
  tbody.appendChild(tr);

  const codeInput = tr.querySelector(".p-main-code");
  const nameInput = tr.querySelector(".p-main-name");
  codeInput.addEventListener("input", () => {
    const code = codeInput.value.trim().toUpperCase();
    codeInput.value = code;
    nameInput.value = insuranceCodes[code] || "";
  });
  tr.querySelector(".p-remove").addEventListener("click", () => tr.remove());
}

function collectPolicies() {
  const rows = document.querySelectorAll("#policy-tbody tr");
  const policies = [];
  rows.forEach((row) => {
    const policy_no = row.querySelector(".p-policy-no").value.trim();
    const main_code = row.querySelector(".p-main-code").value.trim().toUpperCase();
    const main_name = row.querySelector(".p-main-name").value.trim();
    const currency = row.querySelector(".p-currency").value;
    if (policy_no || main_code) {
      const orig = row._orig || {};
      policies.push({ ...orig, policy_no, main_code, main_name, currency, total_premium: orig.total_premium || 0 });
    }
  });
  return policies;
}

// ========================= Wizard 導覽 =========================
function bindWizardNav() {
  document.getElementById("f-id").addEventListener("input", (e) => {
    e.target.value = e.target.value.toUpperCase();
    autoFillGenderFromId(e.target.value);
  });

  document.getElementById("btn-next").addEventListener("click", () => {
    if (!validateStep(currentStep)) return;
    goToStep(currentStep + 1);
  });
  document.getElementById("btn-prev").addEventListener("click", () => {
    goToStep(currentStep - 1);
  });
}

function validateStep(step) {
  if (step === 1) {
    const id = document.getElementById("f-id").value.trim();
    const name = document.getElementById("f-name").value.trim();
    if (!id || !name) {
      showToast("請輸入客戶ID與被保險人");
      return false;
    }
    if (window.IdCheck && !IdCheck.confirmOk(id, "客戶ID")) return false;   // 身分證／統編檢核（115/12/11）
  }
  return true;
}

function goToStep(step) {
  if (step < 1 || step > TOTAL_STEPS) return;
  document.querySelectorAll(".step").forEach((s) => {
    s.hidden = Number(s.dataset.step) !== step;
  });
  document.querySelectorAll(".step-dot").forEach((dot) => {
    const n = Number(dot.dataset.step);
    dot.classList.toggle("active", n === step);
    dot.classList.toggle("done", n < step);
  });
  currentStep = step;

  document.getElementById("btn-prev").disabled = step === 1;
  document.getElementById("btn-next").hidden = step === TOTAL_STEPS;
  document.getElementById("btn-submit").hidden = step !== TOTAL_STEPS;
}

// ========================= 表單送出 =========================
function bindFormSubmit() {
  document.getElementById("client-form").addEventListener("submit", async (e) => {
    e.preventDefault();

    const domainSelect = document.getElementById("f-email-domain");
    const emailDomain =
      domainSelect.value === "__custom__"
        ? document.getElementById("f-email-custom").value.trim()
        : domainSelect.value;

    const payload = {
      id: document.getElementById("f-id").value.trim(),
      name: document.getElementById("f-name").value.trim(),
      gender: selectedGender,
      birthday: getBirthdayValue(),
      email_local: document.getElementById("f-email-local").value.trim(),
      email_domain: emailDomain,
      phone: document.getElementById("f-phone").value.trim(),
      zip_code: document.getElementById("f-zip").value.trim(),
      city: document.getElementById("f-city").value,
      district: document.getElementById("f-district").value,
      address_detail: document.getElementById("f-address-detail").value.trim(),
      other_addresses: document.getElementById("f-other-addr").value.split("\n").map((a) => a.trim()).filter(Boolean),
      policies: editingClientId ? editingPolicies : [], // 保單改在資料卡新增，這裡原樣保留
    };

    const res = await (async () => {
      try {
        if (editingClientId) {
          await clientUpdate(editingClientId, payload);
        } else {
          await clientAdd(payload);
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    })();
    if (!res.ok) {
      showToast(res.error || (editingClientId ? "更新失敗" : "建檔失敗"));
      return;
    }
    showToast(editingClientId ? "更新成功！" : "建檔成功！");
    const openId = (editingClientId || payload.id).toUpperCase();
    resetForm();
    document.querySelector('.tab-btn[data-tab="filelist"]').click();
    openDetail(openId); // 直接打開客戶資料卡，從那裡新增／修改保單
  });
}

function resetForm() {
  document.getElementById("client-form").reset();
  selectedGender = "";
  selectedBirthday = "";
  editingClientId = null;
  const idInput = document.getElementById("f-id");
  idInput.readOnly = false;
  idInput.style.background = "";
  document.getElementById("btn-submit").textContent = "建檔";
  document.getElementById("f-email-custom").hidden = true;
  document.getElementById("policy-tbody").innerHTML = "";
  addPolicyRow();
  document.getElementById("out-zodiac").textContent = "—";
  document.getElementById("out-actual-age").textContent = "—";
  document.getElementById("out-insurance-age").textContent = "—";
  fillDistrictOptions("", null);
  goToStep(1);
}

// ========================= 編輯既有客戶 =========================
async function startEditClient(clientId) {
  const c = await clientGet(clientId);
  if (!c) {
    showToast("查無此客戶");
    return;
  }

  resetForm();
  editingClientId = c.id;
  editingPolicies = c.policies || [];

  const idInput = document.getElementById("f-id");
  idInput.value = c.id;
  idInput.readOnly = true; // 客戶ID是主鍵，編輯時不允許更改
  idInput.style.background = "#EFEDE5";

  document.getElementById("f-name").value = c.name || "";

  // 性別滾輪
  if (c.gender) {
    const wheel = document.getElementById("wheel-gender");
    const items = [...wheel.querySelectorAll(".wheel-item")];
    const idx = items.findIndex((it) => it.textContent === c.gender);
    if (idx >= 0) { setWheel(wheel, idx); selectedGender = c.gender; }
  }

  // 生日滾輪
  if (c.birthday) {
    const [y, m, d] = c.birthday.split("-").map(Number);
    const thisYear = new Date().getFullYear();
    setWheel(document.getElementById("wheel-year"), thisYear - y);
    setWheel(document.getElementById("wheel-month"), m - 1);
    setWheel(document.getElementById("wheel-day"), d - 1);
    await onBirthdayWheelChange();
  }

  // 聯絡方式
  document.getElementById("f-email-local").value = c.email_local || "";
  const domainSelect = document.getElementById("f-email-domain");
  const knownDomains = [...domainSelect.options].map((o) => o.value);
  if (c.email_domain && !knownDomains.includes(c.email_domain)) {
    domainSelect.value = "__custom__";
    document.getElementById("f-email-custom").hidden = false;
    document.getElementById("f-email-custom").value = c.email_domain;
  } else {
    domainSelect.value = c.email_domain || "gmail.com";
  }
  document.getElementById("f-phone").value = c.phone || "";

  // 地址
  document.getElementById("f-zip").value = c.zip_code || "";
  document.getElementById("f-city").value = c.city || "";
  fillDistrictOptions(c.city || "", c.district || "");
  document.getElementById("f-address-detail").value = c.address_detail || "";
  document.getElementById("f-other-addr").value = (c.other_addresses || []).join("\n");

  // 保單列表
  document.getElementById("policy-tbody").innerHTML = "";
  if (c.policies && c.policies.length) {
    c.policies.forEach((p) => {
      addPolicyRow();
      const rows = document.querySelectorAll("#policy-tbody tr");
      const row = rows[rows.length - 1];
      row._orig = p; // 保留詳細保單資料，存檔時不會被精靈蓋掉
      row.querySelector(".p-policy-no").value = p.policy_no || "";
      row.querySelector(".p-main-code").value = p.main_code || "";
      row.querySelector(".p-main-name").value = p.main_name || "";
      row.querySelector(".p-currency").value = p.currency || "TWD";
    });
  } else {
    addPolicyRow();
  }

  document.getElementById("btn-submit").textContent = "更新客戶資料";
  document.querySelector('.tab-btn[data-tab="wizard"]').click();
  goToStep(1);
}

// ========================= 客戶清單 =========================
function bindFileList() {
  document.getElementById("search-box").addEventListener("input", refreshFileList);
}

// ========================= 匯出備份 / 匯入復原 =========================
function bindBackup() {
  document.getElementById("btnExportBackup").addEventListener("click", async () => {
    const clients = await clientList();
    const codes = await codeRows();
    const payload = { clients, insurance_codes: codes };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const today = new Date().toISOString().slice(0, 10);
    a.download = `客戶資料備份_${today}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  document.getElementById("btnImportBackup").addEventListener("click", () => {
    document.getElementById("importFileInput").click();
  });

  document.getElementById("importFileInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const clients = Array.isArray(payload) ? payload : payload.clients; // 兼容單純陣列格式
      if (!Array.isArray(clients)) throw new Error("檔案格式不正確，應該是匯出時產生的 JSON 檔");
      if (!confirm(`確定要匯入 ${clients.length} 筆客戶資料嗎？如果資料庫裡已經有相同客戶ID的紀錄，內容會被匯入的資料覆蓋掉。`)) {
        e.target.value = "";
        return;
      }
      const count = await clientImportAll(clients);
      if (payload.insurance_codes) {
        await codeImportAll(payload.insurance_codes);
      }
      showToast(`匯入完成，共 ${count} 筆客戶資料`);
      await refreshFileList();
      await refreshCodeList();
    } catch (err) {
      alert("匯入失敗：" + (err && err.message ? err.message : "檔案格式不正確"));
    }
    e.target.value = "";
  });
}

let flClients = [];          // 最近一次讀到的客戶清單

function flMatch(c, kw) {
  if (!kw) return true;
  return c.id.toLowerCase().includes(kw) || (c.name || "").toLowerCase().includes(kw)
    || addressText(c).toLowerCase().includes(kw);
}

async function refreshFileList() {
  const clients = await clientList();
  flClients = clients;
  const keyword = document.getElementById("search-box").value.trim().toLowerCase();

  const pcCount = await pcCounts();
  const consents = await consentMap();
  const filtered = clients.filter((c) => flMatch(c, keyword));
  const tbody = document.getElementById("file-list-body");
  tbody.innerHTML = "";
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" style="color:#999;text-align:center;">尚無資料</td></tr>`;
    if (document.getElementById("cl-count")) document.getElementById("cl-count").textContent = "";
    return;
  }
  filtered.forEach((c) => {
    // 每個人都顯示壽險、產險；沒有的淡色
    const nLife = (c.policies || []).length, nPc = pcCount[c.id] || 0;
    const tags = `<span class="fl-tag life${nLife ? "" : " off"}">壽險 ${nLife}</span><span class="fl-tag pc${nPc ? "" : " off"}">產險 ${nPc}</span>${consentLamp(consents.has(c.id), true)}`;
    const tr = document.createElement("tr");
    tr.dataset.id = c.id;
    if (c.id === currentDetailId) tr.classList.add("on");
    tr.innerHTML = `<td><div class="fl-who"><span class="fl-av">${escHtml((c.name || "?").slice(0, 1))}</span><span><b>${escHtml(c.name)}</b><small>${escHtml(c.id)}${c.gender ? "・" + escHtml(c.gender) : ""}</small></span></div></td><td class="fl-tags">${tags}</td>
      <td><span class="icon-btn delete-client-btn" data-id="${escHtml(c.id)}">刪除</span></td>`;
    // 點整列打開客戶資料卡（編輯資料在資料卡裡）
    tr.addEventListener("click", (e) => {
      if (e.target.classList.contains("delete-client-btn")) return;
      openDetail(c.id);
    });
    tr.querySelector(".delete-client-btn").addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(`確定要刪除客戶「${c.id} ${c.name}」嗎？這位客戶的資產負債資料與報表快照也會一起刪除，此動作無法復原。`)) return;
      await clientDelete(c.id);
      showToast("已刪除");
      refreshFileList();
    });
    tbody.appendChild(tr);
  });
  if (document.getElementById("cl-count")) document.getElementById("cl-count").textContent = `${filtered.length} 位${keyword ? `（共 ${clients.length} 位）` : ""}`;
  dockDetail(); // 預設不開任何客戶，等使用者點選
}

// ========================= 詳細資料：寬螢幕時放在清單右邊，窄螢幕維持彈出視窗 =========================
function dockDetail() {
  const m = document.getElementById("detail-modal"), side = document.getElementById("cl-side");
  if (!m || !side) return false;
  const wide = window.matchMedia("(min-width: 1100px)").matches;
  if (wide && m.parentElement !== side) { side.appendChild(m); m.classList.add("docked"); document.getElementById("tab-filelist").classList.add("split"); }
  if (!wide && m.parentElement === side) { document.body.appendChild(m); m.classList.remove("docked"); document.getElementById("tab-filelist").classList.remove("split"); }
  side.classList.toggle("has", wide && !m.hidden);
  return wide;
}
window.addEventListener("resize", () => dockDetail());

// ========================= 詳細資料 Modal =========================
function bindModal() {
  document.getElementById("btn-close-modal").addEventListener("click", closeModal);
  document.getElementById("detail-modal").addEventListener("click", (e) => {
    if (e.target.id === "detail-modal" && !e.target.classList.contains("docked")) closeModal();
  });
}

function closeModal() {
  document.getElementById("detail-modal").hidden = true;
  currentDetailId = null;
  document.querySelectorAll("#file-list-body tr.on").forEach((r) => r.classList.remove("on"));
  dockDetail();
}

// ========================= 西元／民國切換 =========================
function bindEraSwitch() {
  // 開關本身在上方「客戶管理」列最右邊（shared/cm-nav.js），這裡只負責重畫本頁
  window.onEraChange = () => {
    // 生日滾輪的年份標籤換掉（實際值存在 data-year，不受影響）
    document.querySelectorAll("#wheel-year .wheel-item").forEach((el) => (el.textContent = fmtYear(Number(el.dataset.year))));
    // 資料卡開著的話重畫
    if (!document.getElementById("detail-modal").hidden && currentDetailId) openDetail(currentDetailId);
  };
}
function syncEraLabels() { /* 已移到 cm-nav.js */ }

// ========================= 保單目錄 =========================
const CATALOG_KEY = "eastone.catalogExpanded";
function catalogExpanded() {
  try { return localStorage.getItem(CATALOG_KEY) === "1"; } catch { return false; }
}
const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const money = (n) => (Number(n) || 0).toLocaleString();
const saText = (v, unit) => (v === "" || v == null ? "" : `${v}${unit || ""}`);

function catalogCollapsed(policies) {
  return `
    <table>
      <thead><tr><th>保單號碼</th><th>主約</th><th>幣別</th></tr></thead>
      <tbody>
        ${policies.map((p, i) => `<tr class="detail-policy-row" data-i="${i}" title="點一下修改這張保單">
            <td>${escHtml(p.policy_no)}</td>
            <td>${escHtml(p.main_code)}${p.main_name ? " " + escHtml(p.main_name) : ""}</td>
            <td>${escHtml(p.currency || "TWD")}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

function catalogExpandedHtml(policies) {
  return `<div class="pc-list">${policies.map((p, i) => {
    const L = p.life;
    const M = (L && L.main) || {};
    const cur = M.currency || p.currency || "TWD";
    const mainMeta = L
      ? [M.company, L.insured_name && `被保人 ${L.insured_name}`, L.effective_date && `生效 ${fmtDate(L.effective_date)}`,
         L.pay_mode, M.term, saText(M.sum_assured, M.sa_unit) && `保額 ${saText(M.sum_assured, M.sa_unit)}`,
         M.premium !== "" && M.premium != null && `保費 ${money(M.premium)}`].filter(Boolean)
      : [];
    const riders = (L && L.riders) || [];
    const pct = L && L.discount && L.discount.on ? Number(L.discount.pct) || 0 : 0;
    const total = Number(p.total_premium) || 0;
    return `
      <div class="pc-policy detail-policy-row" data-i="${i}" title="點一下修改這張保單">
        <div class="pc-head">
          <b class="pc-no">${escHtml(p.policy_no || "（未填號碼）")}</b>
          ${L && L.status ? `<span class="pc-status${L.status === "正常" ? "" : " warn"}">${escHtml(L.status)}</span>` : ""}
          ${L ? "" : `<span class="pc-todo">待補詳細資料</span>`}
          <span class="pc-cur">${escHtml(cur)}</span>
        </div>
        <div class="pc-item pc-main">
          <span class="pc-tag">主約</span>
          <div><div class="pc-name">${escHtml([M.code || p.main_code, M.name || p.main_name].filter(Boolean).join(" ") || "—")}</div>
          ${mainMeta.length ? `<div class="pc-meta">${mainMeta.map(escHtml).join("　")}</div>` : ""}</div>
        </div>
        ${riders.map((r) => {
          const meta = [r.insured_name && `被保人 ${r.insured_name}`, r.term, saText(r.sum_assured, r.sa_unit) && `保額 ${saText(r.sum_assured, r.sa_unit)}`,
            r.premium !== "" && r.premium != null && `保費 ${money(r.premium)}`].filter(Boolean);
          return `<div class="pc-item pc-rider"><span class="pc-tag rider">附約</span>
            <div><div class="pc-name">${escHtml([r.code, r.name].filter(Boolean).join(" "))}</div>
            ${meta.length ? `<div class="pc-meta">${meta.map(escHtml).join("　")}</div>` : ""}</div></div>`;
        }).join("")}
        ${L ? `<div class="pc-total">每期保費合計 <b>${money(total)}</b>${pct ? `　折扣 ${pct}% 後 <b>${money(Math.round(total * (1 - pct / 100)))}</b>` : ""}</div>` : ""}
      </div>`;
  }).join("")}</div>`;
}

let currentDetailId = null;
// 健診日＋一年（2/29 → 隔年 2/28）
// 保單健診（主人 115/12/09）：每年在生日月的前一個月做；這輪前 10 個月內做過就算完成；沒填生日才用上次健診滿一年
const checkupNext = (birthday, last) => {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (birthday) {
    const bm = +birthday.slice(5, 7) - 1;
    let s = new Date(t.getFullYear(), bm - 1, 1);
    if ((t - new Date(s.getFullYear(), s.getMonth() + 1, 0)) / 864e5 > 31) s = new Date(t.getFullYear() + 1, bm - 1, 1);
    const from = new Date(s); from.setMonth(from.getMonth() - 10);
    const done = !!last && new Date(last) >= from;
    if (done) s = new Date(s.getFullYear() + 1, s.getMonth(), 1);
    return { date: ymd(s), month: s.getMonth() + 1, year: s.getFullYear(), byBirthday: true, done };
  }
  if (!last) return null;
  const d = new Date(last); d.setFullYear(d.getFullYear() + 1);
  return { date: ymd(d), month: d.getMonth() + 1, year: d.getFullYear(), byBirthday: false, done: false };
};
const nextYear = (iso) => { const [y, m, d] = iso.split("-").map(Number); const t = new Date(Date.UTC(y + 1, m - 1, d)); if (t.getUTCMonth() !== m - 1) t.setUTCDate(0); return t.toISOString().slice(0, 10); };

// 服務紀錄：日日行事曆「業務熊」的行程會自動記進來，也可以在這裡手動補
async function loadSvcLog(c) {
  const box = document.getElementById("svc-log"); if (!box) return;
  const { data, error } = await sb.from("arthur_contacts").select("id, kind, happened_on, at_time, place, note, cal_event_id")
    .or(`client_id.eq.${c.id},and(client_id.is.null,client_name.eq.${JSON.stringify(c.name || "")})`).order("happened_on", { ascending: false }).limit(100);
  if (error) { box.innerHTML = `<p style="color:#999;">服務紀錄讀取失敗</p>`; return; }
  box.innerHTML = data.length ? data.map((r) => `<div class="svc-row">
      <span class="svc-day">${escHtml(fmtDate(r.happened_on))}${r.at_time ? " " + escHtml(r.at_time.slice(0, 5)) : ""}</span>
      <b class="svc-kind">${escHtml(r.kind || "")}</b>
      <span class="svc-note">${escHtml([r.place, r.note].filter(Boolean).join("・"))}</span>
      <span class="svc-src">${r.cal_event_id ? "📅 行事曆" : ""}</span></div>`).join("") : `<p style="color:#999;">還沒有服務紀錄。日日行事曆寫「業務熊」並選客戶，就會自動記到這裡。</p>`;
  const btn = document.getElementById("svc-add-btn"), form = document.getElementById("svc-form");
  btn.onclick = () => { form.hidden = !form.hidden; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { data: u } = await sb.auth.getUser();
    const { data: own } = await sb.rpc("app_uid");
    const { error: err } = await sb.from("arthur_contacts").insert({ owner: own || u.user.id, client_id: c.id, client_name: c.name || "", kind: document.getElementById("svc-kind").value,
      happened_on: document.getElementById("svc-day").value, note: document.getElementById("svc-note").value.trim() || null });
    if (err) { showToast("沒存成功，請再試一次"); return; }
    form.hidden = true; document.getElementById("svc-note").value = ""; showToast("已記下"); loadSvcLog(c);
  };
}

async function openDetail(clientId) {
  const c = await clientGet(clientId);
  if (!c) {
    showToast("查無此客戶");
    return;
  }
  currentDetailId = c.id;
  const email = c.email_local ? `${c.email_local}@${c.email_domain || ""}` : "—";
  const fullAddress = [c.zip_code, c.city, c.district, c.address_detail].filter(Boolean).join(" ");
  const policies = c.policies || [];
  const expanded = catalogExpanded();
  const pcList = await pcPoliciesOf(c.id);
  const csList = (await consentMap(true)).get(c.id) || [];

  document.getElementById("detail-content").innerHTML = `
    <div class="detail-row">
      <div class="detail-cell"><span>客戶ID</span><strong>${escHtml(c.id)}</strong></div>
      <div class="detail-cell"><span>被保險人</span><strong>${escHtml(c.name)}</strong></div>
      <div class="detail-cell"><span>性別</span><strong>${escHtml(c.gender || "—")}</strong></div>
    </div>
    <div class="detail-row">
      <div class="detail-cell"><span>生日</span><strong>${c.birthday ? fmtDate(c.birthday) : "—"}</strong></div>
      <div class="detail-cell"><span>星座</span><strong>${escHtml(c.zodiac || "—")}</strong></div>
      <div class="detail-cell"><span>實際年齡</span><strong>${c.actual_age ?? "—"}</strong></div>
      <div class="detail-cell"><span>保險年齡</span><strong>${c.insurance_age ?? "—"}</strong></div>
    </div>
    <div class="detail-row">
      <div class="detail-cell"><span>信箱</span><strong>${escHtml(email)}</strong></div>
      <div class="detail-cell"><span>電話</span><strong>${escHtml(c.phone || "—")}</strong></div>
    </div>
    <div class="detail-row">
      <div class="detail-cell detail-full dt-addr">
        <div><span>地址</span><strong>${escHtml(fullAddress || "—")}</strong>${(c.other_addresses || []).map((a) => `<strong class="dt-addr-more">其他：${escHtml(a)}</strong>`).join("")}</div>
        <button type="button" class="btn-secondary dt-edit" id="btn-edit-client">編輯資料</button>
      </div>
    </div>
    <div class="detail-row">
      <div class="detail-cell dt-ck">
        <span>上次健診日</span>
        <div class="dt-ck-line">
          <input type="date" id="dt-checkup" value="${escHtml(c.last_checkup || "")}" max="${new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)}">
          <button type="button" class="dt-mini-btn" id="dt-checkup-today">今天</button>
        </div>
        <em class="dt-none">${(() => { const k = checkupNext(c.birthday, c.last_checkup); return k ? (k.byBirthday ? `下次 ${k.year - 1911} 年 ${k.month} 月（生日前一個月）` : `下次 ${escHtml(fmtDate(k.date))} 前`) : "尚未登錄"; })()}</em>
      </div>
      <div class="detail-cell dt-cs">
        <span>個資同意書</span>
        <div class="dt-ck-line">
          ${consentLamp(csList.length > 0)}
          ${csList.length ? `<em class="dt-none">${csList.length} 個檔案・${escHtml(fmtDate(csList[0].created_at.slice(0, 10)))} 上傳</em>` : ""}
        </div>
        <div class="dt-ck-line">
          <a class="dt-mini-btn" href="../forms/privacy-consent-v1.0.pdf" download="東石家族辦公室_個資同意書_v1.0.pdf">下載空白同意書</a>
          <button type="button" class="dt-mini-btn" id="cs-esign">✍️ 電子簽署</button>
          <button type="button" class="dt-mini-btn" id="cs-upload">上傳已簽名的同意書</button>
          ${csList.map((x, i) => `<button type="button" class="dt-mini-btn" data-csview="${x.id}">開啟${csList.length > 1 ? " " + (i + 1) : ""}</button>`).join("")}
          ${csList.length ? `<button type="button" class="dt-mini-btn danger" id="cs-clear">刪除</button>` : ""}
        </div>
      </div>
    </div>
    <div class="detail-section-title catalog-title">
      <span>人壽保單${policies.length ? `（${policies.length}）` : ""}</span>
      ${policies.length ? `<label class="catalog-toggle" title="收合／展開主附約內容">
        <span class="catalog-state">${expanded ? "展開" : "收合"}</span>
        <input type="checkbox" id="catalog-switch" class="switch-input"${expanded ? " checked" : ""}>
        <span class="switch" aria-hidden="true"></span>
      </label>` : ""}
    </div>
    <div id="catalog-body">${policies.length ? (expanded ? catalogExpandedHtml(policies) : catalogCollapsed(policies)) : `<p style="color:#999;">尚無人壽保單</p>`}</div>
    <div class="detail-section-title"><span>產險保單${pcList.length ? `（${pcList.length}）` : ""}</span></div>
    <div class="pc-list">${pcList.length ? pcList.map((p) => `<a class="pc-row" href="../policies/index.html#list">
      <b>${escHtml(p.data.plate_number || p.data.category || "產險")}</b>
      <span>${escHtml(p.data.brand_model || "")}</span>
      <span>${escHtml([p.data.has_compulsory ? "強制險" : "", p.data.has_voluntary ? "任意險" : ""].filter(Boolean).join("＋"))}</span>
      <span>${p.data.policy_end_date ? "到期 " + escHtml(fmtDate(p.data.policy_end_date)) : ""}</span>
      <span class="num">${p.data.total_premium ? Number(p.data.total_premium).toLocaleString("zh-TW") + " 元" : ""}</span></a>`).join("") : `<p style="color:#999;">尚無產險保單</p>`}</div>
    <div class="detail-section-title"><span>服務紀錄</span><button type="button" class="btn-secondary svc-add-btn" id="svc-add-btn">＋ 新增一筆</button></div>
    <form id="svc-form" class="svc-form" hidden>
      <select id="svc-kind">${["理賠", "契變", "解約", "簽約", "面談", "保單健診", "資產健診", "其他"].map((k) => `<option>${k}</option>`).join("")}</select>
      <input type="date" id="svc-day" value="${new Date().toLocaleDateString("sv-SE")}">
      <input id="svc-note" maxlength="200" placeholder="備註（選填）">
      <button type="submit" class="btn-primary">儲存</button>
    </form>
    <div id="svc-log" class="svc-log"><p style="color:#999;">讀取中…</p></div>
    <div class="detail-actions">
      <button type="button" class="btn-primary" id="btn-policy-client">新增／修改保單</button>
      <button type="button" class="btn-secondary btn-checkup" id="btn-checkup">保單健診報告</button>
      <button type="button" class="btn-secondary" id="btn-portal">邀請客戶查看保單</button>
    </div>
    <div id="portal-box" class="portal-box" hidden></div>
    <div id="pick-kind" class="pick-kind" hidden>
      <b>要新增哪一種保單？</b>
      <div class="pick-kind-btns">
        <button type="button" class="btn-primary" id="pick-life">人壽保單</button>
        <button type="button" class="btn-primary" id="pick-pc">產險保單</button>
      </div>
    </div>
  `;

  loadSvcLog(c);
  const policyUrl = (i) => `policy.html?id=${encodeURIComponent(c.id)}${i == null ? "" : "&i=" + i}`;
  const bindRows = () => document.querySelectorAll("#catalog-body .detail-policy-row").forEach((el) =>
    el.addEventListener("click", () => (location.href = policyUrl(el.dataset.i))));
  bindRows();

  const sw = document.getElementById("catalog-switch");
  if (sw) sw.addEventListener("change", () => {
    try { localStorage.setItem(CATALOG_KEY, sw.checked ? "1" : "0"); } catch { /* 記不住也沒關係 */ }
    document.querySelector(".catalog-state").textContent = sw.checked ? "展開" : "收合";
    document.getElementById("catalog-body").innerHTML = sw.checked ? catalogExpandedHtml(policies) : catalogCollapsed(policies);
    bindRows();
  });

  // 新增／修改保單：先選人壽或產險
  document.getElementById("btn-policy-client").addEventListener("click", () => {
    const box = document.getElementById("pick-kind");
    box.hidden = !box.hidden;
    if (!box.hidden) box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
  document.getElementById("pick-life").addEventListener("click", () => { location.href = policyUrl(null); });
  document.getElementById("pick-pc").addEventListener("click", () => { location.href = `../policies/index.html?client=${encodeURIComponent(c.id)}`; });
  // 上次健診日：選日期或按「今天完成健診」就存
  const saveCheckup = async (date) => {
    try {
      const rec = await clientSaveCheckup(c.id, date);
      const i = flClients.findIndex((x) => x.id === c.id);
      if (i >= 0) flClients[i] = rec;
      showToast(date ? `已記錄健診日 ${fmtDate(date)}` : "已清除健診日");
      openDetail(c.id);
    } catch (err) { showToast(err.message); }
  };
  document.getElementById("dt-checkup").addEventListener("change", (e) => saveCheckup(e.target.value));
  document.getElementById("dt-checkup-today").addEventListener("click", () =>
    saveCheckup(new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)));
  document.getElementById("btn-edit-client").addEventListener("click", () => {
    closeModal();
    startEditClient(c.id);
  });
  document.getElementById("btn-portal").addEventListener("click", () => portalInvite(c));
  bindConsent(c, csList);
  // 保單健診報告：目前是試算版（以被保人為單位、跨客戶抓保單）
  document.getElementById("btn-checkup").addEventListener("click", () => {
    location.href = `checkup.html?id=${encodeURIComponent(c.id)}`;
  });

  document.getElementById("detail-modal").hidden = false;
  document.querySelectorAll("#file-list-body tr").forEach((r) => r.classList.toggle("on", r.dataset.id === c.id));
  if (dockDetail()) document.getElementById("cl-side").scrollTop = 0;
}


// ---------- 客戶專區（my/）：產生邀請碼，客戶註冊後唯讀查看自己的保單 ----------
async function portalInvite(c) {
  const box = document.getElementById("portal-box");
  box.hidden = false;
  box.textContent = "產生邀請碼中…";
  try {
    const { data: links } = await sb.from("portal_links").select("email,created_at").eq("client_id", c.id);
    const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const rnd = crypto.getRandomValues(new Uint8Array(8));
    const code = [...rnd].map((n) => abc[n % abc.length]).join("");
    const { error } = await sb.from("portal_invites").insert({ code, client_id: c.id });
    if (error) throw error;
    const url = new URL(`../my/index.html?invite=${code}`, location.href).href;
    const msg = `${c.name} 您好，這是東石家族辦公室的「我的保單」查詢連結，點開後用您的手機號碼註冊即可查看保單（唯讀）；忘記密碼時再跟我要一組新的邀請碼即可重設：\n${url}\n邀請碼：${code}（14 天內有效，限用一次）`;
    box.innerHTML = `<div><b>邀請碼 ${code}</b>（14 天內有效、限用一次）</div>
      <div class="portal-url">${escHtml(url)}</div>
      <button type="button" class="btn-primary" id="portal-copy">複製邀請訊息</button>
      ${links && links.length ? `<div class="portal-linked">已綁定帳號：${links.map((l) => escHtml(String(l.email || "").replace("@phone.eastone.invalid", "（手機）"))).join("、")}
        <button type="button" class="btn-secondary" id="portal-unlink">解除綁定</button></div>` : ""}`;
    document.getElementById("portal-copy").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(msg); showToast("已複製，貼到 LINE 傳給客戶即可"); } catch { prompt("請手動複製：", msg); }
    });
    const ub = document.getElementById("portal-unlink");
    if (ub) ub.addEventListener("click", async () => {
      if (!confirm(`確定解除 ${c.name} 的客戶專區綁定？解除後對方就看不到保單。`)) return;
      const { error: e2 } = await sb.from("portal_links").delete().eq("client_id", c.id);
      if (e2) return showToast("解除失敗：" + e2.message);
      showToast("已解除綁定"); portalInvite(c);
    });
  } catch (err) {
    box.textContent = "產生邀請碼失敗：" + (err.message || err);
  }
}


// ---------- 客戶管理整合：產險保單（policies 資料表，以被保人身分證字號對應客戶ID） ----------
let pcCache = null;
async function pcAll() {
  if (pcCache) return pcCache;
  // 主管檢視成員時，讀該成員的產險保單（RPC 會確認主管身分）
  const { data, error } = VIEW_OWNER
    ? await sb.rpc("team_policies", { p_owner: VIEW_OWNER })
    : await sb.from("policies").select("id,data").order("id", { ascending: false });
  if (error) { console.warn("讀取產險保單失敗", error); return []; }
  pcCache = data || [];
  setTimeout(() => { pcCache = null; }, 30000);
  return pcCache;
}
async function pcCounts() {
  const m = {};
  (await pcAll()).forEach((p) => { const k = String(p.data.insured_id_number || "").toUpperCase(); if (k) m[k] = (m[k] || 0) + 1; });
  return m;
}
async function pcPoliciesOf(id) {
  const k = String(id || "").toUpperCase();
  return (await pcAll()).filter((p) => String(p.data.insured_id_number || "").toUpperCase() === k);
}


// ---------- 個資同意書：下載空白 PDF、上傳客戶簽好的（拍照或掃描），燈號顯示是否已上傳 ----------
// 檔案放在私有 bucket「fin-docs」：<業務員 uid>/<客戶ID>/consent-…；紀錄在 client_consents
let consentCache = null;
async function consentMap(fresh) {
  if (!consentCache || fresh) {
    const { data, error } = await sb.from("client_consents").select("id,client_id,file_path,file_name,created_at").order("created_at", { ascending: false });
    consentCache = new Map();
    if (!error) (data || []).forEach((r) => { if (!consentCache.has(r.client_id)) consentCache.set(r.client_id, []); consentCache.get(r.client_id).push(r); });
  }
  return consentCache;
}
function consentLamp(ok, compact) {
  return `<span class="cs-lamp ${ok ? "on" : "off"}${compact ? " sm" : ""}" title="個資同意書${ok ? "已上傳" : "未上傳"}"><i></i>${compact ? "同意書" : ok ? "已上傳" : "未上傳"}</span>`;
}
async function csShrink(file) {
  if (!/^image\//.test(file.type) || file.type === "image/gif") return file;
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return file;
  const k = Math.min(1, 2400 / Math.max(img.width, img.height));
  if (k === 1 && file.size < 3.5e6) return file;
  const cv = document.createElement("canvas"); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.85));
  return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
}
function bindConsent(c, list) {
  const es = document.getElementById("cs-esign");
  if (es) es.addEventListener("click", async () => {
    if (!window.EastoneSign) { alert("電子簽署元件尚未載入，請重新整理"); return; }
    let agent = {};
    try { const { data } = await sb.from("team_members").select("name, life_license").eq("user_id", APP_UID).maybeSingle(); if (data) agent = { name: data.name, license: data.life_license }; } catch { /* 略過 */ }
    const r = await EastoneSign.consent({ client: c, agent, root: "../" });
    if (!r) return;
    try {
      showToast("存檔中…");
      const d = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
      const path = `${APP_UID}/${c.id}/consent-esign-${Date.now()}.jpg`;
      const up = await sb.storage.from("fin-docs").upload(path, r.blob, { contentType: "image/jpeg" });
      if (up.error) throw new Error("上傳失敗：" + up.error.message);
      const ins = await sb.from("client_consents").insert({ client_id: c.id, file_path: path, file_name: `個資同意書_電子簽署_${d}.jpg`, mime: "image/jpeg", signed_on: d, via: "esign" });
      if (ins.error) throw new Error("存檔失敗：" + ins.error.message);
      showToast("電子簽署完成，同意書已存檔");
      await consentMap(true);
      openDetail(c.id);
    } catch (e) { alert(e.message || e); }
  });
  document.getElementById("cs-upload").addEventListener("click", () => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*,application/pdf"; inp.multiple = true;
    inp.onchange = async () => {
      const files = [...(inp.files || [])];
      if (!files.length) return;
      try {
        showToast("上傳中…");
        const { data: { user } } = await sb.auth.getUser();
        for (const raw of files) {
          if (raw.size > 25 * 1024 * 1024) throw new Error(`「${raw.name}」超過 25MB`);
          const f = await csShrink(raw);
          const ext = f.type === "application/pdf" ? "pdf" : (f.type.split("/")[1] || "jpg");
          const path = `${APP_UID || user.id}/${c.id}/consent-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
          const up = await sb.storage.from("fin-docs").upload(path, f, { contentType: f.type });
          if (up.error) throw new Error("上傳失敗：" + up.error.message);
          const ins = await sb.from("client_consents").insert({ client_id: c.id, file_path: path, file_name: raw.name, mime: f.type });
          if (ins.error) throw new Error("存檔失敗：" + ins.error.message);
        }
        showToast("同意書已上傳");
        await consentMap(true);
        openDetail(c.id);
        if (typeof refreshFileList === "function" && document.getElementById("file-list-body")) refreshFileList();
      } catch (e) { alert(e.message || e); }
    };
    inp.click();
  });
  document.querySelectorAll("[data-csview]").forEach((b) => b.addEventListener("click", async () => {
    const x = list.find((r) => r.id === b.dataset.csview);
    const { data, error } = await sb.storage.from("fin-docs").createSignedUrl(x.file_path, 300);
    if (error) { alert("開啟失敗：" + error.message); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  }));
  const del = document.getElementById("cs-clear");
  if (del) del.addEventListener("click", async () => {
    if (!confirm(`刪除 ${c.name} 已上傳的個資同意書（${list.length} 個檔案）？燈號會變回紅燈。`)) return;
    await sb.storage.from("fin-docs").remove(list.map((x) => x.file_path));
    await sb.from("client_consents").delete().in("id", list.map((x) => x.id));
    await consentMap(true);
    openDetail(c.id);
    refreshFileList();
  });
}
