// ============================================================
// 稅務規劃：遺產稅、贈與稅、個人最低稅負（基本稅額）試算核心（純函式，金額一律用「元」整數計算）
// 參數依「稅制年度」切換：115 年（2026）、116 年（2027）。116 年起遺產稅免稅額 1,492 萬、贈與稅 273 萬，
// 扣除額、不計入遺產總額、課稅級距均未調整（財政部 115/12/1 公告）。
// 預設：2027/1/1 起用 116 年，之前用 115 年；頁面上的切換按鈕可手動改（記在這台裝置）。
// 每年 11～12 月財政部公告新年度金額後，在 RULES_BY_YEAR 加一年即可。
// ============================================================
(function (root) {
  'use strict';
  const W = 10000;

  const R115 = Object.freeze({
    year: 2026,
    estate: Object.freeze({
      exemption: 1333 * W,            // 免稅額
      necessities: 100 * W,           // 不計入遺產總額：被繼承人日常生活必需之器具及用具
      tools: 56 * W,                  // 不計入遺產總額：職業上之工具
      spouse: 553 * W,                // 配偶扣除額
      descendant: 56 * W,             // 直系血親卑親屬每人；未滿 18 歲每差 1 歲加扣 56 萬
      parent: 138 * W,                // 父母每人
      disability: 693 * W,            // 配偶、直系血親卑親屬、父母為重度以上身心障礙者每人加扣
      dependent: 56 * W,              // 受扶養之兄弟姊妹、祖父母每人；兄弟姊妹未滿 18 歲每差 1 歲加扣 56 萬
      funeral: 138 * W,               // 喪葬費
      brackets: Object.freeze([[5621 * W, 10], [11242 * W, 15], [Infinity, 20]]),
    }),
    // 綜合所得稅（115 年度）：所得淨額級距，用來估「一般所得稅額」
    income: Object.freeze({
      label: '115 年度所得（116 年 5 月申報）',
      brackets: Object.freeze([[61 * W, 5], [138 * W, 12], [277 * W, 20], [519 * W, 30], [Infinity, 40]]),
      exemption: 10.1 * W,            // 免稅額每人
      exemptionSenior: 15.15 * W,     // 年滿 70 歲的本人、配偶、受扶養直系尊親屬
      standard: 13.6 * W,             // 標準扣除額（有配偶加倍）
      salary: 22.7 * W,               // 薪資所得特別扣除額（每人，以薪資為限）
      disability: 22.7 * W,           // 身心障礙特別扣除額（每人）
      savings: 27 * W,                // 儲蓄投資特別扣除額（每戶，以利息為限）
      education: 2.5 * W,             // 教育學費特別扣除額（大專以上子女每人）
      preschool1: 15 * W,             // 幼兒學前：6 歲以下第 1 名子女
      preschool2: 22.5 * W,           // 幼兒學前：第 2 名起每人
      ltc: 18 * W,                    // 長期照顧特別扣除額（每人）
      rent: 18 * W,                   // 房屋租金支出特別扣除額（每戶，不得與購屋借款利息同時）
      mortgage: 30 * W,               // 購屋借款利息列舉上限（先減儲蓄投資特別扣除額）
      premium: 2.4 * W,               // 人身保險費列舉：每人上限（健保費不受限）
      donationRate: 20,               // 一般捐贈列舉：綜合所得總額 20% 為限
      basicLiving: 22 * W,            // 每人基本生活所需費用（115 年度）
      divCreditRate: 8.5, divCreditCap: 8 * W, divSeparateRate: 28, // 股利：合併計稅抵減 8.5%（每戶 8 萬為限）或分開 28%
      richRate: 20,                   // 幼兒學前、長照、租金：適用稅率 20% 以上、股利分開計稅、基本所得額超過 750 萬者不適用
    }),
    // 個人最低稅負（所得基本稅額條例）：113 年度起金額，114、115 年度未達調整標準、沿用
    amt: Object.freeze({
      deduction: 750 * W,             // 基本所得額扣除金額（每一申報戶）
      rate: 20,                       // 稅率 20%
      deathExempt: 3740 * W,          // 要保人≠受益人的人壽／年金「死亡給付」：每一申報戶全年 3,740 萬以下免計入
      overseasMin: 100 * W,           // 海外所得：每一申報戶全年未達 100 萬免計入；達 100 萬全數計入
    }),
    gift: Object.freeze({
      exemption: 244 * W,             // 每位贈與人每年免稅額
      brackets: Object.freeze([[2811 * W, 10], [5621 * W, 15], [Infinity, 20]]), // 以「贈與淨額」（扣除免稅額後）計
    }),
  });

  // 116 年（2027）：只有遺產稅、贈與稅免稅額調整
  const R116 = Object.freeze({
    ...R115,
    year: 2027,
    estate: Object.freeze({ ...R115.estate, exemption: 1492 * W }),
    gift: Object.freeze({ ...R115.gift, exemption: 273 * W }),
  });
  const RULES_BY_YEAR = Object.freeze({ 2026: R115, 2027: R116 });
  const YEARS = Object.freeze([2026, 2027]);
  const KEY = 'eastone_tax_year';
  const defaultYear = () => (new Date() >= new Date(2027, 0, 1) ? 2027 : 2026);
  let saved = null;
  try { saved = Number(root.localStorage && root.localStorage.getItem(KEY)) || null; } catch (e) { saved = null; }
  let RULES = RULES_BY_YEAR[saved] || RULES_BY_YEAR[defaultYear()];

  // 切換稅制年度；remember=false 時只在這次有效（測試用）
  function setYear(y, remember = true) {
    if (!RULES_BY_YEAR[y]) throw new Error(`沒有 ${y} 年的稅制參數`);
    RULES = RULES_BY_YEAR[y];
    if (remember) { try { root.localStorage && root.localStorage.setItem(KEY, String(y)); } catch (e) { /* 無痕模式 */ } }
    return RULES;
  }
  const roc = (y) => y - 1911;

  // 頁面上有 #tax-year-switch 時，放「稅制年度 115｜116」切換鈕；切換後重新整理頁面讓所有數字重算
  function mountYearSwitch(el) {
    if (!el || !root.document) return;
    if (!root.document.getElementById('tax-year-css')) {
      const st = root.document.createElement('style'); st.id = 'tax-year-css';
      st.textContent = '.tax-year-switch{display:inline-flex;align-items:center;gap:4px;font-size:13px}.tax-year-switch span{opacity:.75;margin-right:2px}'
        + '.tax-year-switch button{font:inherit;padding:4px 10px;border-radius:99px;border:1px solid #b8892b;background:transparent;color:inherit;cursor:pointer}'
        + '.tax-year-switch button.on{background:#b8892b;color:#fff;font-weight:600}@media print{.tax-year-switch{display:none}}';
      root.document.head.appendChild(st);
    }
    el.classList.add('tax-year-switch');
    el.innerHTML = `<span>稅制年度</span>${YEARS.map((y) => `<button type="button" data-y="${y}" class="${y === RULES.year ? 'on' : ''}">${roc(y)} 年</button>`).join('')}`;
    el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      if (+b.dataset.y === RULES.year) return;
      setYear(+b.dataset.y);
      root.location.reload();
    }));
  }
  if (root.document) {
    const go = () => {
      mountYearSwitch(root.document.getElementById('tax-year-switch'));
      root.document.querySelectorAll('.tax-roc-year').forEach((e) => { e.textContent = roc(RULES.year); });
    };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', go); else go();
  }

  const int = (x, label) => {
    const n = Number(x || 0);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${label}必須是 0 以上的數字`);
    return Math.round(n);
  };
  const age = (a, label) => {
    if (a === '' || a === null || a === undefined) return null;
    const n = Number(a);
    if (!Number.isInteger(n) || n < 0 || n > 130) throw new Error(`${label}的年齡請填 0～130 的整數`);
    return n;
  };
  // 未滿 18 歲：每差 1 歲加扣一份（例：5 歲 → 加 13 份）
  const minorYears = (a) => (a === null || a >= 18 ? 0 : 18 - a);

  // 累進稅額：回傳每一段的課稅金額與稅額（元，四捨五入到元）
  function progressive(net, brackets) {
    let prev = 0;
    const bands = brackets.map(([top, rate]) => {
      const base = Math.max(0, Math.min(net, top) - prev);
      const band = { from: prev, to: top, rate, base, tax: Math.round(base * rate / 100) };
      prev = top;
      return band;
    });
    return { bands, tax: bands.reduce((s, b) => s + b.tax, 0) };
  }

  // ---------- 遺產稅 ----------
  // input: { gross, exemption, necessities, tools, spouse:{on,disabled}, descendants:[{age,disabled}],
  //          parents:[{disabled}], dependents:[{age}], funeral, debts }
  function estate(input) {
    const R = RULES.estate;
    // 死亡前 2 年內贈與配偶、繼承人的財產視為遺產（遺贈稅法第 15 條）
    const addBack = input.addBack ? int(input.addBack, '2 年內贈與') : 0;
    const gross = int(input.gross, '遺產總額') + addBack;
    const items = [];
    const add = (label, amount, kind) => { if (amount > 0) items.push({ label, amount, kind }); };
    if (input.exemption) add('免稅額', R.exemption, 'exemption');
    if (input.necessities) add('不計入：日常生活必需器具及用具', R.necessities, 'excluded');
    if (input.tools) add('不計入：職業上之工具', R.tools, 'excluded');
    if (input.spouse && input.spouse.on) {
      add('配偶扣除額', R.spouse, 'deduction');
      if (input.spouse.disabled) add('配偶重度以上身心障礙加扣', R.disability, 'deduction');
    }
    (input.descendants || []).forEach((p, i) => {
      const a = age(p.age, `第 ${i + 1} 位直系血親卑親屬`);
      const extra = minorYears(a);
      add(`直系血親卑親屬 ${i + 1}${a !== null ? `（${a} 歲）` : ''}`, R.descendant * (1 + extra), 'deduction');
      if (p.disabled) add(`直系血親卑親屬 ${i + 1} 重度以上身心障礙加扣`, R.disability, 'deduction');
    });
    if ((input.parents || []).length > 2) throw new Error('父母最多 2 人');
    (input.parents || []).forEach((p, i) => {
      add(`父母 ${i + 1}`, R.parent, 'deduction');
      if (p.disabled) add(`父母 ${i + 1} 重度以上身心障礙加扣`, R.disability, 'deduction');
    });
    (input.dependents || []).forEach((p, i) => {
      const a = age(p.age, `第 ${i + 1} 位受扶養兄弟姊妹／祖父母`);
      add(`受扶養兄弟姊妹／祖父母 ${i + 1}${a !== null ? `（${a} 歲）` : ''}`, R.dependent * (1 + minorYears(a)), 'deduction');
    });
    if (input.funeral) add('喪葬費', R.funeral, 'deduction');
    // 配偶主張剩餘財產差額分配請求權（遺贈稅法第 17 條之 1）
    if (input.claim) add('配偶剩餘財產差額分配請求權', int(input.claim, '剩餘財產差額'), 'deduction');
    const debts = int(input.debts, '其他扣除額');
    add('其他扣除額（未償債務等）', debts, 'deduction');
    const totalOff = items.reduce((s, x) => s + x.amount, 0);
    const net = Math.max(0, gross - totalOff);
    const { bands, tax } = progressive(net, R.brackets);
    return { gross, addBack, items, totalOff, net, bands, tax, effectiveRate: gross ? tax / gross : 0 };
  }

  // ---------- 贈與稅（同一位贈與人、同一年度）----------
  // gifts: [{ recipient, form, amount }]
  const FORMS = Object.freeze({ cash: '現金贈與', policy: '保單贈與', securities: '股票／基金贈與', property: '實物贈與' });
  function gift(gifts) {
    const R = RULES.gift;
    const list = (gifts || []).map((g, i) => {
      if (!FORMS[g.form]) throw new Error(`第 ${i + 1} 筆請選擇贈與形式`);
      const amount = int(g.amount, `第 ${i + 1} 筆贈與金額`);
      if (amount <= 0) throw new Error(`第 ${i + 1} 筆贈與金額必須大於 0`);
      return { recipient: String(g.recipient || '').trim(), form: g.form, formLabel: FORMS[g.form], amount };
    });
    const total = list.reduce((s, g) => s + g.amount, 0);
    const net = Math.max(0, total - R.exemption);
    const { bands, tax } = progressive(net, R.brackets);
    const byRecipient = {};
    list.forEach((g) => { const k = g.recipient || '（未填受贈人）'; byRecipient[k] = (byRecipient[k] || 0) + g.amount; });
    const byForm = {};
    list.forEach((g) => { byForm[g.formLabel] = (byForm[g.formLabel] || 0) + g.amount; });
    return { list, total, exemption: R.exemption, remaining: Math.max(0, R.exemption - total), net, bands, tax, byRecipient, byForm };
  }

  // ---------- 綜合所得稅（一般所得稅額估算）----------
  function incomeTax(net) {
    return progressive(int(net, '綜合所得淨額'), RULES.income.brackets).tax;
  }

  // ---------- 綜合所得稅完整試算 ----------
  // input（金額皆元）：
  //   self / spouse：{ age, salary, interest, dividend, other, disabled }（spouse 為 null 表示單身）
  //   deps：[{ age, relation: 'child'|'parent'|'other', disabled, college, ltc }]（受扶養親屬）
  //   ltcSelf / ltcSpouse：本人、配偶符合長照需要
  //   itemized：{ premium, premiumPersons, nhi, medical, donation, mortgage, other }；rent：房屋租金支出
  //   amtExtra：計入基本所得額的其他項目（海外所得、保險給付超額等），判斷 750 萬排富用
  function incomeFull(input) {
    const R = RULES.income;
    const p0 = person(input.self || {}, '本人');
    const p1 = input.spouse ? person(input.spouse, '配偶') : null;
    const deps = (input.deps || []).map((d, i) => ({ age: age(d.age, `受扶養親屬 ${i + 1}`), relation: d.relation || 'child', disabled: !!d.disabled, college: !!d.college, ltc: !!d.ltc }));
    const rentPaid = int(input.rent, '房屋租金');
    const it = input.itemized || {};
    const amtExtra = int(input.amtExtra, '其他計入基本所得額項目');
    const people = 1 + (p1 ? 1 : 0) + deps.length;
    const senior = (a) => a !== null && a >= 70;
    const exOf = (a, canSenior = true) => (canSenior && senior(a) ? R.exemptionSenior : R.exemption);
    const exSelf = exOf(p0.age), exSpouse = p1 ? exOf(p1.age) : 0;
    const exDeps = deps.reduce((t, d) => t + exOf(d.age, d.relation === 'parent'), 0);
    const exemption = exSelf + exSpouse + exDeps;
    const all = [p0, ...(p1 ? [p1] : [])];
    const sum = (k) => all.reduce((t, p) => t + p[k], 0);
    const grossNoDiv = sum('salary') + sum('interest') + sum('other');
    const dividend = sum('dividend');

    // 一般扣除額：標準 vs 列舉（自動取大）
    const standard = R.standard * (p1 ? 2 : 1);
    const premiumPersons = Math.max(1, Math.round(Number(it.premiumPersons || people)));
    const premium = Math.min(int(it.premium, '人身保險費'), R.premium * premiumPersons);
    const savingsBase = Math.min(sum('interest'), R.savings);
    const mortgageRaw = int(it.mortgage, '購屋借款利息');
    const mortgage = rentPaid ? 0 : Math.max(0, Math.min(mortgageRaw, R.mortgage) - savingsBase);
    const itemizedFor = (gross) => {
      const rows = [
        { label: '人身保險費（每人 2.4 萬為限）', amount: premium },
        { label: '全民健保費', amount: int(it.nhi, '健保費') },
        { label: '醫藥及生育費', amount: int(it.medical, '醫藥費') },
        { label: '捐贈（綜合所得總額 20% 為限）', amount: Math.min(int(it.donation, '捐贈'), Math.floor(gross * R.donationRate / 100)) },
        { label: '購屋借款利息（30 萬為限，先減儲蓄投資特扣）', amount: mortgage },
        { label: '其他列舉', amount: int(it.other, '其他列舉') },
      ];
      return { rows, total: rows.reduce((t, x) => t + x.amount, 0) };
    };

    // 特別扣除額（排富項目另算）
    const salaryDed = (p) => Math.min(p.salary, R.salary);
    const disabledN = all.filter((p) => p.disabled).length + deps.filter((d) => d.disabled).length;
    const disability = disabledN * R.disability;
    const education = deps.filter((d) => d.college && d.relation === 'child').length * R.education;
    const kids = deps.filter((d) => d.relation === 'child' && d.age !== null && d.age <= 6).length;
    const preschoolFull = kids ? R.preschool1 + (kids - 1) * R.preschool2 : 0;
    const ltcN = (input.ltcSelf ? 1 : 0) + (p1 && input.ltcSpouse ? 1 : 0) + deps.filter((d) => d.ltc).length;
    const ltcFull = ltcN * R.ltc;
    const rentFull = Math.min(rentPaid, R.rent);

    // 單一組合計算：split＝'none'|'salary'|'all'，divSep＝股利分開計稅
    function calc(split, divSep) {
      const gross = grossNoDiv + (divSep ? 0 : dividend);
      const itm = itemizedFor(gross);
      const general = Math.max(standard, itm.total);
      const generalType = itm.total > standard ? 'itemized' : 'standard';
      const base = { gross, exemption, general, generalType, itemized: itm, savings: savingsBase, salary: all.reduce((t, p) => t + salaryDed(p), 0), disability, education };
      const tryRich = (withRich) => {
        const pre = withRich ? preschoolFull : 0, ltc = withRich ? ltcFull : 0, rent = withRich ? rentFull : 0;
        const compare = exemption + general + savingsBase + disability + education + pre + ltc + rent;
        const living = Math.max(0, R.basicLiving * people - compare);
        const net = Math.max(0, gross - exemption - general - base.salary - savingsBase - disability - education - pre - ltc - rent - living);
        return { pre, ltc, rent, living, compare, net };
      };
      let d = tryRich(true);
      const richReason = divSep ? '股利選擇分開計稅' : (topRate(d.net) >= R.richRate ? `所得淨額適用稅率達 ${R.richRate}%` : (d.net + amtExtra > RULES.amt.deduction ? '基本所得額超過 750 萬' : ''));
      if (richReason && (preschoolFull || ltcFull || rentFull)) d = tryRich(false);

      // 配偶分開計稅的部分
      let sepNet = 0, sepLabel = '';
      if (p1 && split !== 'none') {
        if (split === 'salary') {
          sepNet = Math.max(0, p1.salary - salaryDed(p1) - exSpouse - (p1.disabled ? R.disability : 0));
          sepLabel = '配偶薪資分開計稅';
        } else {
          const spSav = Math.min(p1.interest, R.savings);
          const spGross = p1.salary + p1.interest + p1.other + (divSep ? 0 : p1.dividend);
          sepNet = Math.max(0, spGross - salaryDed(p1) - exSpouse - spSav - (p1.disabled ? R.disability : 0));
          sepLabel = '配偶各類所得分開計稅';
        }
      }
      const sepPart = p1 && split !== 'none' ? (split === 'salary'
        ? p1.salary - salaryDed(p1) - exSpouse - (p1.disabled ? R.disability : 0)
        : (p1.salary + p1.interest + p1.other + (divSep ? 0 : p1.dividend)) - salaryDed(p1) - exSpouse - Math.min(p1.interest, R.savings) - (p1.disabled ? R.disability : 0)) : 0;
      // 主申報部分＝全戶淨額扣掉配偶分出去的部分（分出部分若為負，原本就抵用不到，不搬回來）
      const mainNet = Math.max(0, d.net - Math.max(0, sepPart));
      const mainTax = progressive(mainNet, R.brackets).tax;
      const sepTax = progressive(sepNet, R.brackets).tax;
      const divCredit = divSep ? 0 : Math.min(Math.round(dividend * R.divCreditRate / 100), R.divCreditCap);
      const divSepTax = divSep ? Math.round(dividend * R.divSeparateRate / 100) : 0;
      const tax = mainTax + sepTax + divSepTax - divCredit; // 可抵減稅額超過應納稅額可退還，所以可能為負
      return { split, divSep, ...base, ...d, richReason: (preschoolFull || ltcFull || rentFull) ? richReason : '', mainNet, sepNet, sepLabel, mainTax, sepTax, divCredit, divSepTax, tax,
        rate: Math.max(topRate(mainNet), sepNet ? topRate(sepNet) : 0) };
    }
    const splits = p1 ? ['none', 'salary', 'all'] : ['none'];
    const combos = [];
    splits.forEach((sp) => [false, ...(dividend ? [true] : [])].forEach((ds) => combos.push(calc(sp, ds))));
    const best = combos.reduce((a, b) => (b.tax < a.tax ? b : a));
    const plain = combos[0];
    return { people, combos, best, plain, saving: plain.tax - best.tax, dividend, label: R.label };
  }
  function person(p, label) {
    return { age: age(p.age, label), salary: int(p.salary, `${label}薪資`), interest: int(p.interest, `${label}利息`), dividend: int(p.dividend, `${label}股利`), other: int(p.other, `${label}其他所得`), disabled: !!p.disabled };
  }
  // 所得淨額落在哪一級的稅率
  function topRate(net) {
    const hit = RULES.income.brackets.find(([top]) => net <= top);
    return (hit || RULES.income.brackets[RULES.income.brackets.length - 1])[1];
  }

  // ---------- 個人最低稅負（基本稅額）----------
  // input: { netIncome, regularTax?（null＝依級距自動估）, deathBenefit, otherBenefit, overseas, other }
  //   deathBenefit：要保人與受益人不同的人壽／年金保險「死亡給付」（同一申報戶全年合計）
  //   otherBenefit：要保人與受益人不同的生存、滿期、年金給付（無免計額度，全數計入）
  //   other：其他應計入項目（未上市櫃股票及私募基金交易所得、非現金捐贈扣除額、選擇分開計稅之股利等）
  function amt(input) {
    const R = RULES.amt;
    const netIncome = int(input.netIncome, '綜合所得淨額');
    const autoTax = input.regularTax === null || input.regularTax === undefined || input.regularTax === '';
    const regularTax = autoTax ? incomeTax(netIncome) : int(input.regularTax, '一般所得稅額');
    const death = int(input.deathBenefit, '身故保險金');
    const otherBenefit = int(input.otherBenefit, '其他保險給付');
    const overseasRaw = int(input.overseas, '海外所得');
    const other = int(input.other, '其他計入項目');
    const deathIn = Math.max(0, death - R.deathExempt);
    const overseas = overseasRaw >= R.overseasMin ? overseasRaw : 0;
    const items = [
      { label: '綜合所得淨額', amount: netIncome },
      { label: `身故保險金超過 ${(R.deathExempt / W).toLocaleString('zh-TW')} 萬的部分`, amount: deathIn, note: death ? `身故保險金 ${(death / W).toLocaleString('zh-TW')} 萬，${(R.deathExempt / W).toLocaleString('zh-TW')} 萬以內免計入` : '' },
      { label: '其他保險給付（生存、滿期、年金）', amount: otherBenefit },
      { label: '海外所得', amount: overseas, note: overseasRaw && !overseas ? `未達 ${R.overseasMin / W} 萬，免計入` : '' },
      { label: '其他計入項目', amount: other },
    ];
    const base = items.reduce((s, x) => s + x.amount, 0);
    const taxable = Math.max(0, base - R.deduction);
    const basicTax = Math.round(taxable * R.rate / 100);
    const due = Math.max(0, basicTax - regularTax);
    // 身故保險金領到多少以內「不會因保險金而多繳」（其他條件不變）
    // 基本稅額 ≤ 一般所得稅額  ⇔  基本所得額 ≤ 扣除額 + 一般所得稅額 ÷ 20%
    const room = R.deduction + Math.floor(regularTax * 100 / R.rate) - (base - deathIn);
    const safeDeath = R.deathExempt + Math.max(0, room);   // room < 0：不靠保險金也已經要補稅，保險金只有 3,740 萬以內不增加稅負
    return { items, base, deduction: R.deduction, taxable, rate: R.rate, basicTax, regularTax, autoTax, due, death, deathIn, safeDeath };
  }

  const api = Object.freeze({
    get RULES() { return RULES; }, get year() { return RULES.year; }, get rocYear() { return roc(RULES.year); },
    RULES_BY_YEAR, YEARS, setYear, mountYearSwitch, FORMS, estate, gift, progressive, incomeTax, incomeFull, topRate, amt, W,
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EastoneTax = api;
})(globalThis);
