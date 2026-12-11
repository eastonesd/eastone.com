// ============================================================
// 產險管理（客戶保單管理）- 前端邏輯
// ============================================================

const CURRENT_ROC_YEAR = new Date().getFullYear() - 1911;
const CURRENT_AD_YEAR = new Date().getFullYear();

const state = {
  category: null, // 'vehicle' | 'personal' | 'business'（今天只做 vehicle 與 personal）
  plate: '', vehicleType: '',
  hasCompulsory: false, compulsoryPolicyNo: '',
  hasVoluntary: false, voluntaryPolicyNo: '',
  volRows: {}, // 任意險每一列：rowId -> {checked, variant, amounts: {代號: 保額}}
  legacyVoluntary: [], // 舊版才有、新清單已拿掉的任意險項目（原樣保留，不會因為編輯而消失）
  personalItems: {}, // id -> {checked, plans: []}
  insuredName: '',
  totalPremium: '', compulsoryPremium: '', voluntaryPremium: '',
  periodStart: { y: null, m: 1, d: 1 },
  periodEnd: { y: null, m: 1, d: 1 },
  // 汽/機車：強制險與任意險各自的保期；任意險可勾「同強制險」
  volStart: { y: null, m: 1, d: 1 },
  volEnd: { y: null, m: 1, d: 1 },
  volSameAsComp: true,
  license: { y: null, m: 1, d: 1 },
  mfg: { y: null, m: 1 },
  displacement: '', seatingCapacity: 2,
  engineNumber: '', brandModel: '',
  insuredIdNumber: '',
  birth: { y: null, m: 1, d: 1 },
  phoneSuffix: '',
  emailLocal: '', emailDomain: 'gmail.com', emailDomainCustom: '',
  zipcode: '', city: '', district: '', addressDetail: '',
  employer: '', jobTitle: '', // 個人保險專用：在職公司／職稱
};

const CATEGORIES = [
  { id: 'vehicle', label: '汽/機車保險', enabled: true },
  { id: 'personal', label: '個人保險', enabled: true },
];

const VEHICLE_TYPES = ['00 小輕', '01 普輕', '02 普重', '32 大重', '35 微電二輪', '03 自小客', '04 自小貨', '05 自大客', '06 自大貨',
  '07 營小客', '08 營小貨', '09 營大客', '10 營大貨', '14 租小客', '15 個人計程車', '19 公司自小貨', '20 公司自大貨', '22 客貨兩用'];
// 舊資料只有「汽車／普重／大重」三種，讀取時換成新的車種代號
const LEGACY_VTYPE = { '汽車': '03 自小客', '普重': '02 普重', '大重': '32 大重' };
const normVType = (v) => LEGACY_VTYPE[v] || v || '';
// 機車／汽車：依車種判斷，任意險清單跟著切換（沒選車種時先當機車）
const MOTO_VT = ['00', '01', '02', '32', '35'];
function vehKind(vt) {
  const c = String(normVType(vt)).slice(0, 2);
  return !c || MOTO_VT.includes(c) ? 'moto' : 'car';
}
const KIND_NAME = { moto: '機車', car: '汽車' };

// ------------------------------------------------------------
// 任意險：每個代號的名稱與常用保額
// old：舊版用過的名稱，讀舊資料時對得回來
// ------------------------------------------------------------
const COMPULSORY_AMOUNT = '20萬/300萬';   // 強制險法定保額：財損以外，每人體傷 20 萬／死亡失能 300 萬
const P_BODY = ['每人100萬/每一事故200萬', '每人200萬/每一事故400萬', '每人300萬/每一事故600萬'];
const P_PROP = ['30萬', '50萬', '100萬', '200萬'];
const P_EXCESS = ['300萬', '500萬', '1000萬'];
const P_PASSENGER = ['每人100萬/每一事故100萬', '每人200萬/每一事故200萬'];
const VOL_CODES = {
  // ----- 車損險（保額選填） -----
  '0G':       { name: '機車火災事故險', presets: [], optional: true },
  '0J':       { name: '車體免追償', noAmount: true },
  '0K':       { name: '交通費用附加險', presets: ['1千/3萬'], optional: true },
  '0L':       { name: '汽車限額車碰車對撞', presets: [], optional: true, fields: 'replace' },
  '0X':       { name: '特定事故汽機車代車費用補償險', presets: [], optional: true, fields: 'daily' },
  '18':       { name: '機車整車失竊損失險', presets: [], optional: true, fields: 'replace' },
  // ----- 附加條款（不需保額） -----
  'KP02':     { name: '車隊附加條款（法人專用｜100台以上）', noAmount: true },
  'KP05':     { name: '教練車使用附加條款', noAmount: true },
  'KP12':     { name: '車隊附加條款（法人專用｜5台以上）', noAmount: true },
  'KP17':     { name: '營業機車附加條款', noAmount: true },
  // ----- 責任險 -----
  '27A':      { name: '慰問金保險-乙型', presets: ['5萬'], old: ['慰問金保險'] },
  '27A1':     { name: '慰問金保險-甲型', presets: ['5萬'] },
  '31':       { name: '第三人責任險-體傷', presets: P_BODY, old: ['三責（傷害）', '第三人責任險（傷害）'] },
  '32':       { name: '第三人責任險-財損', presets: P_PROP, old: ['三責（財損）', '第三人責任險（財損）'] },
  '30G':      { name: '超額責任險-甲式', presets: P_EXCESS, old: ['超額責任險 甲式'] },
  '30G1':     { name: '超額責任險-乙式(保險期間)', presets: P_EXCESS, old: ['超額責任險 乙式(保險期間)', '超額 乙式', '超額責任險 乙式'] },
  '30G2':     { name: '超額責任險-乙式(每一事故)', presets: P_EXCESS, old: ['超額責任險 乙式(每一事故)'] },
  '3B27':     { name: '機車第三人責任-慰問金', presets: ['5萬'], old: ['機車第三人責任險-慰問金'] },
  '3B31':     { name: '機車第三人責任-傷害', presets: P_BODY, old: ['機車第三人責任險-傷害'] },
  '3B32':     { name: '機車第三人責任-財損', presets: P_PROP, old: ['機車第三人責任險-財損'] },
  '3FA':      { name: '機車第三人責任保險-單一保額型', presets: ['500萬', '800萬', '1000萬'], old: ['機車第三人責任險-單一保額型'] },
  '38':       { name: '刑事訴訟律師費用補償險', presets: ['5萬'], old: ['刑事律師費用', '刑事律師費用補償險'] },
  '50B':      { name: '駕傷實支', presets: ['5萬/100萬'], old: ['駕駛人傷害險-實支實付', '駕傷（實支）'] },
  '59':       { name: '駕傷（機車單一事故）', presets: ['20萬/200萬', '20萬/300萬'], old: ['單一事故駕駛人傷害險-機車'] },
  '51A':      { name: '乘客體傷責任險', presets: P_PASSENGER, old: ['乘客傷害險'] },
  '51A+275A': { name: '乘客體傷責任險＋附加慰問金甲型', presets: ['100萬/100萬/10萬', '200萬/200萬/10萬'] },
  '51A+275B': { name: '乘客體傷責任險＋附加慰問金乙型', presets: ['100萬/100萬/5萬', '200萬/200萬/5萬'] },
  '77C':      { name: '道路救援費用險', presets: ['30公里/3萬', '50公里/5萬', '100公里/10萬'], old: ['道路救援費用保險', '道路救援', '道路救援險'] },
  '6AA1':     { name: '租賃電池損失責任保險', presets: ['2.5萬', '3萬', '4萬', '5萬'] },
  '83F1':     { name: '享安心家庭綜合保險-家庭財物被竊', presets: ['5000/50%/5萬', '10000/50%/10萬', '10000/100%/15萬'] },
  '83F2':     { name: '享安心家庭綜合保險-家庭日常生活責任', presets: ['50萬', '100萬', '150萬', '200萬'] },

  // ================= 汽車險（富邦 汽車險-標準版） =================
  // ----- 車體／竊盜（保額選填） -----
  '05':       { name: '車體損失險乙式', presets: [], optional: true },
  '09':       { name: '車體損失險丙式', presets: [], optional: true },
  '07':       { name: '車體全損免折舊', noAmount: true },
  '11':       { name: '竊盜損失保險(自負額10%)', presets: [], optional: true },
  '17':       { name: '竊盜全損免折舊', noAmount: true },
  // ----- 責任險 -----
  '58A':      { name: '交通事故傷害險-含住院日額', presets: [], optional: true },
  '58B':      { name: '交通事故傷害險-不含住院日額', presets: [], optional: true },
  '30A':      { name: '超額責任險-甲式', presets: P_EXCESS },
  '30B':      { name: '超額責任附加條款-乙式(每一期間)', presets: P_EXCESS },
  '30B1':     { name: '超額責任附加條款-乙式(每一事故)', presets: P_EXCESS },
  '33':       { name: '多倍保障保險失能責任增額附加條款', presets: ['400萬', '600萬'] },
  '38A':      { name: '刑事訴訟律師費用補償險(38A)', presets: ['5萬', '10萬', '20萬'] },
  '50':       { name: '駕駛人傷害險', presets: ['100萬', '200萬'] },
  '50A':      { name: '駕駛人傷害險-實支實付', presets: ['100萬', '200萬'] },
  '51C1':     { name: '乘客體傷責任險', presets: ['100萬', '400萬', '800萬'], old: ['第三人責任險-附加乘客體傷責任'] },
  '52A':      { name: '僱主體傷責任險', presets: [], optional: true },
  '53A1':     { name: '旅客責任保險', presets: [], optional: true },
  '55A':      { name: '增額乘客責任險-甲式', presets: [], optional: true },
  '55B':      { name: '增額乘客責任險-乙式', presets: [], optional: true },
  '59D1':     { name: '單一事故駕駛人傷害險(汽車)', presets: [], optional: true },
  '79A':      { name: '汽車國道拖吊交通費用補償保險', presets: [], optional: true },
  '83G1':     { name: '享安心家庭綜合保險-車內動產被竊', presets: [], optional: true },
  '83G2':     { name: '享安心家庭綜合保險-車內寵物意外費用', presets: [], optional: true },
  '83G3':     { name: '享安心家庭綜合保險-車內寵物意外責任', presets: [], optional: true },
  '2Q31':     { name: '第三人體傷例假日或國道附加條款', noAmount: true },
  '2Q32':     { name: '第三人財損例假日或國道附加條款', noAmount: true },
  '2Q50':     { name: '駕駛人傷害例假日或國道附加條款', noAmount: true },
  '2Q51':     { name: '乘客體傷例假日或國道附加條款', noAmount: true },
  // ----- 附加條款 -----
  'KM01':     { name: '約定月折舊', noAmount: true },
  'KM02':     { name: '車體險零配件增額', presets: [], optional: true },
  'KP22':     { name: '汽車車體損失保險稀有廠牌高價車型附加條款', noAmount: true },
};
// 同一個代號在汽車險的常用保額不同時，另外列
const CAR_PRESETS = {
  '31': ['200萬', '400萬', '1000萬', '3000萬'],
  '32': ['10萬', '20萬', '30萬', '50萬'],
  '38': ['5萬', '10萬', '20萬'],
  '27A': ['5萬'], '27A1': ['5萬'],
};
function presetsOf(code, kind = vehKind(state.vehicleType)) {
  return (kind === 'car' && CAR_PRESETS[code]) || VOL_CODES[code].presets || [];
}
// 畫面上的列（依這個順序顯示）
//   variants：勾選後用下拉選其中一種
//   bundle：勾選就是整組一起投保（不能拆開）
//   group：同一組的任一項被勾起來時（且同組都還沒勾），其他項一併勾選；之後可以個別取消
const VOL_SECTIONS = [
  { key: 'damage', title: '車損險' },
  { key: 'liab',   title: '責任險' },
  { key: 'clause', title: '附加條款' },
];
// kinds：只在機車（moto）或汽車（car）出現；沒寫＝兩邊都有
//   badge：卡片上顯示的代號（列 id 需唯一，汽車版同代號的列用 C 結尾區分）
const VK_M = ['moto'], VK_C = ['car'];
const VOL_ROWS = [
  // ---- 機車 ----
  { row: '0G', codes: ['0G'], section: 'damage', kinds: VK_M },
  { row: '0J', codes: ['0J'], section: 'damage' },
  { row: '0K', codes: ['0K'], section: 'damage', kinds: VK_M },
  { row: '0L', codes: ['0L'], section: 'damage', kinds: VK_M },
  { row: '0X', codes: ['0X'], section: 'damage', kinds: VK_M },
  { row: '18', codes: ['18'], section: 'damage', autoWith: ['0K'], kinds: VK_M },   // 勾 18 自動勾 0K，0K 可再取消
  // ---- 汽車：車體／竊盜 ----
  { row: '05', codes: ['05'], section: 'damage', kinds: VK_C },
  { row: '09', codes: ['09'], section: 'damage', kinds: VK_C },
  { row: '07', codes: ['07'], section: 'damage', kinds: VK_C },
  { row: '11', codes: ['11'], section: 'damage', kinds: VK_C },
  { row: '17', codes: ['17'], section: 'damage', kinds: VK_C },
  // ---- 責任險 ----
  { row: '27', label: '慰問金保險', variants: ['27A', '27A1'], group: 'tp', section: 'liab' },
  { row: '31', codes: ['31'], group: 'tp', section: 'liab' },
  { row: '32', codes: ['32'], group: 'tp', section: 'liab' },
  { row: '30', label: '超額責任險', variants: ['30G', '30G1', '30G2'], section: 'liab', kinds: VK_M },
  { row: '30C', badge: '30', label: '超額責任險', variants: ['30A', '30B', '30B1'], section: 'liab', kinds: VK_C },
  { row: '33', codes: ['33'], section: 'liab', kinds: VK_C },
  { row: '3B', label: '機車第三人責任（慰問金＋傷害＋財損）', bundle: ['3B27', '3B31', '3B32'], section: 'liab', kinds: VK_M },
  { row: '3FA', codes: ['3FA'], section: 'liab', kinds: VK_M },
  { row: '38', codes: ['38'], section: 'liab', kinds: VK_M },
  { row: '38C', badge: '38', label: '刑事訴訟律師費用補償險', variants: ['38', '38A'], section: 'liab', kinds: VK_C },
  { row: '50B', codes: ['50B'], section: 'liab', kinds: VK_M },
  { row: '50C', badge: '50', label: '駕駛人傷害險', variants: ['50', '50A'], section: 'liab', kinds: VK_C },
  { row: '59', codes: ['59'], section: 'liab', kinds: VK_M },
  { row: '59D1', codes: ['59D1'], section: 'liab', kinds: VK_C },
  { row: '51A', label: '乘客體傷責任險', variants: ['51A', '51A+275A', '51A+275B'], section: 'liab', kinds: VK_M },
  { row: '51C1', codes: ['51C1'], section: 'liab', kinds: VK_C },
  { row: '52A', codes: ['52A'], section: 'liab', kinds: VK_C },
  { row: '53A1', codes: ['53A1'], section: 'liab', kinds: VK_C },
  { row: '55', label: '增額乘客責任險', variants: ['55A', '55B'], section: 'liab', kinds: VK_C },
  { row: '58', label: '交通事故傷害險', variants: ['58A', '58B'], section: 'liab', kinds: VK_C },
  { row: '77C', codes: ['77C'], section: 'liab' },
  { row: '79A', codes: ['79A'], section: 'liab', kinds: VK_C },
  { row: '6AA1', codes: ['6AA1'], section: 'liab', kinds: VK_M },
  { row: '83', label: '享安心家庭綜合保險', variants: ['83F1', '83F2'], section: 'liab', kinds: VK_M },
  { row: '83C', badge: '83', label: '享安心家庭綜合保險', variants: ['83F1', '83F2', '83G1', '83G2', '83G3'], section: 'liab', kinds: VK_C },
  { row: '2Q31', codes: ['2Q31'], section: 'liab', kinds: VK_C },
  { row: '2Q32', codes: ['2Q32'], section: 'liab', kinds: VK_C },
  { row: '2Q50', codes: ['2Q50'], section: 'liab', kinds: VK_C },
  { row: '2Q51', codes: ['2Q51'], section: 'liab', kinds: VK_C },
  // ---- 附加條款 ----
  { row: 'KP02', codes: ['KP02'], section: 'clause', kinds: VK_M },
  { row: 'KP05', codes: ['KP05'], section: 'clause', kinds: VK_M },
  { row: 'KP12', codes: ['KP12'], section: 'clause', kinds: VK_M },
  { row: 'KP17', codes: ['KP17'], section: 'clause', kinds: VK_M },
  { row: 'KM01', codes: ['KM01'], section: 'clause', kinds: VK_C },
  { row: 'KM02', codes: ['KM02'], section: 'clause', kinds: VK_C },
  { row: 'KP22', codes: ['KP22'], section: 'clause', kinds: VK_C },
];
const rowsFor = (kind = vehKind(state.vehicleType)) => VOL_ROWS.filter(d => !d.kinds || d.kinds.includes(kind));
// 這一列目前要投保的代號（變體列只算選中的那一個）
function rowCodes(def, st) {
  if (def.variants) return [st.variant || def.variants[0]];
  return def.bundle || def.codes;
}
function rowOfCode(code, kind) {
  return rowsFor(kind).find(d => (d.variants || d.bundle || d.codes).includes(code));
}
function codeFromSaved(v) {
  if (v.id && VOL_CODES[v.id]) return v.id;
  return Object.keys(VOL_CODES).find(c => VOL_CODES[c].name === v.item || (VOL_CODES[c].old || []).includes(v.item)) || null;
}
// 整理存檔的投保內容：舊名稱換成代號；同一列已經有新資料時，重複的舊項目丟掉
function normalizeVoluntary(items, kind) {
  const list = (items || []).slice().sort((a, b) => (b.id ? 1 : 0) - (a.id ? 1 : 0));
  const usedRows = new Set();
  const out = [];
  list.forEach(v => {
    const code = codeFromSaved(v);
    const def = code && rowOfCode(code, kind);
    if (!def) { out.push({ ...v, id: null }); return; }
    if (usedRows.has(def.row) && !(def.bundle && !out.some(o => o.id === code))) return;
    usedRows.add(def.row);
    if (out.some(o => o.id === code)) return;
    out.push({ id: code, item: VOL_CODES[code].name, amount: v.amount || '' });
  });
  return out;
}
// 需要多格輸入的保額：replace（重置價＋保額）、daily（日額×天數＝保額）
function parseMoney(x) {
  const t = String(x || '').replace(/[,，\s元]/g, '');
  const m = t.match(/^([\d.]+)(萬|千)?$/);
  if (!m) return NaN;
  return parseFloat(m[1]) * (m[2] === '萬' ? 10000 : m[2] === '千' ? 1000 : 1);
}
function fmtMoney(n) {
  if (!isFinite(n) || n <= 0) return '';
  return n >= 10000 && n % 1000 === 0 ? `${n / 10000}萬` : `${n.toLocaleString()}元`;
}
function multiParts(kind, amount) {
  const a = String(amount || '');
  const m = kind === 'replace' ? a.match(/^重置價(.*)／保額(.*)$/) : a.match(/^日額(.*)×(.*)天＝(.*)$/);
  return m ? m.slice(1) : (kind === 'replace' ? ['', a] : ['', '', a]);
}
function multiAmount(kind, parts) {
  if (kind === 'replace') return parts.some(Boolean) ? `重置價${parts[0]}／保額${parts[1]}` : '';
  return parts.some(Boolean) ? `日額${parts[0]}×${parts[1]}天＝${parts[2]}` : '';
}
// 目前勾選的任意險（給確認頁與存檔用）
function selectedVoluntary() {
  const out = [];
  rowsFor().forEach(def => {
    const st = state.volRows[def.row];
    if (!st || !st.checked) return;
    rowCodes(def, st).forEach(code => out.push({ id: code, item: VOL_CODES[code].name, amount: (st.amounts || {})[code] || '' }));
  });
  return out;
}

const EMAIL_DOMAINS = ['gmail.com', 'yahoo.com.tw','kimo.com', 'outlook.com', 'hotmail.com', 'icloud.com', '其他'];

// 個人保險商品清單。presets 是可選的「計畫」；沒有 presets 時看 note：
// note 含「請輸入」→ 顯示一個文字輸入框（例如憑證號碼）；
// 其他 note（例如單一方案說明）→ 純提示文字，不需要額外輸入。
const PERSONAL_ITEMS = [
  { id: 'accident015', name: '十全兒童2.0', presets: ['計畫A', '計畫B', '計畫C','傷害加值一', '傷害加值二', '醫療加值一', '醫療加值二'] },
  { id: 'accident123', name: '十全大補增安心', presets: ['計畫A', '計畫B', '計畫C', '計畫D', '加值一', '加值二', '加值三', '加值四'] },
  { id: 'accident004', name: '十全大補勞安型-四類', presets: ['計畫A', '計畫B', '計畫C', '加值一', '加值二', '加值三'] },
  { id: 'accident056', name: '十全大補勞安型-五、六類', presets: ['計畫A', '計畫B', '加值一', '加值二',] },
  { id: 'accident085', name: '璀璨人生', presets: ['計畫A', '計畫B', '計畫C'] },
  { id: 'accident111', name: '三星報喜', presets: ['計畫A', '計畫B', '計畫C', '計畫D', '加值一', '加值二'] },
  { id: 'medical060', name: '健康守護+3.0', presets: ['計畫A', '計畫B', '計畫C'] },
  { id: 'cancer064', name: '愛藥即時', presets: ['計畫A', '計畫B', '加值一', '加值二'] },
  { id: 'cancer065', name: '防癌無憂', presets: [], note: '此商品為單一方案，無法選擇計畫' },
  { id: 'travel001', name: '一期逐夢', presets: ['計畫A', '計畫B', '計畫C', '計畫D申根', '計畫E申根'] },
  { id: 'travel002', name: '快樂旅平卡', presets: [], note: '請輸入憑證號碼' },
  { id: 'travel003', name: '公教旅平卡', presets: [], note: '請輸入憑證號碼' },
];

// ---------- helpers ----------
function pad2(n) { return String(n).padStart(2, '0'); }
function rocToIso(y, m, d) {
  if (!y) return null;
  const iso = `${Number(y) + 1911}-${pad2(m || 1)}-${pad2(d || 1)}`;
  return iso;
}
// 車牌統一加「-」：英數交界處斷開；舊式混合牌照 6 碼依 3-3 或 4-2
function fmtPlate(p) {
  const raw = String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!raw) return '';
  const m = raw.match(/^([A-Z]+)(\d+)$/) || raw.match(/^(\d+)([A-Z]+)$/);
  if (m) return `${m[1]}-${m[2]}`;
  if (raw.length === 6) return /^\d{4}/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : `${raw.slice(0, 3)}-${raw.slice(3)}`;
  if (raw.length === 7) return `${raw.slice(0, 3)}-${raw.slice(3)}`;
  return raw;
}
// 民國年三碼／月兩碼／日兩碼，例：115/12/02、078/04/25
function rocYmd(y, m, d) { return y ? `${String(y).padStart(3, '0')}/${pad2(m || 1)}/${pad2(d || 1)}` : ''; }
// 西元年四碼／月兩碼，例：2021/11
function adYm(y, m) { return y ? `${y}/${pad2(m || 1)}` : ''; }
function range(a, b) { const arr = []; for (let i = a; i <= b; i++) arr.push(i); return arr; }

// ---------- wheel picker ----------
// Item height must match static/style.css .wheel-col .opt { height:40px; }
const WHEEL_ITEM_H = 40;
// Higher = less sensitive (more scroll distance needed to move one row).
const WHEEL_STEP_THRESHOLD = 90;

function renderWheelGroup(container, columns) {
  container.innerHTML = `
    <div class="wheel-group">
      <div class="wheel-frame"></div>
      ${columns.map(col => `
        <div class="wheel-col" data-col="${col.id}">
          <div class="pad"></div>
          ${col.items.map((it, idx) => `<div class="opt" data-index="${idx}">${it.label}</div>`).join('')}
          <div class="pad"></div>
        </div>
      `).join('')}
    </div>
    <div class="wheel-captions">
      ${columns.map(col => `<div class="wheel-caption">${col.caption}</div>`).join('')}
    </div>
  `;
  columns.forEach(col => {
    const colEl = container.querySelector(`.wheel-col[data-col="${col.id}"]`);
    let initIdx = col.items.findIndex(it => it.value === col.initialValue);
    if (initIdx < 0) initIdx = 0;
    let currentIndex = initIdx;

    function clampIdx(idx) { return Math.max(0, Math.min(col.items.length - 1, idx)); }
    function goTo(idx, smooth) {
      idx = clampIdx(idx);
      currentIndex = idx;
      colEl.scrollTo({ top: idx * WHEEL_ITEM_H, behavior: smooth === false ? 'auto' : 'smooth' });
      updateWheelCenter(colEl, idx);
      col.onChange && col.onChange(col.items[idx].value);
    }

    goTo(initIdx, false);

    // Native scroll (touch drag / trackpad momentum) — settle to nearest row when it stops.
    let settleTimer = null;
    colEl.addEventListener('scroll', () => {
      const roughIdx = clampIdx(Math.round(colEl.scrollTop / WHEEL_ITEM_H));
      updateWheelCenter(colEl, roughIdx);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => goTo(roughIdx), 140);
    });

    // Mouse wheel: move exactly one row per accumulated threshold, instead of
    // letting raw deltaY (which varies wildly by device) fling past the target.
    let wheelAccum = 0;
    colEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      wheelAccum += e.deltaY;
      if (Math.abs(wheelAccum) >= WHEEL_STEP_THRESHOLD) {
        const dir = wheelAccum > 0 ? 1 : -1;
        wheelAccum = 0;
        goTo(currentIndex + dir);
      }
    }, { passive: false });

    // Tap/click any visible row to jump straight to it.
    colEl.querySelectorAll('.opt').forEach(opt => {
      opt.addEventListener('click', () => goTo(parseInt(opt.dataset.index, 10)));
    });
  });
}
function updateWheelCenter(colEl, idx) {
  colEl.querySelectorAll('.opt').forEach(o => o.classList.remove('center'));
  const t = colEl.querySelector(`.opt[data-index="${idx}"]`);
  if (t) t.classList.add('center');
}

// ============================================================
// STEP DEFINITIONS
// ============================================================
function getSteps() {
  // 編輯時類別不能改，直接跳過類別頁
  const steps = state.editingId ? [] : [stepCategory()];
  if (state.category === 'vehicle') {
    steps.push(stepPlate());
    steps.push(stepVoluntaryItems());
    steps.push(stepPremium());
    steps.push(stepPeriod());
    steps.push(stepInsuredInfo());
    steps.push(stepVehicleInfo());
    steps.push(stepReview());
  } else if (state.category === 'personal') {
    steps.push(stepPersonalProducts());
    steps.push(stepPremium());
    steps.push(stepPeriod());
    steps.push(stepInsuredInfo());
    steps.push(stepReview());
  }
  return steps;
}

function stepCategory() {
  return {
    eyebrow: '保單類別', title: '請選擇要建立的保單類別',
    render() {
      const locked = !!state.editingId;
      return `
        <div class="option-grid cat-grid" id="f_category">
          ${CATEGORIES.map(c => {
            const selected = state.category === c.id;
            const disabled = !c.enabled || locked;
            return `
            <div class="option-card ${selected ? 'selected' : ''}" data-cat="${c.id}"
                 style="${disabled ? 'opacity:.45; cursor:not-allowed;' : ''}">
              ${c.label}
              ${!c.enabled ? '<div style="font-weight:400; font-size:11px; margin-top:4px;">尚未開放</div>' : ''}
            </div>`;
          }).join('')}
        </div>
        ${locked ? '<p class="step-sub" style="margin-top:14px;">編輯既有資料時，保單類別不可更改。</p>' : ''}
      `;
    },
    afterRender(root) {
      if (state.editingId) return; // 編輯模式下鎖定類別，不能改
      root.querySelectorAll('#f_category .option-card').forEach(card => {
        const cat = CATEGORIES.find(c => c.id === card.dataset.cat);
        if (!cat.enabled) return;
        card.addEventListener('click', () => {
          if (state.category !== cat.id) {
            // 切換類別時，把另一類別專屬的欄位清掉，避免資料互相污染
            state.category = cat.id;
          }
          root.querySelectorAll('#f_category .option-card').forEach(c => c.classList.remove('selected'));
          card.classList.add('selected');
        });
      });
    },
    collect() {
      if (!state.category) { alert('請選擇保單類別'); return false; }
      const cat = CATEGORIES.find(c => c.id === state.category);
      if (!cat.enabled) { alert('這個類別尚未開放'); return false; }
      return true;
    }
  };
}

function stepPlate() {
  return {
    eyebrow: '車輛基本資料', title: '車牌號碼與車種',
    render() {
      return `
        <div class="field">
          <label>車牌號碼</label>
          <div class="hint">已建過檔的車牌（例如之前只建了強制險），輸入後按下一步會自動帶入原本的資料。</div>
          <input type="text" class="plate-input" id="f_plate" placeholder="ABC-1234" value="${state.plate}" maxlength="10">
        </div>
        <div class="field">
          <label>車種</label>
          <div class="option-grid vtype-grid" id="f_vtype">
            ${VEHICLE_TYPES.map(v => `<div class="option-card ${state.vehicleType === v ? 'selected' : ''}" data-v="${v}">${v}</div>`).join('')}
          </div>
        </div>`;
    },
    afterRender(root) {
      const plateInput = root.querySelector('#f_plate');
      plateInput.addEventListener('input', () => {
        const pos = plateInput.selectionStart;
        plateInput.value = plateInput.value.toUpperCase();
        plateInput.setSelectionRange(pos, pos);
      });
      root.querySelectorAll('#f_vtype .option-card').forEach(card => {
        card.addEventListener('click', () => {
          root.querySelectorAll('#f_vtype .option-card').forEach(c => c.classList.remove('selected'));
          card.classList.add('selected');
          state.vehicleType = card.dataset.v;
        });
      });
    },
    collect(root) {
      state.plate = fmtPlate(root.querySelector('#f_plate').value);
      if (!state.plate) { alert('請輸入車牌號碼'); return false; }
      if (!state.editingId) {
        // 保單歸戶：同車牌已經建過檔，就把之前的資料帶進來接著補（例如先有強制險，再加任意險）
        return dbGetAll().then(rows => {
          const norm = (x) => String(x || '').replace(/[\s\-－]/g, '').toUpperCase();
          const hit = rows.find(r => r.category !== 'personal' && norm(r.plate_number) === norm(state.plate));
          if (hit) {
            loadStateFromRecord(hit);
            currentIndex = getSteps().findIndex(st => st.key === 'vol') - 1;
            return true;
          }
          if (!state.vehicleType) { alert('請選擇車種'); return false; }
          return true;
        });
      }
      if (!state.vehicleType) { alert('請選擇車種'); return false; }
      return true;
    }
  };
}

function stepVoluntaryItems() {
  const amountPicker = (code, cur) => {
    const def = VOL_CODES[code];
    if (def.fields) {
      const parts = multiParts(def.fields, cur);
      const labels = def.fields === 'replace' ? ['重置價', '保額'] : ['日額', '天數', '保額（日額×天數）'];
      return `<div class="amount-multi" data-code="${code}" data-kind="${def.fields}">${labels.map((l, i) => `
        <label><span>${l}</span><input type="text" data-i="${i}" value="${escH(parts[i] || '')}" ${def.fields === 'daily' && i === 2 ? 'readonly' : ''}
          placeholder="${def.fields === 'daily' ? ['例 1000', '例 15', '自動計算'][i] : '例 60萬'}"></label>`).join('')}</div>`;
    }
    const presets = presetsOf(code);
    if (!presets.length) return `<input type="text" class="amount-custom show" data-code="${code}" placeholder="保額（選填）" value="${cur || ''}">`;
    const isCustom = cur && !presets.includes(cur);
    return `
      <div class="amount-row">
        ${presets.map(p => `<div class="amount-chip ${cur === p ? 'selected' : ''}" data-code="${code}" data-val="${p}">${p}</div>`).join('')}
        <div class="amount-chip ${isCustom ? 'selected' : ''}" data-code="${code}" data-val="__other__">其他</div>
      </div>
      <input type="text" class="amount-custom ${isCustom ? 'show' : ''}" data-code="${code}" placeholder="請輸入保額" value="${isCustom ? cur : ''}">`;
  };
  const rowState = (row) => (state.volRows[row] = state.volRows[row] || { checked: false, variant: '', amounts: {} });

  return {
    key: 'vol',
    eyebrow: '投保內容明細', title: '投保內容與保額',
    render() {
      const panelOf = (def, st) => {
        if (def.variants && !st.variant) st.variant = def.variants[0];
        const title = def.label || VOL_CODES[def.codes[0]].name;
        if (!def.variants && !def.bundle && VOL_CODES[def.codes[0]].noAmount) return '';
        let detail;
        if (def.variants) {
          detail = `
            <select class="vol-variant" data-row="${def.row}">
              ${def.variants.map(c => `<option value="${c}" ${st.variant === c ? 'selected' : ''}>${c}　${VOL_CODES[c].name}</option>`).join('')}
            </select>
            <div class="vol-amount" data-row="${def.row}">${amountPicker(st.variant, st.amounts[st.variant])}</div>`;
        } else if (def.bundle) {
          detail = def.bundle.map(c => `
            <div class="vol-sub"><div class="vol-sub-name">${c}　${VOL_CODES[c].name}</div>${amountPicker(c, st.amounts[c])}</div>`).join('');
        } else {
          detail = amountPicker(def.codes[0], st.amounts[def.codes[0]]);
        }
        return `
        <div class="vol-panel ${st.checked ? 'show' : ''}" id="vpanel_${def.row}">
          <div class="vol-panel-head"><span class="vol-code">${def.badge || def.row}</span><b>${title}</b>
            ${def.bundle ? '<span class="vol-hint">三項綁定</span>' : ''}
            ${!def.variants && !def.bundle && VOL_CODES[def.codes[0]].optional ? '<span class="vol-opt">保額選填</span>' : ''}
          </div>
          ${detail}
        </div>`;
      };
      const kindRows = rowsFor();
      const anyVol = kindRows.some(d => rowState(d.row).checked) || state.legacyVoluntary.length > 0;
      const comp = `
        <section class="vol-section">
          <div class="vol-head">強制險
            <input type="text" class="vol-no" id="f_compulsory_no" placeholder="強制險保單號碼" value="${escH(state.compulsoryPolicyNo)}" ${state.hasCompulsory ? '' : 'hidden'}>
          </div>
          <div class="vol-grid">
            <button type="button" class="vol-card ${state.hasCompulsory ? 'on' : ''}" id="vcard_21"><b>21</b><small>強制險</small></button>
          </div>
        </section>
        <div class="vol-head">任意險<span class="vol-hint">${KIND_NAME[vehKind(state.vehicleType)]}險清單</span>
          <input type="text" class="vol-no" id="f_voluntary_no" placeholder="任意險保單號碼" value="${escH(state.voluntaryPolicyNo)}" ${anyVol ? '' : 'hidden'}>
        </div>`;
      return comp + VOL_SECTIONS.map(sec => {
        const defs = kindRows.filter(d => d.section === sec.key);
        if (!defs.length) return '';
        const hint = sec.key === 'liab' ? '<span class="vol-hint">27／31／32 一組</span>' : sec.key === 'clause' ? '<span class="vol-opt">不需保額</span>' : '';
        return `
        <section class="vol-section">
          <div class="vol-section-title">${sec.title}${hint}</div>
          <div class="vol-grid">
            ${defs.map(def => {
              const st = rowState(def.row);
              const title = def.label || VOL_CODES[def.codes[0]].name;
              return `<button type="button" class="vol-card ${st.checked ? 'on' : ''}" id="vcard_${def.row}" data-row="${def.row}">
                <b>${def.badge || def.row}</b><small>${title}</small></button>`;
            }).join('')}
          </div>
          <div class="vol-panels">${defs.map(def => panelOf(def, rowState(def.row))).join('')}</div>
        </section>`;
      }).join('');
    },
    afterRender(root) {
      const upper = (el) => el.addEventListener('input', () => {
        const pos = el.selectionStart; el.value = el.value.toUpperCase(); el.setSelectionRange(pos, pos);
      });
      const compNo = root.querySelector('#f_compulsory_no'), volNo = root.querySelector('#f_voluntary_no');
      upper(compNo); upper(volNo);
      compNo.addEventListener('input', () => { state.compulsoryPolicyNo = compNo.value.trim(); });
      volNo.addEventListener('input', () => { state.voluntaryPolicyNo = volNo.value.trim(); });
      root.querySelector('#vcard_21').addEventListener('click', () => {
        state.hasCompulsory = !state.hasCompulsory;
        root.querySelector('#vcard_21').classList.toggle('on', state.hasCompulsory);
        compNo.hidden = !state.hasCompulsory;
        if (state.hasCompulsory) compNo.focus();
      });
      const syncVolNo = () => {
        volNo.hidden = !(rowsFor().some(d => rowState(d.row).checked) || state.legacyVoluntary.length > 0);
      };
      const setChecked = (row, on) => {
        rowState(row).checked = on;
        root.querySelector(`#vcard_${row}`).classList.toggle('on', on);
        const panel = root.querySelector(`#vpanel_${row}`);
        if (panel) panel.classList.toggle('show', on);
        syncVolNo();
      };
      root.querySelectorAll('.vol-card').forEach(card => {
        card.addEventListener('click', () => {
          const def = VOL_ROWS.find(d => d.row === card.dataset.row);
          const on = !rowState(def.row).checked;
          if (on && def.group) {
            // 27／31／32：同組都還沒勾時，勾任何一個就三個一起勾；之後可以個別取消
            const mates = rowsFor().filter(d => d.group === def.group && d.row !== def.row);
            if (mates.every(m => !rowState(m.row).checked)) mates.forEach(m => setChecked(m.row, true));
          }
          setChecked(def.row, on);
          // 18 機車整車失竊 → 自動帶 0K 交通費用（之後可以單獨取消 0K）
          if (on && def.autoWith) def.autoWith.forEach(r => { if (!rowState(r).checked) setChecked(r, true); });
        });
      });
      const wireAmounts = (scope) => {
        scope.querySelectorAll('.amount-chip').forEach(chip => {
          chip.addEventListener('click', () => {
            const code = chip.dataset.code;
            const st = rowState(rowOfCode(code).row);
            chip.parentElement.querySelectorAll('.amount-chip').forEach(c => c.classList.remove('selected'));
            chip.classList.add('selected');
            const custom = chip.parentElement.nextElementSibling;
            if (chip.dataset.val === '__other__') {
              custom.classList.add('show');
              st.amounts[code] = custom.value.trim();
              custom.focus();
            } else {
              custom.classList.remove('show');
              st.amounts[code] = chip.dataset.val;
            }
          });
        });
        scope.querySelectorAll('.amount-custom').forEach(inp => {
          inp.addEventListener('input', () => {
            rowState(rowOfCode(inp.dataset.code).row).amounts[inp.dataset.code] = inp.value.trim();
          });
        });
        scope.querySelectorAll('.amount-multi').forEach(box => {
          const code = box.dataset.code, kind = box.dataset.kind;
          const inputs = [...box.querySelectorAll('input')];
          const sync = () => {
            if (kind === 'daily') {
              const d = parseMoney(inputs[0].value), n = parseFloat(inputs[1].value);
              inputs[2].value = isFinite(d) && isFinite(n) ? fmtMoney(d * n) : '';
            }
            rowState(rowOfCode(code).row).amounts[code] = multiAmount(kind, inputs.map(i => i.value.trim()));
          };
          inputs.forEach(i => i.addEventListener('input', sync));
        });
      };
      wireAmounts(root);
      // 變體下拉（27／30／51A／83）：換選項時保額也跟著換；同一個保額在新選項裡也有的話就保留
      root.querySelectorAll('.vol-variant').forEach(sel => {
        sel.addEventListener('change', () => {
          const st = rowState(sel.dataset.row);
          const prev = st.amounts[st.variant];
          st.variant = sel.value;
          st.amounts = { [sel.value]: prev && presetsOf(sel.value).includes(prev) ? prev : (st.amounts[sel.value] || '') };
          const box = root.querySelector(`.vol-amount[data-row="${sel.dataset.row}"]`);
          box.innerHTML = amountPicker(sel.value, st.amounts[sel.value]);
          wireAmounts(box);
        });
      });
    },
    collect(root) {
      const picked = selectedVoluntary();
      state.hasVoluntary = picked.length > 0 || state.legacyVoluntary.length > 0;
      state.compulsoryPolicyNo = root.querySelector('#f_compulsory_no').value.trim();
      state.voluntaryPolicyNo = root.querySelector('#f_voluntary_no').value.trim();
      if (!state.hasCompulsory && !state.hasVoluntary) { alert('請至少選擇一項投保內容（強制險或任意險）'); return false; }
      if (state.hasCompulsory && !state.compulsoryPolicyNo) { alert('請輸入強制險保單號碼'); return false; }
      if (state.hasVoluntary && !state.voluntaryPolicyNo) { alert('請輸入任意險保單號碼'); return false; }
      const missing = picked.find(v => !v.amount && !VOL_CODES[v.id].optional && !VOL_CODES[v.id].noAmount);
      if (missing) { alert(`請設定「${missing.id} ${missing.item}」的保額`); return false; }
      return true;
    }
  };
}

function stepPersonalProducts() {
  return {
    eyebrow: '個人保險商品', title: '選擇投保商品與計畫',
    render() {
      return PERSONAL_ITEMS.map(item => {
        const cur = state.personalItems[item.id] || { checked: false, plans: [], policyNo: '' };
        const plans = cur.plans || [];
        const hasPresets = item.presets && item.presets.length > 0;
        const needsFreeInput = !hasPresets && item.note && item.note.includes('請輸入');
        // 自訂文字＝目前選取內容裡，不屬於任何預設計畫的那一個
        const customValue = plans.find(p => !item.presets.includes(p)) || '';
        const customOn = !!customValue;
        return `
        <div class="check-row ${cur.checked ? 'checked' : ''}" id="prow_${item.id}">
          <label class="label">
          <input type="checkbox" class="p-chk" data-id="${item.id}" ${cur.checked ? 'checked' : ''}>
          <p>${item.name}</p></label>
          <input type="text" class="p-policy-no" id="ppolicy_${item.id}" data-id="${item.id}" placeholder="保單號碼"
                 value="${cur.policyNo || ''}"
                 style="max-width:160px; margin-left:auto; padding:8px 10px; border:1.5px solid var(--line); border-radius:6px; font-size:13px; font-family:inherit; ${cur.checked ? '' : 'display:none;'}">
          ${hasPresets ? `
          <div class="detail">
            <div class="amount-row">
              ${item.presets.map(p => `<div class="amount-chip ${plans.includes(p) ? 'selected' : ''}" data-id="${item.id}" data-val="${p}">${p}</div>`).join('')}
              <div class="amount-chip ${customOn ? 'selected' : ''}" data-id="${item.id}" data-val="__other__">其他</div>
            </div>
            <input type="text" class="amount-custom ${customOn ? 'show' : ''}" id="pcustom_${item.id}" placeholder="請輸入計畫名稱" value="${customValue}">
            <div class="hint" style="margin-top:6px;">可複選多個計畫</div>
          </div>` : needsFreeInput ? `
          <div class="detail">
            <input type="text" class="amount-custom show" id="pcustom_${item.id}" placeholder="${item.note}" value="${plans[0] || ''}">
          </div>` : (item.note ? `<div class="detail"><span class="hint">${item.note}</span></div>` : '')}
        </div>`;
      }).join('');
    },
    afterRender(root) {
      root.querySelectorAll('.p-chk').forEach(chk => {
        chk.addEventListener('change', () => {
          const id = chk.dataset.id;
          if (!state.personalItems[id]) state.personalItems[id] = { checked: false, plans: [], policyNo: '' };
          state.personalItems[id].checked = chk.checked;
          root.querySelector(`#prow_${id}`).classList.toggle('checked', chk.checked);
          const policyInput = root.querySelector(`#ppolicy_${id}`);
          if (policyInput) policyInput.style.display = chk.checked ? '' : 'none';
        });
      });

      root.querySelectorAll('.p-policy-no').forEach(inp => {
        inp.addEventListener('input', () => {
          const id = inp.dataset.id;
          if (!state.personalItems[id]) state.personalItems[id] = { checked: false, plans: [], policyNo: '' };
          state.personalItems[id].policyNo = inp.value.trim();
        });
      });

      // 計畫 chip：可複選，點一下加入、再點一下移除
      root.querySelectorAll('.amount-chip').forEach(chip => {
        chip.addEventListener('click', () => {
          const id = chip.dataset.id;
          const val = chip.dataset.val;
          if (!state.personalItems[id]) state.personalItems[id] = { checked: false, plans: [], policyNo: '' };
          const cur = state.personalItems[id];
          if (!cur.plans) cur.plans = [];
          const customInput = root.querySelector(`#pcustom_${id}`);

          if (val === '__other__') {
            const turningOn = !chip.classList.contains('selected');
            chip.classList.toggle('selected', turningOn);
            customInput.classList.toggle('show', turningOn);
            if (turningOn) {
              customInput.focus();
            } else {
              // 取消「其他」：把目前的自訂文字從已選清單移除
              const item = PERSONAL_ITEMS.find(i => i.id === id);
              cur.plans = cur.plans.filter(p => item.presets.includes(p));
              customInput.value = '';
            }
            return;
          }

          const idx = cur.plans.indexOf(val);
          if (idx >= 0) {
            cur.plans.splice(idx, 1);
            chip.classList.remove('selected');
          } else {
            cur.plans.push(val);
            chip.classList.add('selected');
          }
        });
      });

      root.querySelectorAll('.amount-custom').forEach(inp => {
        inp.addEventListener('input', () => {
          const id = inp.id.replace('pcustom_', '');
          if (!state.personalItems[id]) state.personalItems[id] = { checked: false, plans: [], policyNo: '' };
          const cur = state.personalItems[id];
          if (!cur.plans) cur.plans = [];
          const item = PERSONAL_ITEMS.find(i => i.id === id);
          const hasPresets = item.presets && item.presets.length > 0;
          const typed = inp.value.trim();
          if (hasPresets) {
            // 只保留原本已選的預設計畫，自訂文字永遠只有一份、放在陣列最後
            cur.plans = cur.plans.filter(p => item.presets.includes(p));
            if (typed) cur.plans.push(typed);
          } else {
            // 沒有預設計畫的商品（例如需要輸入憑證號碼），單一文字欄位
            cur.plans = typed ? [typed] : [];
          }
        });
      });
    },
    collect() {
      const checkedCount = Object.values(state.personalItems).filter(v => v.checked).length;
      if (checkedCount === 0) { alert('請至少勾選一項投保商品'); return false; }
      for (const item of PERSONAL_ITEMS) {
        const v = state.personalItems[item.id];
        if (!v || !v.checked) continue;
        const hasPresets = item.presets && item.presets.length > 0;
        const needsFreeInput = !hasPresets && item.note && item.note.includes('請輸入');
        const plans = v.plans || [];
        if ((hasPresets || needsFreeInput) && plans.length === 0) {
          alert(`請設定「${item.name}」的${hasPresets ? '計畫' : '內容'}`); return false;
        }
      }
      return true;
    }
  };
}

function stepPremium() {
  const num = (x) => Number(String(x || '').replace(/[^\d.]/g, '')) || 0;
  if (state.category !== 'vehicle') {
    return {
      eyebrow: '保費', title: '總保費',
      render() {
        return `<div class="field"><label>總保費（新台幣）</label>
          <input type="text" inputmode="numeric" id="f_premium" value="${escH(state.totalPremium)}" placeholder="例如：12500"></div>`;
      },
      afterRender() {},
      collect(root) {
        state.totalPremium = root.querySelector('#f_premium').value.trim();
        if (!state.totalPremium) { alert('請輸入總保費'); return false; }
        return true;
      }
    };
  }
  // 汽／機車：強制險、任意險各一張卡，下面自動加總
  return {
    eyebrow: '保費', title: '強制險與任意險保費',
    render() {
      const card = (key, label, on, val) => `
        <div class="prem-card ${on ? '' : 'off'}">
          <div class="prem-label">${label}</div>
          ${on ? `<input type="text" inputmode="numeric" id="f_prem_${key}" value="${escH(val)}" placeholder="保費金額">`
               : `<div class="prem-none">未投保</div>`}
        </div>`;
      return `
        <div class="prem-grid">
          ${card('comp', '強制險', state.hasCompulsory, state.compulsoryPremium)}
          ${card('vol', '任意險', state.hasVoluntary, state.voluntaryPremium)}
        </div>
        <div class="prem-total">總保費<b id="premTotal">NT$ 0</b></div>`;
    },
    afterRender(root) {
      const upd = () => {
        const c = root.querySelector('#f_prem_comp'), v = root.querySelector('#f_prem_vol');
        const t = (c ? num(c.value) : 0) + (v ? num(v.value) : 0);
        root.querySelector('#premTotal').textContent = `NT$ ${t.toLocaleString()}`;
      };
      root.querySelectorAll('.prem-card input').forEach(i => i.addEventListener('input', upd));
      upd();
    },
    collect(root) {
      const c = root.querySelector('#f_prem_comp'), v = root.querySelector('#f_prem_vol');
      state.compulsoryPremium = c ? c.value.trim() : '';
      state.voluntaryPremium = v ? v.value.trim() : '';
      if (c && !state.compulsoryPremium) { alert('請輸入強制險保費'); return false; }
      if (v && !state.voluntaryPremium) { alert('請輸入任意險保費'); return false; }
      state.totalPremium = String(num(state.compulsoryPremium) + num(state.voluntaryPremium));
      return true;
    }
  };
}

function stepPeriod() {
  // 個人保險：一組起訖日。汽/機車：強制險、任意險各一組，任意險可勾「同強制險」
  const vehicle = state.category === 'vehicle';
  const showComp = !vehicle || state.hasCompulsory;
  const showVol = vehicle && state.hasVoluntary;
  const canSame = showComp && showVol;
  const years = range(CURRENT_ROC_YEAR - 3, CURRENT_ROC_YEAR + 3).map(v => ({ label: `民國${v}`, value: v }));
  const wheels = (el, obj, idp, yearDefault) => renderWheelGroup(el, [
    { id: idp + 'y', caption: '年', items: years, initialValue: obj.y || yearDefault, onChange: v => obj.y = v },
    { id: idp + 'm', caption: '月', items: range(1, 12).map(v => ({ label: v, value: v })), initialValue: obj.m, onChange: v => obj.m = v },
    { id: idp + 'd', caption: '日', items: range(1, 31).map(v => ({ label: v, value: v })), initialValue: obj.d, onChange: v => obj.d = v },
  ]);
  return {
    eyebrow: '保險期間', title: vehicle ? '強制險與任意險保期' : '起保日與迄保日',
    subtitle: '以滾輪選擇保險期間的起訖日期（民國年／月／日）',
    render() {
      const compTitle = vehicle ? '<div class="period-title">強制險保期</div>' : '';
      return `
        ${showComp ? `
        <div class="period-block">
          ${compTitle}
          <div class="field"><label>起保日</label><div id="wheel_period_start"></div></div>
          <div class="field"><label>迄保日</label><div id="wheel_period_end"></div></div>
        </div>` : ''}
        ${showVol ? `
        <div class="period-block">
          <div class="period-title">任意險保期
            ${canSame ? `<label class="same-check"><input type="checkbox" id="chk_same" ${state.volSameAsComp ? 'checked' : ''}> 同強制險</label>` : ''}
          </div>
          <div id="vol_wheels" ${canSame && state.volSameAsComp ? 'hidden' : ''}>
            <div class="field"><label>起保日</label><div id="wheel_vol_start"></div></div>
            <div class="field"><label>迄保日</label><div id="wheel_vol_end"></div></div>
          </div>
          ${canSame ? `<p class="step-sub same-note" ${state.volSameAsComp ? '' : 'hidden'}>任意險保期與強制險相同。</p>` : ''}
        </div>` : ''}
      `;
    },
    afterRender(root) {
      if (showComp) {
        wheels(root.querySelector('#wheel_period_start'), state.periodStart, 'ps', CURRENT_ROC_YEAR);
        wheels(root.querySelector('#wheel_period_end'), state.periodEnd, 'pe', CURRENT_ROC_YEAR + 1);
      }
      if (showVol) {
        const drawVol = () => {
          wheels(root.querySelector('#wheel_vol_start'), state.volStart, 'vs', CURRENT_ROC_YEAR);
          wheels(root.querySelector('#wheel_vol_end'), state.volEnd, 've', CURRENT_ROC_YEAR + 1);
        };
        drawVol();
        const same = root.querySelector('#chk_same');
        if (same) same.addEventListener('change', () => {
          state.volSameAsComp = same.checked;
          root.querySelector('#vol_wheels').hidden = same.checked;
          root.querySelector('.same-note').hidden = !same.checked;
          if (!same.checked) {
            // 取消「同強制險」時，先帶入強制險的日期當起點再調整
            if (!state.volStart.y) Object.assign(state.volStart, state.periodStart);
            if (!state.volEnd.y) Object.assign(state.volEnd, state.periodEnd);
            drawVol();
          }
        });
      }
    },
    collect() {
      const check = (s, e, label) => {
        const a = rocToIso(s.y, s.m, s.d), b = rocToIso(e.y, e.m, e.d);
        if (!a || !b) { alert(`請設定${label}起保日與迄保日`); return false; }
        if (b <= a) { alert(`${label}迄保日必須晚於起保日`); return false; }
        return true;
      };
      if (showComp && !check(state.periodStart, state.periodEnd, vehicle ? '強制險' : '')) return false;
      if (showVol) {
        if (canSame && state.volSameAsComp) {
          state.volStart = { ...state.periodStart };
          state.volEnd = { ...state.periodEnd };
        } else if (!check(state.volStart, state.volEnd, '任意險')) return false;
        if (!showComp) { // 只有任意險：主要保期就是任意險保期
          state.periodStart = { ...state.volStart };
          state.periodEnd = { ...state.volEnd };
        }
      }
      return true;
    }
  };
}

function stepVehicleInfo() {
  return {
    eyebrow: '車籍資料', title: '車輛詳細資料',
    render() {
      const years = range(50, CURRENT_ROC_YEAR).map(v => ({ label: `民國${v}`, value: v }));
      const months = range(1, 12).map(v => ({ label: v, value: v }));
      const days = range(1, 31).map(v => ({ label: v, value: v }));
      return `
        <div class="inline-row">
          <div class="field"><label>車牌號碼</label><input type="text" value="${state.plate}" disabled></div>
          <div class="field"><label>車種</label><input type="text" value="${state.vehicleType}" disabled></div>
        </div>
        <div class="field"><label>原發照日（民國年／月／日）</label><div id="wheel_license"></div></div>
        <div class="field"><label>出廠年月（西元年／月）</label><div id="wheel_mfg"></div></div>
        <div class="inline-row">
          <div class="field"><label>排氣量（c.c.）</label><input type="text" inputmode="numeric" id="f_disp" value="${state.displacement}" placeholder="例如：1498"></div>
          <div class="field"><label>乘載人數</label><div id="wheel_seat"></div></div>
        </div>
        <div class="field"><label>引擎號碼</label><input type="text" id="f_engine" value="${state.engineNumber}"></div>
        <div class="field"><label>廠牌型式</label><input type="text" id="f_brand" value="${state.brandModel}" placeholder="例如：TOYOTA COROLLA ALTIS"></div>
      `;
    },
    afterRender(root) {
      const years = range(50, CURRENT_ROC_YEAR).map(v => ({ label: `民國${v}`, value: v }));
      renderWheelGroup(root.querySelector('#wheel_license'), [
        { id: 'ly', caption: '年', items: years, initialValue: state.license.y || CURRENT_ROC_YEAR - 5, onChange: v => state.license.y = v },
        { id: 'lm', caption: '月', items: range(1, 12).map(v => ({ label: v, value: v })), initialValue: state.license.m, onChange: v => state.license.m = v },
        { id: 'ld', caption: '日', items: range(1, 31).map(v => ({ label: v, value: v })), initialValue: state.license.d, onChange: v => state.license.d = v },
      ]);
      const adYears = range(1980, CURRENT_AD_YEAR).map(v => ({ label: v, value: v }));
      renderWheelGroup(root.querySelector('#wheel_mfg'), [
        { id: 'my', caption: '年', items: adYears, initialValue: state.mfg.y || CURRENT_AD_YEAR - 5, onChange: v => state.mfg.y = v },
        { id: 'mm', caption: '月', items: range(1, 12).map(v => ({ label: v, value: v })), initialValue: state.mfg.m, onChange: v => state.mfg.m = v },
      ]);
      renderWheelGroup(root.querySelector('#wheel_seat'), [
        { id: 'seat', caption: '人', items: range(1, 9).map(v => ({ label: v, value: v })), initialValue: state.seatingCapacity, onChange: v => state.seatingCapacity = v },
      ]);

      const wireUppercase = (inputEl) => {
        inputEl.addEventListener('input', () => {
          const pos = inputEl.selectionStart;
          inputEl.value = inputEl.value.toUpperCase();
          inputEl.setSelectionRange(pos, pos);
        });
      };
      wireUppercase(root.querySelector('#f_engine'));
      wireUppercase(root.querySelector('#f_brand'));
    },
    collect(root) {
      state.displacement = root.querySelector('#f_disp').value.trim();
      state.engineNumber = root.querySelector('#f_engine').value.trim();
      state.brandModel = root.querySelector('#f_brand').value.trim();
      if (!state.displacement) { alert('請輸入排氣量'); return false; }
      if (!state.engineNumber) { alert('請輸入引擎號碼'); return false; }
      if (!state.brandModel) { alert('請輸入廠牌型式'); return false; }
      return true;
    }
  };
}

function stepInsuredInfo() {
  return {
    eyebrow: '被保人資料', title: '被保人詳細資料',
    render() {
      return `
        <div class="field"><label>被保人姓名</label><input type="text" id="f_name" value="${escH(state.insuredName)}" placeholder="請輸入姓名"></div>
        <div class="field"><label>身分證字號</label><input type="text" id="f_id" value="${state.insuredIdNumber}" maxlength="10" placeholder="身分證或公司統編"></div>
        <div class="field"><label>出生日期（民國年／月／日）</label><div id="wheel_birth"></div></div>
        ${state.category === 'personal' ? `
        <div class="inline-row">
          <div class="field"><label>在職公司</label><input type="text" id="f_employer" value="${state.employer}" placeholder="請輸入在職公司名稱"></div>
          <div class="field"><label>職稱</label><input type="text" id="f_job_title" value="${state.jobTitle}" placeholder="請輸入職稱"></div>
        </div>` : ''}
        <div class="field"><label>聯絡電話</label>
          <div class="prefix-input"><input type="text" id="f_phone" inputmode="numeric" maxlength="10" value="${state.phoneSuffix}" placeholder="0912345678"></div>
        </div>
        <div class="field"><label>電子信箱</label>
          <div class="email-row">
            <input type="text" id="f_email_local" value="${state.emailLocal}" placeholder="your.name">
            <span class="at">@</span>
            <select id="f_email_domain">
              ${EMAIL_DOMAINS.map(d => `<option value="${d}" ${state.emailDomain === d ? 'selected' : ''}>${d}</option>`).join('')}
            </select>
          </div>
          <input type="text" id="f_email_domain_custom" class="amount-custom ${state.emailDomain === '其他' ? 'show' : ''}" placeholder="請輸入網域，例如 mycompany.com.tw" value="${state.emailDomainCustom}">
        </div>
        <div class="field"><label>住址</label>
          <div class="inline-row">
            <input type="text" id="f_zip" maxlength="3" inputmode="numeric" placeholder="郵遞區號3碼" value="${state.zipcode}">
            <select id="f_city"><option value="">縣市</option>${CITY_LIST.map(c => `<option value="${c}" ${state.city === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
            <select id="f_district"><option value="">鄉鎮市區</option></select>
          </div>
          <input type="text" id="f_addr_detail" style="margin-top:10px;" value="${state.addressDetail}" placeholder="請輸入詳細地址（路名、巷弄、門牌號）">
        </div>
      `;
    },
    afterRender(root) {
      const years = range(30, CURRENT_ROC_YEAR - 15).map(v => ({ label: `民國${v}`, value: v }));
      renderWheelGroup(root.querySelector('#wheel_birth'), [
        { id: 'by', caption: '年', items: years, initialValue: state.birth.y || CURRENT_ROC_YEAR - 35, onChange: v => state.birth.y = v },
        { id: 'bm', caption: '月', items: range(1, 12).map(v => ({ label: v, value: v })), initialValue: state.birth.m, onChange: v => state.birth.m = v },
        { id: 'bd', caption: '日', items: range(1, 31).map(v => ({ label: v, value: v })), initialValue: state.birth.d, onChange: v => state.birth.d = v },
      ]);

      const domainSelect = root.querySelector('#f_email_domain');
      const domainCustom = root.querySelector('#f_email_domain_custom');
      domainSelect.addEventListener('change', () => {
        domainCustom.classList.toggle('show', domainSelect.value === '其他');
      });

      const zipInput = root.querySelector('#f_zip');
      const citySelect = root.querySelector('#f_city');
      const districtSelect = root.querySelector('#f_district');

      function fillDistricts(city, preselect) {
        const districts = districtsForCity(city);
        districtSelect.innerHTML = `<option value="">鄉鎮市區</option>` +
          districts.map(d => `<option value="${d}" ${d === preselect ? 'selected' : ''}>${d}</option>`).join('');
      }
      if (state.city) fillDistricts(state.city, state.district);
       const idInput = root.querySelector('#f_id');
        idInput.addEventListener('input', () => {
          const start = idInput.selectionStart;
          const end = idInput.selectionEnd;
          idInput.value = idInput.value.toUpperCase();
          idInput.setSelectionRange(start, end);
      });
      zipInput.addEventListener('input', () => {
        zipInput.value = zipInput.value.replace(/\D/g, '');
        if (zipInput.value.length === 3) {
          const matches = ZIP_BY_CODE[zipInput.value];
          if (matches && matches.length) {
            citySelect.value = matches[0].city;
            fillDistricts(matches[0].city, matches.length === 1 ? matches[0].district : '');
          }
        }
      });
      citySelect.addEventListener('change', () => {
        fillDistricts(citySelect.value, '');
        zipInput.value = '';
      });
      districtSelect.addEventListener('change', () => {
        const code = ZIP_BY_DISTRICT[citySelect.value + districtSelect.value];
        if (code) zipInput.value = code;
      });
    },
    
    collect(root) {
      state.insuredName = root.querySelector('#f_name').value.trim();
      if (!state.insuredName) { alert('請輸入被保人姓名'); return false; }
      state.insuredIdNumber = root.querySelector('#f_id').value.trim().toUpperCase();
      if (window.IdCheck && !IdCheck.confirmOk(state.insuredIdNumber, '被保人身分證／統編')) return false;
      state.phoneSuffix = root.querySelector('#f_phone').value.trim();
      state.emailLocal = root.querySelector('#f_email_local').value.trim();
      state.emailDomain = root.querySelector('#f_email_domain').value;
      state.emailDomainCustom = root.querySelector('#f_email_domain_custom').value.trim();
      state.zipcode = root.querySelector('#f_zip').value.trim();
      state.city = root.querySelector('#f_city').value;
      state.district = root.querySelector('#f_district').value;
      state.addressDetail = root.querySelector('#f_addr_detail').value.trim();

      if (state.category === 'personal') {
        state.employer = root.querySelector('#f_employer').value.trim();
        state.jobTitle = root.querySelector('#f_job_title').value.trim();
        if (!state.employer) { alert('請輸入在職公司'); return false; }
        if (!state.jobTitle) { alert('請輸入職稱'); return false; }
      }

      if (!state.insuredIdNumber) { alert('請輸入身分證字號'); return false; }
      if (!state.phoneSuffix) { alert('請輸入電話號碼'); return false; }
      if (!state.emailLocal) { alert('請輸入電子信箱'); return false; }
      if (state.emailDomain === '其他' && !state.emailDomainCustom) { alert('請輸入信箱網域'); return false; }
      if (!state.zipcode || !state.city || !state.district) { alert('請完成郵遞區號／縣市／鄉鎮市區'); return false; }
      if (!state.addressDetail) { alert('請輸入詳細地址'); return false; }
      return true;
    }
  };
}

const rocText = (o) => (o && o.y ? `民國${o.y}年${o.m}月${o.d}日` : '');
function periodRows() {
  const row = (k, v) => `<div class="row"><span class="k">${k}</span><span class="v">${v}</span></div>`;
  if (state.category !== 'vehicle') return row('起保日', rocText(state.periodStart)) + row('迄保日', rocText(state.periodEnd));
  let out = '';
  if (state.hasCompulsory) out += row('強制險保期', `${rocText(state.periodStart)} ～ ${rocText(state.periodEnd)}`);
  if (state.hasVoluntary) {
    out += state.hasCompulsory && state.volSameAsComp
      ? row('任意險保期', '同強制險')
      : row('任意險保期', `${rocText(state.volStart)} ～ ${rocText(state.volEnd)}`);
  }
  return out;
}

function stepReview() {
  return {
    eyebrow: '確認建檔', title: '資料確認',
    render() {
      const domain = state.emailDomain === '其他' ? state.emailDomainCustom : state.emailDomain;

      let topBlock = '';
      if (state.category === 'vehicle') {
        const voluntaryLines = (state.hasCompulsory ? `<div class="row"><span class="k">21　強制險</span><span class="v">${COMPULSORY_AMOUNT}</span></div>` : '')
          + selectedVoluntary()
          .map(v => `<div class="row"><span class="k">${v.id}　${v.item}</span><span class="v">${v.amount || '已投保'}</span></div>`).join('')
          + state.legacyVoluntary.map(v => `<div class="row"><span class="k">${v.item}（舊項目）</span><span class="v">${v.amount || '已投保'}</span></div>`).join('');
        topBlock = `
          <div class="grp-title">車輛與險種</div>
          <div class="row"><span class="k">車牌號碼</span><span class="v">${state.plate}</span></div>
          <div class="row"><span class="k">車種</span><span class="v">${state.vehicleType}</span></div>
          ${state.hasCompulsory ? `<div class="row"><span class="k">強制險保單號碼</span><span class="v">${state.compulsoryPolicyNo}</span></div>` : ''}
          ${state.hasVoluntary ? `<div class="row"><span class="k">任意險保單號碼</span><span class="v">${state.voluntaryPolicyNo}</span></div>` : ''}
          ${voluntaryLines ? `<div class="grp-title">投保內容</div>${voluntaryLines}` : ''}
        `;
      } else if (state.category === 'personal') {
        const personalLines = Object.entries(state.personalItems)
          .filter(([, v]) => v.checked)
          .map(([id, v]) => {
            const def = PERSONAL_ITEMS.find(i => i.id === id);
            const planText = (v.plans && v.plans.length) ? v.plans.join('、') : '已投保';
            const policyLine = v.policyNo ? `<div class="row"><span class="k">${def.name} 保單號碼</span><span class="v">${v.policyNo}</span></div>` : '';
            return `<div class="row"><span class="k">${def.name}</span><span class="v">${planText}</span></div>${policyLine}`;
          }).join('');
        topBlock = `
          <div class="grp-title">個人保險商品</div>
          ${personalLines}
        `;
      }

      const vehicleInfoBlock = state.category === 'vehicle' ? `
          <div class="grp-title">車籍資料</div>
          <div class="row"><span class="k">原發照日</span><span class="v">${rocYmd(state.license.y, state.license.m, state.license.d)}</span></div>
          <div class="row"><span class="k">出廠年月</span><span class="v">${adYm(state.mfg.y, state.mfg.m)}</span></div>
          <div class="row"><span class="k">排氣量</span><span class="v">${state.displacement} c.c.</span></div>
          <div class="row"><span class="k">乘載人數</span><span class="v">${state.seatingCapacity} 人</span></div>
          <div class="row"><span class="k">引擎號碼</span><span class="v">${state.engineNumber}</span></div>
          <div class="row"><span class="k">廠牌型式</span><span class="v">${state.brandModel}</span></div>
      ` : '';

      const employmentBlock = state.category === 'personal' ? `
          <div class="row"><span class="k">在職公司</span><span class="v">${state.employer}</span></div>
          <div class="row"><span class="k">職稱</span><span class="v">${state.jobTitle}</span></div>
      ` : '';

      return `
        <div class="review-list">
          ${topBlock}

          <div class="grp-title">保費與期間</div>
          ${state.category === 'vehicle' && state.hasCompulsory ? `<div class="row"><span class="k">強制險保費</span><span class="v">NT$ ${state.compulsoryPremium}</span></div>` : ''}
          ${state.category === 'vehicle' && state.hasVoluntary ? `<div class="row"><span class="k">任意險保費</span><span class="v">NT$ ${state.voluntaryPremium}</span></div>` : ''}
          <div class="row"><span class="k">總保費</span><span class="v">NT$ ${state.totalPremium}</span></div>
          ${periodRows()}
          ${vehicleInfoBlock}
          <div class="grp-title">被保人資料</div>
          <div class="row"><span class="k">被保人</span><span class="v">${state.insuredName}</span></div>
          ${employmentBlock}
          <div class="row"><span class="k">身分證字號</span><span class="v">${state.insuredIdNumber}</span></div>
          <div class="row"><span class="k">出生日期</span><span class="v">${rocYmd(state.birth.y, state.birth.m, state.birth.d)}</span></div>
          <div class="row"><span class="k">電話</span><span class="v">09${state.phoneSuffix}</span></div>
          <div class="row"><span class="k">信箱</span><span class="v">${state.emailLocal}@${domain}</span></div>
          <div class="row"><span class="k">住址</span><span class="v">${state.zipcode} ${state.city}${state.district}${state.addressDetail}</span></div>
        </div>
      `;
    },
    afterRender() {},
    collect() { return true; },
    isFinal: true,
  };
}

// ============================================================
// CONTROLLER
// ============================================================
let currentIndex = 0;

function buildPayload() {
  const domain = state.emailDomain === '其他' ? state.emailDomainCustom : state.emailDomain;
  const common = {
    category: state.category,
    insured_name: state.insuredName,
    total_premium: state.totalPremium,
    policy_start_date: rocToIso(state.periodStart.y, state.periodStart.m, state.periodStart.d),
    policy_end_date: rocToIso(state.periodEnd.y, state.periodEnd.m, state.periodEnd.d),
    insured_id_number: state.insuredIdNumber,
    insured_birthdate: rocToIso(state.birth.y, state.birth.m, state.birth.d),
    insured_phone: '09' + state.phoneSuffix,
    insured_email: `${state.emailLocal}@${domain}`,
    insured_zipcode: state.zipcode,
    insured_city: state.city,
    insured_district: state.district,
    insured_address_detail: state.addressDetail,
  };

  if (state.category === 'personal') {
    return {
      ...common,
      personal_items: Object.entries(state.personalItems).filter(([, v]) => v.checked).map(([id, v]) => {
        const def = PERSONAL_ITEMS.find(i => i.id === id);
        return { item: def.name, plans: v.plans || [], policy_no: v.policyNo || '' };
      }),
      employer: state.employer,
      job_title: state.jobTitle,
    };
  }

  // 預設走車險（category === 'vehicle'）
  return {
    ...common,
    plate_number: fmtPlate(state.plate),
    vehicle_type: state.vehicleType,
    has_compulsory: state.hasCompulsory,
    compulsory_premium: state.hasCompulsory ? state.compulsoryPremium : '',
    voluntary_premium: state.hasVoluntary ? state.voluntaryPremium : '',
    compulsory_policy_no: state.compulsoryPolicyNo,
    has_voluntary: state.hasVoluntary,
    voluntary_policy_no: state.voluntaryPolicyNo,
    voluntary_items: state.hasVoluntary ? [...selectedVoluntary(), ...state.legacyVoluntary] : [],
    // 強制險／任意險各自的保期（policy_start/end_date 仍是主要保期：有強制險就是強制險的）
    compulsory_start_date: state.hasCompulsory ? rocToIso(state.periodStart.y, state.periodStart.m, state.periodStart.d) : null,
    compulsory_end_date: state.hasCompulsory ? rocToIso(state.periodEnd.y, state.periodEnd.m, state.periodEnd.d) : null,
    voluntary_start_date: state.hasVoluntary ? rocToIso(state.volStart.y, state.volStart.m, state.volStart.d) : null,
    voluntary_end_date: state.hasVoluntary ? rocToIso(state.volEnd.y, state.volEnd.m, state.volEnd.d) : null,
    voluntary_same_period: state.hasCompulsory && state.hasVoluntary ? state.volSameAsComp : null,
    vehicle_license_date: rocToIso(state.license.y, state.license.m, state.license.d),
    vehicle_manufacture_date: state.mfg.y ? `${state.mfg.y}-${pad2(state.mfg.m)}` : null,
    displacement: state.displacement,
    seating_capacity: state.seatingCapacity,
    engine_number: state.engineNumber,
    brand_model: state.brandModel,
  };
}

function renderRail(steps) {
  const rail = document.getElementById('rail');
  rail.innerHTML = steps.map((s, i) => `<div class="seg ${i < currentIndex ? 'done' : (i === currentIndex ? 'active' : '')}"></div>`).join('');
  document.getElementById('stepTag').textContent = `STEP ${String(currentIndex + 1).padStart(2, '0')} / ${String(steps.length).padStart(2, '0')}`;
}

function renderStep() {
  const steps = getSteps();
  if (currentIndex >= steps.length) currentIndex = steps.length - 1;
  const step = steps[currentIndex];
  doneScreenActive = false;
  renderRail(steps);

  const finalLabel = state.editingId ? '更新資料' : '完成建檔';
  const card = document.getElementById('wizardCard');
  card.innerHTML = `
    <div class="step-eyebrow">${step.eyebrow}</div>
    <div class="step-title">${step.title}</div>
    ${step.subtitle ? `<div class="step-sub">${step.subtitle}</div>` : ''}
    <div id="stepBody"></div>
    <div class="nav-row">
      <button type="button" class="btn btn-ghost" id="btnPrev" ${currentIndex === 0 ? 'disabled' : ''}>上一步</button>
      <button type="button" class="btn ${step.isFinal ? 'btn-finish' : 'btn-primary'}" id="btnNext">${step.isFinal ? finalLabel : '下一步'}</button>
    </div>
  `;
  const body = card.querySelector('#stepBody');
  body.innerHTML = step.render();
  step.afterRender(card);

  card.querySelector('#btnPrev').addEventListener('click', () => {
    currentIndex = Math.max(0, currentIndex - 1);
    renderStep();
  });
  card.querySelector('#btnNext').addEventListener('click', async () => {
    if (!(await step.collect(card))) return;
    if (step.isFinal) {
      const isEdit = !!state.editingId;
      const btn = card.querySelector('#btnNext');
      const busyLabel = isEdit ? '更新中...' : '建檔中...';
      const idleLabel = isEdit ? '更新資料' : '完成建檔';
      btn.disabled = true; btn.textContent = busyLabel;
      try {
        if (isEdit) {
          await dbUpdate(state.editingId, buildPayload());
        } else {
          await dbAdd(buildPayload());
        }
        showDoneScreen(isEdit);
      } catch (e) {
        alert((isEdit ? '更新失敗：' : '建檔失敗：') + (e && e.message ? e.message : '未知錯誤'));
        btn.disabled = false; btn.textContent = idleLabel;
      }
      return;
    }
    currentIndex++;
    renderStep();
  });
}

function showDoneScreen(isEdit) {
  doneScreenActive = true;
  const card = document.getElementById('wizardCard');
  const title = isEdit ? '更新完成' : '建檔完成';
  const verb = isEdit ? '成功更新' : '成功建立';
  const summary = state.category === 'personal'
    ? `個人保險（被保人：<b>${state.insuredName}</b>）`
    : `<b>${state.plate}</b>（${state.vehicleType}）`;
  card.innerHTML = `
    <div style="text-align:center; padding:20px 0 6px;">
      <div class="done-icon">✓</div>
      <div class="step-title" style="text-align:center;">${title}</div>
      <div class="stub" style="text-align:left; margin:0 auto 26px; max-width:420px;">
        ${summary}已${verb}保單資料。<br>
        被保人：<b>${state.insuredName}</b>
      </div>
      <button type="button" class="btn btn-primary" id="btnAnother">建立下一筆</button>
      <button type="button" class="btn btn-ghost" id="btnGoList">查看已建檔案</button>
    </div>
  `;
  document.getElementById('rail').innerHTML = '';
  const tag = document.getElementById('stepTag');
  tag.textContent = 'DONE';
  tag.classList.add('clickable');
  card.querySelector('#btnAnother').addEventListener('click', resetWizard);
  card.querySelector('#btnGoList').addEventListener('click', () => { showList(); });
}

function resetWizard() {
  Object.assign(state, {
    category: null,
    plate: '', vehicleType: '',
    hasCompulsory: false, compulsoryPolicyNo: '',
    hasVoluntary: false, voluntaryPolicyNo: '',
    volRows: {}, legacyVoluntary: [],
    personalItems: {},
    insuredName: '', totalPremium: '', compulsoryPremium: '', voluntaryPremium: '',
    periodStart: { y: null, m: 1, d: 1 },
    periodEnd: { y: null, m: 1, d: 1 },
    volStart: { y: null, m: 1, d: 1 },
    volEnd: { y: null, m: 1, d: 1 },
    volSameAsComp: true,
    license: { y: null, m: 1, d: 1 },
    mfg: { y: null, m: 1 },
    displacement: '', seatingCapacity: 2,
    engineNumber: '', brandModel: '',
    insuredIdNumber: '',
    birth: { y: null, m: 1, d: 1 },
    phoneSuffix: '',
    emailLocal: '', emailDomain: 'gmail.com', emailDomainCustom: '',
    zipcode: '', city: '', district: '', addressDetail: '',
    employer: '', jobTitle: '',
    editingId: null,
  });
  doneScreenActive = false;
  currentIndex = 0;
  showForm();
}

// ---------- list view ----------
// ========================= 分頁切換 =========================
const VIEWS = { form: 'wizardWrap', list: 'listWrap', detail: 'detailWrap', codes: 'codesWrap', cases: 'casesWrap' };
const pcWide = () => window.matchMedia('(min-width: 1100px)').matches;
let pcCur = null;           // 目前資料卡顯示的保單
function setView(v) {
  // 寬螢幕：保單彙總與資料卡並排（左清單、右資料卡）
  const split = pcWide() && (v === 'list' || v === 'detail');
  Object.entries(VIEWS).forEach(([k, id]) => { document.getElementById(id).style.display = k === v || (split && (k === 'list' || k === 'detail')) ? 'block' : 'none'; });
  document.getElementById('pcSplit').classList.toggle('split', split);
  document.getElementById('detailEmpty').hidden = !split || !!pcCur;
  document.querySelector('#detailWrap > .card:not(.pc-empty)').hidden = split && !pcCur;
  const tab = v === 'detail' ? 'list' : v;
  document.getElementById('navForm').classList.toggle('active', tab === 'form');
  document.getElementById('navList').classList.toggle('active', tab === 'list');
  document.getElementById('navCodes').classList.toggle('active', tab === 'codes');
  document.getElementById('navCases').classList.toggle('active', tab === 'cases');
  if (window.closePicker) window.closePicker();
}

// ========================= 保單彙總（比照人壽「客戶清單」） =========================
const escH = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let flKind = 'vehicle';     // 保單明細：vehicle 車險／personal 個人險
let flRecords = [];         // 最近一次讀到的保單

function recAddrText(r) { return [r.insured_city, r.insured_district, r.insured_address_detail].filter(Boolean).join(''); }
function recSummary(r) {
  return r.category === 'personal'
    ? ((r.personal_items || []).map(i => i.item).join('、') || '—')
    : (fmtPlate(r.plate_number) || '—');
}
function recMatch(r, kw) {
  if (!kw) return true;
  const k2 = kw.replace(/[\s\-－]/g, '');
  return [r.plate_number, r.insured_name, recSummary(r), recAddrText(r)]
    .some(x => { const t = String(x || '').toLowerCase(); return t.includes(kw) || (k2 && t.replace(/-/g, '').includes(k2)); });
}
async function showList() {
  if (!pcWide()) pcCur = null;
  setView('list');
  const holder = document.getElementById('recordsTableHolder');
  if (!flRecords.length) holder.textContent = '載入中...';
  flRecords = await dbGetAll();
  refreshList();
}

function refreshList() {
  const kw = document.getElementById('search-box').value.trim().toLowerCase();
  document.querySelectorAll('#flAll .kind-tab').forEach(b => b.classList.toggle('active', b.dataset.kind === flKind));

  const holder = document.getElementById('recordsTableHolder');
  const rows = flRecords.filter(r => (r.category === 'personal' ? 'personal' : 'vehicle') === flKind && recMatch(r, kw));
  const sumHead = flKind === 'personal' ? '投保商品' : '車牌號';
  if (!rows.length) {
    holder.innerHTML = `<p class="fl-empty">${kw ? '找不到符合的保單' : (flKind === 'personal' ? '目前沒有個人險保單。' : '目前沒有車險保單。')}</p>`;
    return;
  }
  holder.innerHTML = `
    <div class="records-scroll">
    <table class="records">
      <thead><tr><th>${sumHead}</th><th>被保人</th>${VIEW_OWNER ? '<th>到期日</th>' : '<th>刪除</th>'}</tr></thead>
      <tbody>
        ${rows.map(r => {
          const summary = recSummary(r);
          return `
          <tr class="record-row" data-id="${r.id}" style="cursor:pointer;">
            <td class="records-sum" title="${escH(summary)}">${escH(summary)}</td>
            <td>${escH(r.insured_name || '')}</td>
            ${VIEW_OWNER ? `<td>${escH(r.policy_end_date || '')}</td>` : `<td><span class="del-btn" data-id="${r.id}">刪除</span></td>`}
          </tr>`;
        }).join('')}
      </tbody>
    </table>
    </div>`;
  holder.querySelectorAll('.record-row').forEach(row => {
    row.classList.toggle('on', row.dataset.id === String(pcCur));
    row.addEventListener('click', () => showDetail(row.dataset.id));
  });
  if (pcWide() && rows.length && !rows.some(r => String(r.id) === String(pcCur))) showDetail(rows[0].id);
  holder.querySelectorAll('.del-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('確定要刪除這筆資料嗎？')) return;
      await dbDelete(btn.dataset.id);
      showList();
    });
  });
}

document.getElementById('search-box').addEventListener('input', refreshList);
document.querySelectorAll('#flAll .kind-tab').forEach(b => b.addEventListener('click', () => { flKind = b.dataset.kind; refreshList(); }));

// ========================= 保單條款 =========================
let codeKind = 'vehicle';
// 產險公司：險種代號表目前只有富邦產險；其他公司只顯示已建檔條款
const PC_COMPANIES = ['富邦產險', '國泰世紀產險', '新光產險', '明台產險', '和泰產險', '新安東京海上產險', '第一產險', '兆豐產險', '台灣產險', '華南產險', '旺旺友聯產險', '泰安產險', '南山產險', '安達產險', '中國信託產險'];
const PC_CODE_TABLE = '富邦產險';
function pcCompany() {
  try { return localStorage.getItem('eastone.pcCompany') || PC_CODE_TABLE; } catch { return PC_CODE_TABLE; }
}
window.pcCompany = pcCompany;
function fillPcCompanies() {
  const sel = document.getElementById('pcCompany');
  const extra = (window.pcClauseCompanies ? window.pcClauseCompanies() : []).filter(c => !PC_COMPANIES.includes(c));
  const counts = window.pcClauseCounts ? window.pcClauseCounts() : {};
  sel.innerHTML = [...PC_COMPANIES, ...extra].map(c => `<option value="${escH(c)}">${escH(c)}${counts[c] ? `（條款 ${counts[c]}）` : ''}</option>`).join('');
  sel.value = pcCompany();
  if (!sel.value) sel.value = PC_CODE_TABLE;
}
document.getElementById('pcCompany').addEventListener('change', (e) => {
  try { localStorage.setItem('eastone.pcCompany', e.target.value); } catch { /* 無痕 */ }
  showCodes();
});
async function showCodes() {
  setView('codes');
  if (window.pcClausesLoad) await window.pcClausesLoad();
  fillPcCompanies();
  const co = pcCompany();
  const hasTable = co === PC_CODE_TABLE;
  document.getElementById('codeKindTabs').hidden = !hasTable;
  if (!hasTable) {
    document.getElementById('codeHint').textContent = `${co}的險種代號表還沒建立；下方是這家公司已建檔的條款。`;
    document.getElementById('codesHolder').innerHTML = '';
    if (window.pcClausesAfter) window.pcClausesAfter(codeKind);
    return;
  }
  document.querySelectorAll('#codeKindTabs .kind-tab').forEach(b => b.classList.toggle('active', b.dataset.kind === codeKind));
  const hint = document.getElementById('codeHint');
  const holder = document.getElementById('codesHolder');
  if (codeKind === 'vehicle') {
    hint.textContent = '汽／機車保險的險種代號與常用保額，與「投保內容明細」的卡片相同。';
    const sec = (title, rows) => `<tr class="sec"><td colspan="4">${title}</td></tr>` + rows.map(([code, name, presets]) =>
      `<tr><td class="code">${escH(code)}</td><td>${escH(name)}</td><td class="presets">${escH(presets)}</td><td class="cl-cell" data-code="${escH(code)}"></td></tr>`).join('');
    const rowsOf = (kind, key) => rowsFor(kind).filter(d => d.section === key)
      .flatMap(d => d.variants || d.bundle || d.codes)
      .map(c => { const v = VOL_CODES[c]; const ps = presetsOf(c, kind); return [c, v.name, v.noAmount ? '不需保額' : ps.length ? ps.join('、') : '保額選填']; });
    const kindBlock = (kind) => `<tr class="sec"><td colspan="4"><b>【${KIND_NAME[kind]}險】</b></td></tr>`
      + VOL_SECTIONS.map(s => { const rs = rowsOf(kind, s.key); return rs.length ? sec(`${KIND_NAME[kind]}｜${s.title}`, rs) : ''; }).join('');
    holder.innerHTML = `<div class="records-scroll"><table class="codes-table">
      <thead><tr><th>代號</th><th>險種名稱</th><th>常用保額</th><th>條款</th></tr></thead>
      <tbody>
        ${sec('強制險', [['21', '強制險', '依法定保額']])}
        ${kindBlock('moto')}
        ${kindBlock('car')}
      </tbody></table></div>`;
  } else {
    hint.textContent = '個人保險商品與可選的計畫。';
    holder.innerHTML = `<div class="records-scroll"><table class="codes-table">
      <thead><tr><th>商品名稱</th><th>計畫</th></tr></thead>
      <tbody>${PERSONAL_ITEMS.map(i => `<tr><td class="code">${escH(i.name)}</td>
        <td class="presets">${escH((i.presets || []).length ? i.presets.join('、') : (i.note || ''))}</td></tr>`).join('')}</tbody>
      </table></div>`;
  }
  if (window.pcClausesAfter) window.pcClausesAfter(codeKind);
}
document.querySelectorAll('#codeKindTabs .kind-tab').forEach(b => b.addEventListener('click', () => { codeKind = b.dataset.kind; showCodes(); }));
document.getElementById('navCodes').addEventListener('click', showCodes);

// 反向操作：把一筆已存在的資料「灌回」state，讓精靈可以重複使用來編輯
function loadStateFromRecord(r) {
  let emailLocal = '', emailDomain = 'gmail.com', emailDomainCustom = '';
  if (r.insured_email && r.insured_email.includes('@')) {
    const [local, domain] = r.insured_email.split('@');
    emailLocal = local;
    if (EMAIL_DOMAINS.includes(domain)) {
      emailDomain = domain;
    } else {
      emailDomain = '其他';
      emailDomainCustom = domain;
    }
  }

  const common = {
    editingId: r.id,
    category: r.category || 'vehicle', // 舊資料沒有 category 欄位時，當作車險處理
    insuredName: r.insured_name || '',
    totalPremium: r.total_premium || '',
    // 分開記的保費；舊資料只有「3678+658」這種總保費時，拆回強制險＋任意險
    ...(() => {
      if (r.compulsory_premium != null || r.voluntary_premium != null)
        return { compulsoryPremium: r.compulsory_premium || '', voluntaryPremium: r.voluntary_premium || '' };
      const parts = String(r.total_premium || '').split('+').map(x => x.trim());
      if (r.has_compulsory && r.has_voluntary && parts.length === 2) return { compulsoryPremium: parts[0], voluntaryPremium: parts[1] };
      if (r.has_compulsory && !r.has_voluntary) return { compulsoryPremium: r.total_premium || '', voluntaryPremium: '' };
      if (r.has_voluntary && !r.has_compulsory) return { compulsoryPremium: '', voluntaryPremium: r.total_premium || '' };
      return { compulsoryPremium: '', voluntaryPremium: '' };
    })(),
    periodStart: isoToRoc(r.policy_start_date) || { y: null, m: 1, d: 1 },
    periodEnd: isoToRoc(r.policy_end_date) || { y: null, m: 1, d: 1 },
    insuredIdNumber: r.insured_id_number || '',
    birth: isoToRoc(r.insured_birthdate) || { y: null, m: 1, d: 1 },
    phoneSuffix: (r.insured_phone || '').replace(/^09/, ''),
    emailLocal, emailDomain, emailDomainCustom,
    zipcode: r.insured_zipcode || '',
    city: r.insured_city || '',
    district: r.insured_district || '',
    addressDetail: r.insured_address_detail || '',
  };

  if (common.category === 'personal') {
    const personalItems = {};
    (r.personal_items || []).forEach(v => {
      const def = PERSONAL_ITEMS.find(i => i.name === v.item);
      if (def) personalItems[def.id] = { checked: true, plans: v.plans || [], policyNo: v.policy_no || '' };
    });
    Object.assign(state, common, {
      personalItems,
      employer: r.employer || '',
      jobTitle: r.job_title || '',
    });
    return;
  }

  // 車險
  const mfgParts = r.vehicle_manufacture_date ? r.vehicle_manufacture_date.split('-') : [null, '1'];
  // 任意險：依代號（或舊名稱）放回對應的列；新清單沒有的舊項目原樣保留
  const volRows = {};
  const legacyVoluntary = [];
  const recKind = vehKind(r.vehicle_type);
  normalizeVoluntary(r.voluntary_items, recKind).forEach(v => {
    const code = v.id;
    const def = code && rowOfCode(code, recKind);
    if (!def) { legacyVoluntary.push(v); return; }
    const st = (volRows[def.row] = volRows[def.row] || { checked: true, variant: '', amounts: {} });
    if (def.variants) st.variant = code;
    st.amounts[code] = v.amount || '';
  });
  const compStart = isoToRoc(r.compulsory_start_date || r.policy_start_date);
  const compEnd = isoToRoc(r.compulsory_end_date || r.policy_end_date);
  const volStart = isoToRoc(r.voluntary_start_date || r.policy_start_date);
  const volEnd = isoToRoc(r.voluntary_end_date || r.policy_end_date);

  Object.assign(state, common, {
    plate: r.plate_number || '',
    vehicleType: normVType(r.vehicle_type),
    hasCompulsory: !!r.has_compulsory,
    compulsoryPolicyNo: r.compulsory_policy_no || '',
    hasVoluntary: !!r.has_voluntary,
    voluntaryPolicyNo: r.voluntary_policy_no || '',
    volRows, legacyVoluntary,
    periodStart: compStart || { y: null, m: 1, d: 1 },
    periodEnd: compEnd || { y: null, m: 1, d: 1 },
    volStart: volStart || { y: null, m: 1, d: 1 },
    volEnd: volEnd || { y: null, m: 1, d: 1 },
    volSameAsComp: r.voluntary_same_period != null ? !!r.voluntary_same_period
      : (r.voluntary_start_date || r.policy_start_date) === (r.compulsory_start_date || r.policy_start_date)
        && (r.voluntary_end_date || r.policy_end_date) === (r.compulsory_end_date || r.policy_end_date),
    license: isoToRoc(r.vehicle_license_date) || { y: null, m: 1, d: 1 },
    mfg: { y: mfgParts[0] ? Number(mfgParts[0]) : null, m: mfgParts[1] ? Number(mfgParts[1]) : 1 },
    displacement: r.displacement || '',
    seatingCapacity: r.seating_capacity || 2,
    engineNumber: r.engine_number || '',
    brandModel: r.brand_model || '',
  });
}

async function startEdit(id) {
  const rec = await dbGet(id);
  if (!rec) { alert('找不到這筆資料'); return; }
  loadStateFromRecord(rec);
  doneScreenActive = false;
  currentIndex = 0;
  showForm();
}

function isoToRoc(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return { y: y - 1911, m, d };
}

function renderRecordDetail(r) {
  const start = isoToRoc(r.policy_start_date);
  const end = isoToRoc(r.policy_end_date);
  const birth = isoToRoc(r.insured_birthdate);
  const isPersonal = r.category === 'personal';

  let topBlock;
  if (isPersonal) {
    const personalLines = (r.personal_items || []).map(v => {
      const planText = (v.plans && v.plans.length) ? v.plans.join('、') : '已投保';
      const policyLine = v.policy_no ? `<div class="row"><span class="k">${v.item} 保單號碼</span><span class="v">${v.policy_no}</span></div>` : '';
      return `<div class="row"><span class="k">${v.item}</span><span class="v">${planText}</span></div>${policyLine}`;
    }).join('');
    topBlock = `
      <div class="grp-title">個人保險商品</div>
      ${personalLines}
    `;
  } else {
    const license = isoToRoc(r.vehicle_license_date);
    const mfg = r.vehicle_manufacture_date ? r.vehicle_manufacture_date.split('-') : null;
    const voluntaryLines = (r.has_compulsory ? `<div class="row"><span class="k">21　強制險</span><span class="v">${COMPULSORY_AMOUNT}</span></div>` : '')
      + normalizeVoluntary(r.voluntary_items, vehKind(r.vehicle_type)).map(v => {
      const code = v.id;
      const label = code ? `${code}　${VOL_CODES[code].name}` : v.item;
      return `<div class="row"><span class="k">${label}</span><span class="v">${v.amount || '已投保'}</span></div>`;
    }).join('');
    const rt = (iso) => { const o = isoToRoc(iso); return o ? `民國${o.y}年${o.m}月${o.d}日` : ''; };
    const twoPeriods = r.compulsory_end_date || r.voluntary_end_date;
    const periodLines = twoPeriods ? `
      ${r.has_compulsory ? `<div class="row"><span class="k">強制險保期</span><span class="v">${rt(r.compulsory_start_date)} ～ ${rt(r.compulsory_end_date)}</span></div>` : ''}
      ${r.has_voluntary ? `<div class="row"><span class="k">任意險保期</span><span class="v">${r.has_compulsory && r.voluntary_same_period ? '同強制險' : `${rt(r.voluntary_start_date)} ～ ${rt(r.voluntary_end_date)}`}</span></div>` : ''}`
      : `
      <div class="row"><span class="k">起保日</span><span class="v">${start ? `民國${start.y}年${start.m}月${start.d}日` : ''}</span></div>
      <div class="row"><span class="k">迄保日</span><span class="v">${end ? `民國${end.y}年${end.m}月${end.d}日` : ''}</span></div>`;
    topBlock = `
      <div class="grp-title">車輛與險種</div>
      <div class="row"><span class="k">車牌號碼</span><span class="v">${fmtPlate(r.plate_number)}</span></div>
      <div class="row"><span class="k">車種</span><span class="v">${normVType(r.vehicle_type)}</span></div>
      ${r.has_compulsory ? `<div class="row"><span class="k">強制險保單號碼</span><span class="v">${r.compulsory_policy_no || ''}</span></div>` : ''}
      ${r.has_voluntary ? `<div class="row"><span class="k">任意險保單號碼</span><span class="v">${r.voluntary_policy_no || ''}</span></div>` : ''}
      ${voluntaryLines ? `<div class="grp-title">投保內容</div>${voluntaryLines}` : ''}

      <div class="grp-title">保費與期間</div>
      ${r.compulsory_premium ? `<div class="row"><span class="k">強制險保費</span><span class="v">NT$ ${r.compulsory_premium}</span></div>` : ''}
      ${r.voluntary_premium ? `<div class="row"><span class="k">任意險保費</span><span class="v">NT$ ${r.voluntary_premium}</span></div>` : ''}
      <div class="row"><span class="k">總保費</span><span class="v">NT$ ${r.total_premium || ''}</span></div>
      ${periodLines}

      <div class="grp-title">車籍資料</div>
      <div class="row"><span class="k">原發照日</span><span class="v">${license ? rocYmd(license.y, license.m, license.d) : ''}</span></div>
      <div class="row"><span class="k">出廠年月</span><span class="v">${mfg ? adYm(mfg[0], mfg[1]) : ''}</span></div>
      <div class="row"><span class="k">排氣量</span><span class="v">${r.displacement || ''} c.c.</span></div>
      <div class="row"><span class="k">乘載人數</span><span class="v">${r.seating_capacity || ''} 人</span></div>
      <div class="row"><span class="k">引擎號碼</span><span class="v">${r.engine_number || ''}</span></div>
      <div class="row"><span class="k">廠牌型式</span><span class="v">${r.brand_model || ''}</span></div>
    `;
  }

  const employmentBlock = isPersonal ? `
      <div class="row"><span class="k">在職公司</span><span class="v">${r.employer || ''}</span></div>
      <div class="row"><span class="k">職稱</span><span class="v">${r.job_title || ''}</span></div>
  ` : '';

  const premiumBlock = isPersonal ? `
      <div class="grp-title">保費與期間</div>
      ${r.compulsory_premium ? `<div class="row"><span class="k">強制險保費</span><span class="v">NT$ ${r.compulsory_premium}</span></div>` : ''}
      ${r.voluntary_premium ? `<div class="row"><span class="k">任意險保費</span><span class="v">NT$ ${r.voluntary_premium}</span></div>` : ''}
      <div class="row"><span class="k">總保費</span><span class="v">NT$ ${r.total_premium || ''}</span></div>
      <div class="row"><span class="k">起保日</span><span class="v">${start ? `民國${start.y}年${start.m}月${start.d}日` : ''}</span></div>
      <div class="row"><span class="k">迄保日</span><span class="v">${end ? `民國${end.y}年${end.m}月${end.d}日` : ''}</span></div>
  ` : '';

  return `
    <div class="review-list">
      ${topBlock}
      ${premiumBlock}
      <div class="grp-title">被保人資料</div>
      <div class="row"><span class="k">被保人</span><span class="v">${r.insured_name || ''}</span></div>
      ${employmentBlock}
      <div class="row"><span class="k">身分證字號</span><span class="v">${r.insured_id_number || ''}</span></div>
      <div class="row"><span class="k">出生日期</span><span class="v">${birth ? rocYmd(birth.y, birth.m, birth.d) : ''}</span></div>
      <div class="row"><span class="k">電話</span><span class="v">${r.insured_phone || ''}</span></div>
      <div class="row"><span class="k">信箱</span><span class="v">${r.insured_email || ''}</span></div>
      <div class="row"><span class="k">住址</span><span class="v">${r.insured_zipcode || ''} ${r.insured_city || ''}${r.insured_district || ''}${r.insured_address_detail || ''}</span></div>
    </div>
  `;
}

async function showDetail(id) {
  pcCur = id;
  setView('detail');
  document.querySelectorAll('#recordsTableHolder .record-row').forEach(r => r.classList.toggle('on', r.dataset.id === String(id)));
  if (pcWide() && !flRecords.length) { flRecords = await dbGetAll(); refreshList(); }
  const holder = document.getElementById('detailHolder');
  holder.textContent = '載入中...';
  const rec = await dbGet(id);
  if (!rec) { holder.innerHTML = '<p>找不到這筆資料。</p>'; return; }
  holder.innerHTML = renderRecordDetail(rec);
  const editBtn = document.getElementById('btnEditRecord');
  if (editBtn) { editBtn.hidden = !!VIEW_OWNER; editBtn.onclick = () => startEdit(id); }
  if (rec.has_compulsory && !VIEW_OWNER) certBlock(holder, rec.id);
}

// ---------- 強制險電子保險證（115/12/08）：上傳一次，客戶在客戶專區就能直接看、直接存 ----------
// 存在 cali-certs/<業務員 uid>/<保單編號>.<副檔名>；客戶只讀得到自己的
async function certBlock(holder, id) {
  const box = document.createElement('div');
  box.className = 'cert-box';
  holder.appendChild(box);
  const dir = String(APP_UID);
  async function paint() {
    box.innerHTML = '<div class="grp-title">強制險電子保險證</div><div class="cert-row">讀取中…</div>';
    const { data } = await sb.storage.from('cali-certs').list(dir, { search: `${id}.` });
    const f = (data || []).find((o) => o.name.startsWith(`${id}.`));
    let view = '';
    if (f) {
      const { data: u } = await sb.storage.from('cali-certs').createSignedUrl(`${dir}/${f.name}`, 600);
      view = /\.pdf$/i.test(f.name) ? `<a class="btn btn-ghost" href="${u?.signedUrl}" target="_blank" rel="noopener">開啟 PDF</a>`
        : `<a href="${u?.signedUrl}" target="_blank" rel="noopener"><img class="cert-img" src="${u?.signedUrl}" alt="強制險保險證"></a>`;
    }
    box.innerHTML = `<div class="grp-title">強制險電子保險證</div>
      <div class="cert-row">${f ? '已上傳，客戶在客戶專區看得到。' : '還沒上傳。上傳後，客戶打開東石就能直接看、直接存，不用再去官方網站查。'}</div>
      ${view}
      <div class="cert-act"><label class="btn btn-primary">${f ? '換一張' : '上傳保險證'}<input type="file" accept="image/*,application/pdf" hidden></label>
      ${f ? '<button type="button" class="btn btn-ghost cert-del">刪除</button>' : ''}</div>`;
    box.querySelector('input').addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const ext = file.type === 'application/pdf' ? 'pdf' : (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      box.querySelector('.cert-row').textContent = '上傳中…';
      if (f) await sb.storage.from('cali-certs').remove([`${dir}/${f.name}`]);
      const { error } = await sb.storage.from('cali-certs').upload(`${dir}/${id}.${ext}`, file, { upsert: true, contentType: file.type });
      if (error) { box.querySelector('.cert-row').textContent = '上傳失敗：' + error.message; return; }
      paint();
    });
    const del = box.querySelector('.cert-del');
    if (del) del.addEventListener('click', async () => {
      if (!confirm('確定刪除這張強制險保險證？客戶那邊也會看不到。')) return;
      await sb.storage.from('cali-certs').remove([`${dir}/${f.name}`]);
      paint();
    });
  }
  paint();
}

document.getElementById('btnBackToList').addEventListener('click', showList);
window.addEventListener('resize', () => { const v = Object.keys(VIEWS).find(k => document.getElementById(VIEWS[k]).style.display === 'block'); if (v === 'list' || v === 'detail') setView(pcCur && !pcWide() ? 'detail' : 'list'); });

function showForm() {
  setView('form');
  renderStep();
}


document.getElementById('navForm').addEventListener('click', (e) => {
  e.preventDefault();
  // 如果精靈目前停在「建檔完成／更新完成」畫面，點「新增建檔」要重新開始一份全新的，
  // 不然會殘留剛剛編輯過的舊資料。
  if (doneScreenActive) { resetWizard(); } else { showForm(); }
});
document.getElementById('navList').addEventListener('click', (e) => { e.preventDefault(); showList(); });
document.getElementById('navCases').addEventListener('click', (e) => { e.preventDefault(); showCases(); });
document.getElementById('stepTag').addEventListener('click', () => {
  if (doneScreenActive) resetWizard();
});

// ========================= 匯出備份 / 匯入復原 =========================
document.getElementById('btnExportBackup').addEventListener('click', async () => {
  const rows = await dbGetAll();
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const today = new Date().toISOString().slice(0, 10);
  a.download = `車險保單備份_${today}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

document.getElementById('btnImportBackup').addEventListener('click', () => {
  document.getElementById('importFileInput').click();
});

document.getElementById('importFileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const records = JSON.parse(text);
    if (!Array.isArray(records)) throw new Error('檔案格式不正確，應該是匯出時產生的 JSON 檔');
    if (!confirm(`確定要匯入 ${records.length} 筆資料嗎？如果資料庫裡已經有相同編號的紀錄，內容會被匯入的資料覆蓋掉。`)) {
      e.target.value = '';
      return;
    }
    const count = await dbImportAll(records);
    alert(`匯入完成，共 ${count} 筆資料。`);
    showList();
  } catch (err) {
    alert('匯入失敗：' + (err && err.message ? err.message : '檔案格式不正確'));
  }
  e.target.value = '';
});

// init：先確認登入（沒登入會被導到登入頁），再顯示表單
requireLogin('../').then((user) => {
  if (VIEW_OWNER) return startMemberView();
  // 從客戶資料卡點產險保單過來（#list）直接開保單彙總
  if (location.hash === '#list') showList();
  else if (location.hash === '#cases') showCases();
  else if (/^#p=\d+$/.test(location.hash)) showDetail(location.hash.slice(3));
  else {
    // 從客戶資料卡「新增產險保單」過來：帶入被保人基本資料
    const cid = new URLSearchParams(location.search).get('client');
    if (cid) prefillFromClient(cid).finally(showForm); else showForm();
  }
  // 這台裝置如果還有舊版存在本機的保單，詢問是否搬到雲端
  offerLocalMigration({
    dbName: 'policiesDB', storeName: 'policies', label: '產險保單', user,
    importFn: dbImportAll,
  });
});

// 客戶管理整合：用客戶資料預填產險被保人
async function prefillFromClient(id) {
  try {
    const { data } = await sb.from('clients').select('data').eq('id', String(id).toUpperCase()).maybeSingle();
    const c = data && data.data;
    if (!c) return;
    Object.assign(state, {
      insuredName: c.name || '', insuredIdNumber: c.id || '',
      birth: isoToRoc(c.birthday) || { y: null, m: 1, d: 1 },
      phoneSuffix: String(c.phone || '').replace(/^09/, ''),
      emailLocal: c.email_local || '', emailDomain: c.email_domain || 'gmail.com',
      zipcode: c.zip_code || '', city: c.city || '', district: c.district || '', addressDetail: c.address_detail || '',
    });
  } catch (e) { console.warn('帶入客戶資料失敗', e); }
}

// 主管唯讀檢視成員的產險保單（?owner=<成員 uid>）：只留保單彙總、詳細資料與條款，不能新增／修改／刪除／匯入
async function startMemberView() {
  document.getElementById('navForm').hidden = true;
  document.getElementById('navCases').hidden = true;
  document.getElementById('btnImportBackup').hidden = true;
  const bar = document.getElementById('memberBar');
  bar.hidden = false;
  const hit = location.hash.match(/^#p=(\d+)$/);
  if (hit) showDetail(hit[1]); else showList();
  try {
    const { data } = await sb.from('team_members').select('name').eq('user_id', VIEW_OWNER).maybeSingle();
    bar.querySelector('b').textContent = (data && data.name) || '成員';
    bar.querySelector('a').href = `../clients/team.html?member=${encodeURIComponent(VIEW_OWNER)}`;
    await sb.rpc('team_policies_log', { p_owner: VIEW_OWNER });
  } catch (e) { console.warn(e); }
}
