// ============================================================
// 家族資產風險體檢：以「家族」為單位的壓力測試（互動）
//   只開放家族總資產達八位數（1,000 萬）以上的家族；未達門檻不計算、不顯示。
//   股市下跌（含股票質借追繳）、利率上升（房貸）、匯率變動、主要收入中斷，以及「重演歷史」情境。
// 資料：家族成員 → 名下客戶 → fin_*（資產負債與收支，算法同 finance-calc.js）、fo_plans（手動收支）
// 歷史情境：東石診股公開資料 data/macro/scenarios.json（只有公開市場數據）
// ============================================================
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const C = FinCalc, W = 10000;
  const MIN_ASSETS = 10000000; // 門檻：總資產八位數
  const SCEN_URL = 'https://eastonesd.github.io/eastone.stock/data/macro/scenarios.json';
  // 各情境期間台灣央行重貼現率的升幅（百分點；降息或不變記 0），房貸利率以此估算
  const CBC_RISE = { 2008: 0, 2015: 0, 2020: 0, 2022: 0.625 };
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const roc = (iso) => (iso ? `${+iso.slice(0, 4) - 1911}/${iso.slice(5, 7)}/${iso.slice(8, 10)}` : '');
  const num = (b) => (b == null ? 0 : Math.round(C.toNum(b)));
  const fmt = (y) => Math.round(y / W).toLocaleString('zh-TW');
  const fmt1 = (y) => (y / W).toLocaleString('zh-TW', { maximumFractionDigits: 1 });
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const LBL = { ok: '穩健', warn: '留意', bad: '優先處理', na: '資料不足' };
  const level = (v, good, bad, higherBetter = true) => (v == null || !isFinite(v) ? 'na' : higherBetter ? (v >= good ? 'ok' : v >= bad ? 'warn' : 'bad') : (v <= good ? 'ok' : v <= bad ? 'warn' : 'bad'));
  const MARKET = ['stock', 'fund'];
  const LIQ = ['cash', 'deposit'];

  let FAM = null, PLAN = {}, M = [], X = {}, SCEN = [];

  // ---------------- 讀資料 ----------------
  async function load(fid) {
    const [fa, fm, pp, pl] = await Promise.all([
      sb.from('families').select('*').eq('id', fid).maybeSingle(), sb.from('family_members').select('*').eq('family_id', fid),
      sb.from('fo_people').select('*'), sb.from('fo_plans').select('data').eq('family_id', fid).maybeSingle(),
    ]);
    const err = [fa, fm, pp].find((r) => r.error);
    if (err) throw err.error;
    if (!fa.data) throw new Error('找不到這個家族，或您沒有權限查看。');
    FAM = fa.data; PLAN = (pl.data && pl.data.data) || {};
    const ids = new Set((fm.data || []).map((m) => m.person_id));
    const people = (pp.data || []).filter((p) => ids.has(p.id));
    const CLIENTS = await clientList();
    M = people.map((p) => ({ p, client: p.client_id ? CLIENTS.find((c) => c.id === p.client_id && (!p.owner || p.owner === APP_UID)) || null : null }));
    const cids = M.filter((m) => m.client).map((m) => m.client.id);
    const pick = async (t) => { if (!cids.length) return []; const { data, error } = await sb.from(t).select('*').in('client_id', cids); if (error) throw error; return data || []; };
    const [assets, assetValues, liabilities, liabilityBalances, links, cashEvents, cashSchedules, fxRes] = await Promise.all([
      pick('fin_assets'), pick('fin_asset_values'), pick('fin_liabilities'), pick('fin_liability_balances'), pick('fin_collateral_links'),
      pick('fin_cash_events'), pick('fin_cash_schedules'), sb.from('fin_fx_quotes').select('*').order('quote_date', { ascending: false }).limit(2000),
    ]);
    const fxq = fxRes.data || [];
    M.forEach((m) => {
      const c = m.client, cash = (PLAN.cash || {})[m.p.id] || {};
      m.rows = []; m.liabs = []; m.missing = 0; m.expenseAuto = 0;
      if (c) {
        const by = (arr) => arr.filter((x) => x.client_id === c.id);
        const input = { assets: by(assets), assetValues: by(assetValues), liabilities: by(liabilities), liabilityBalances: by(liabilityBalances), cashEvents: by(cashEvents), cashSchedules: by(cashSchedules), collateralLinks: [], fundingLinks: [], fx: fxq, asOf: today };
        const r = C.compute(input);
        const cat = (id) => (input.assets.find((a) => a.id === id) || {}).category || 'other';
        m.rows = r.bs.assetRows.filter((x) => x.counted && x.base != null).map((x) => ({ id: x.id, cat: cat(x.id), ccy: x.currency, v: num(x.base) }));
        m.liabs = r.bs.liabRows.filter((x) => x.base != null).map((x) => ({ ...x, v: num(x.base), raw: input.liabilities.find((l) => l.id === x.id) || {} }));
        m.links = by(links);
        m.missing = r.bs.missingCount || 0;
        r.upcoming.forEach((u) => {
          const g = (C.KINDS[u.kind] || {}).group;
          if (u.amount === null || u.direction !== 'out' || !(g === 'expense' || g === 'split')) return;
          const t = C.toBase(u.amount, u.currency, fxq, u.date);
          if (t.value !== null) m.expenseAuto += num(t.value);
        });
        m.scheduled = input.cashSchedules.length > 0;
      }
      const manual = cash.expense !== '' && cash.expense != null;
      m.expense = manual ? Number(cash.expense) * W : m.expenseAuto;
      m.expenseKnown = manual || !!m.scheduled;
    });
  }

  // ---------------- 計算 ----------------
  function monthsLeft(maturity) {
    if (!maturity) return null;
    const [y, mo] = maturity.split('-').map(Number), [ty, tm] = today.split('-').map(Number);
    return Math.max(1, (y - ty) * 12 + (mo - tm));
  }
  const pmt = (r, n, p) => (r <= 0 ? p / n : p * (r / 12) / (1 - Math.pow(1 + r / 12, -n)));

  function compute() {
    const rows = M.flatMap((m) => m.rows);
    X.assets = sum(rows.map((r) => r.v));
    X.liab = sum(M.flatMap((m) => m.liabs.map((l) => l.v)));
    X.net = X.assets - X.liab;
    X.missing = sum(M.map((m) => m.missing));
    X.market = sum(rows.filter((r) => MARKET.includes(r.cat)).map((r) => r.v));
    X.liquid = sum(rows.filter((r) => LIQ.includes(r.cat)).map((r) => r.v));
    X.fxAssets = sum(rows.filter((r) => r.ccy && r.ccy !== 'TWD').map((r) => r.v));
    X.fxLiab = sum(M.flatMap((m) => m.liabs.filter((l) => l.currency && l.currency !== 'TWD').map((l) => l.v)));
    X.fxNet = X.fxAssets - X.fxLiab;

    // 房貸：依利率與到期日估算月付（沒填到期日以 20 年估算；沒填利率就不納入利率測試）
    X.mortgages = M.flatMap((m) => m.liabs.filter((l) => l.raw.category === 'mortgage').map((l) => {
      const rate = l.raw.rate == null ? null : Number(l.raw.rate) / 100;
      const n = monthsLeft(l.raw.maturity);
      return { name: l.name, who: m.p.name, bal: l.v, rate, n: n || 240, guessN: !n };
    }));
    X.mortRated = X.mortgages.filter((x) => x.rate != null);
    X.mortPay = sum(X.mortRated.map((x) => pmt(x.rate, x.n, x.bal)));

    // 股票／基金質借：擔保品＝有連結的資產；沒連結就以同一位客戶名下的股票與基金估算
    X.pledges = M.flatMap((m) => m.liabs.filter((l) => l.raw.category === 'securities_loan' && l.v > 0).map((l) => {
      const linked = m.links.filter((k) => k.liability_id === l.id).map((k) => k.asset_id);
      const coll = linked.length ? sum(m.rows.filter((r) => linked.includes(r.id)).map((r) => r.v)) : sum(m.rows.filter((r) => MARKET.includes(r.cat)).map((r) => r.v));
      return { name: l.name, who: m.p.name, loan: l.v, coll, call: Number(l.raw.margin_call) || 130, guessColl: !linked.length };
    }).filter((p) => p.coll > 0));

    // 每月支出
    X.expenseKnown = M.some((m) => m.expenseKnown);
    X.monthly = sum(M.map((m) => m.expense)) / 12;
  }

  // ---------------- 畫面（設計稿：Figma「東石｜家族資產風險體檢」）----------------
  const LV = { ok: '穩健', warn: '留意', bad: '優先處理', na: '資料不足' };
  const lv = (l) => (l === 'na' ? 'warn' : l);
  const pill = (l, txt) => `<span class="pill ${lv(l)}">${txt || LV[l]}</span>`;
  const GROUPS = [['股票與基金', ['stock', 'fund'], 'var(--gold)'], ['存款', ['cash', 'deposit'], 'var(--green)'], ['不動產', ['house', 'land'], 'var(--blue)'], ['保單', ['savings_policy', 'investment_policy'], 'var(--violet)']];
  const worstPledge = () => (X.pledges.length ? X.pledges.reduce((a, b) => (b.coll / b.loan < a.coll / a.loan ? b : a)) : null);

  function ringSvg(c) {
    const total = c.ok + c.warn + c.bad || 1, R = 46, C = 56, gap = c.ok && c.warn + c.bad ? 8 : 0;
    const pt = (a) => [C + R * Math.cos((a - 90) * Math.PI / 180), C + R * Math.sin((a - 90) * Math.PI / 180)];
    const arc = (a0, a1, col) => { if (a1 - a0 <= 0.5) return ''; if (a1 - a0 >= 359.5) return `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="${col}" stroke-width="10"/>`; const [x0, y0] = pt(a0), [x1, y1] = pt(a1); return `<path d="M${x0.toFixed(2)} ${y0.toFixed(2)} A${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}" fill="none" stroke="${col}" stroke-width="10" stroke-linecap="round"/>`; };
    let a = 0; const out = [];
    [['ok', 'var(--green)'], ['warn', 'var(--amber)'], ['bad', 'var(--red)']].forEach(([k, col]) => { const span = c[k] / total * 360; if (span) { out.push(arc(a + gap / 2, a + span - gap / 2, col)); a += span; } });
    return `<svg viewBox="0 0 112 112"><circle cx="56" cy="56" r="46" fill="none" stroke="var(--track)" stroke-width="10"/>${out.join('')}</svg>`;
  }
  const spark = (pts) => { if (!pts || pts.length < 2) return ''; const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(i / (pts.length - 1) * 200).toFixed(1)} ${(46 - v * 44).toFixed(1)}`).join(' '); return `<svg viewBox="0 0 200 48" preserveAspectRatio="none"><path d="${d}"/></svg>`; };

  function render() {
    const pctOf = (v) => (X.assets ? Math.round(v / X.assets * 100) : 0);
    const worst = worstPledge();
    const g = GROUPS.map(([n, cats, col]) => [n, sum(M.flatMap((m) => m.rows).filter((r) => cats.includes(r.cat)).map((r) => r.v)), col]);
    const other = X.assets - sum(g.map((x) => x[1]));
    if (other > 0) g.push(['其他', other, 'var(--grey)']);
    const parts = g.filter((x) => x[1] > 0);
    const kRow = (t, v, s, l) => `<div class="krow"><i style="background:var(--${{ ok: 'green', warn: 'amber', bad: 'red', na: 'amber' }[l]})"></i><div><b>${t}</b><small>${s}</small></div><strong class="num">${v}</strong></div>`;
    const liqL = X.expenseKnown && X.monthly > 0 ? level(X.liquid / X.monthly, 12, 6) : 'na';
    $('rk-main').innerHTML = `
      <div class="col col-l">
        ${X.missing ? `<div class="warnbox">有 ${X.missing} 筆資產或負債缺少估值、匯率或餘額，只計算已完整的項目。</div>` : ''}
        <section class="card hero">
          <div class="lbl">家族淨資產</div>
          <div class="big"><b class="num">${fmt(X.net)}</b><span>萬</span></div>
          <div class="tot">總資產 ${fmt(X.assets)} 萬　・　負債 ${fmt(X.liab)} 萬</div>
          <div class="alloc">${parts.map(([n, v, c]) => `<i style="flex:${v};background:${c}" title="${n}"></i>`).join('')}</div>
          <div class="legend">${parts.map(([n, v, c]) => `<span><em style="background:${c}"></em>${n} ${pctOf(v)}%</span>`).join('')}</div>
        </section>
        <section class="card kpis">
          ${kRow('股市相關資產', pctOf(X.market) + '%', '股票與基金 ' + fmt(X.market) + ' 萬', level(X.market / X.assets, 0.4, 0.6, false))}
          ${kRow('外幣資產', pctOf(X.fxAssets) + '%', '外幣部位 ' + fmt(X.fxAssets) + ' 萬', level(X.fxAssets / X.assets, 0.3, 0.5, false))}
          ${kRow('可立即動用', fmt(X.liquid) + ' 萬', liqL === 'na' ? '活存與定存（尚無支出資料）' : `活存與定存，約 ${Math.floor(X.liquid / X.monthly)} 個月支出`, liqL)}
          ${worst ? kRow('股票質押維持率', Math.round(worst.coll / worst.loan * 100) + '%', `${esc(worst.who)}・追繳線 ${worst.call}%`, level(worst.coll / worst.loan * 100, worst.call + 50, worst.call + 20)) : kRow('負債比', pctOf(X.liab) + '%', '負債 ÷ 總資產', level(X.liab / X.assets, 0.3, 0.5, false))}
        </section>
        <section class="card verdict" id="verdict"></section>
      </div>
      <div class="col col-c">
        <div class="sh"><h2>壓力測試</h2><span>點選一段歷史重演，或拖動下方拉桿自訂情境</span></div>
        <div class="scen" id="scen"></div>
        <div class="info" id="scen-info"></div>
        <div class="grid">
          ${['mkt', 'rate', 'fx', 'inc'].map((k) => `<section class="card st" id="st-${k}"></section>`).join('')}
        </div>
      </div>
      <section class="col card topics">
        <h2>建議討論的主題</h2><p>依目前資料自動整理，嚴重的排前面</p>
        <div class="list" id="topics"></div>
      </section>`;
    // 四格骨架（拉桿只建一次，內容由 run() 更新）
    const box = (k, title, min, max, step, val) => { $('st-' + k).innerHTML = `<div class="hd"><h3>${title}</h3><span id="t-${k}"></span><em id="v-${k}"></em></div><div class="fill"></div><div id="o-${k}"></div><div class="fill"></div><input type="range" id="${k}" min="${min}" max="${max}" step="${step}" value="${val}" aria-label="${title}">`; };
    box('mkt', '股市下跌', 0, 60, 1, 30); box('rate', '利率上升', 0, 3, 0.125, 1); box('fx', '匯率變動', -20, 20, 1, 10); box('inc', '主要收入中斷', 6, 60, 6, 24);
    ['mkt', 'rate', 'fx', 'inc'].forEach((id) => $(id).addEventListener('input', () => { pick(null); run(); }));
    renderScen();
    run();
    topics(worst);
  }

  const out = (k, v, vCls, l1, l1Cls, l2, gauge) => `<div class="k">${k}</div><div class="v num ${vCls || ''}">${v}</div><div class="l1 ${l1Cls || ''}">${l1}</div>${l2 ? `<div class="l2">${l2}</div>` : ''}${gauge || ''}`;
  const gauge = (pct, col, marker) => `<div class="gauge"><i style="width:${Math.max(1, Math.min(100, pct * 100))}%;background:${col}"></i>${marker != null ? `<s style="left:${marker * 100}%"></s>` : ''}</div>`;
  const colOf = (l) => `var(--${{ ok: 'green', warn: 'amber', bad: 'red' }[l] || 'amber'})`;
  const sliderFill = (id) => { const e = $(id); e.style.setProperty('--p', ((e.value - e.min) / (e.max - e.min) * 100) + '%'); };
  const setTag = (k, l) => { $('t-' + k).innerHTML = pill(l); };

  function run() {
    ['mkt', 'rate', 'fx', 'inc'].forEach(sliderFill);
    // 股市
    const mkt = +$('mkt').value / 100;
    $('v-mkt').textContent = '跌 ' + Math.round(mkt * 100) + '%';
    const loss = X.market * mkt;
    const worst = worstPledge();
    if (worst) {
      const ratio = worst.coll * (1 - mkt) / worst.loan, call = worst.call / 100, callAt = 1 - call * worst.loan / worst.coll;
      const l = level(ratio, call + 0.3, call); setTag('mkt', l);
      $('o-mkt').innerHTML = out('股票質押維持率', Math.round(ratio * 100) + '%', l === 'bad' ? 'bad' : '',
        ratio < call ? `跌破追繳線 ${worst.call}%，會被追繳` : (callAt > 0 ? `距追繳線 ${worst.call}% 還有空間；股市跌超過 ${Math.round(callAt * 100)}% 會被追繳` : '目前已低於追繳線'), l === 'bad' ? 'bad' : '',
        `資產減少 ${fmt(loss)} 萬，淨資產剩 ${fmt(X.net - loss)} 萬`, gauge(ratio / 3, colOf(l), call / 3));
    } else {
      const l = level(loss / X.net, 0.1, 0.2, false); setTag('mkt', l);
      $('o-mkt').innerHTML = out('資產減少', '−' + fmt(loss) + ' 萬', l === 'bad' ? 'bad' : '', `占淨資產 ${(loss / X.net * 100).toFixed(1)}%，淨資產剩 ${fmt(X.net - loss)} 萬`, '', '股票與基金一律視為跟大盤同幅下跌（偏保守）；沒有股票質借');
    }
    // 利率
    const dr = +$('rate').value;
    $('v-rate').textContent = '+' + (+dr.toFixed(3)) + '%';
    if (X.mortRated.length) {
      const up = sum(X.mortRated.map((x) => pmt(x.rate + dr / 100, x.n, x.bal))), extra = (up - X.mortPay) * 12;
      const base = X.expenseKnown && X.monthly > 0 ? X.monthly * 12 : null;
      const l = base ? level(extra / base, 0.03, 0.08, false) : 'ok'; setTag('rate', l);
      $('o-rate').innerHTML = out('房貸月付', fmt1(up) + ' 萬', '', dr ? `每年多付 ${fmt1(extra)} 萬${base ? `，占年支出 ${(extra / base * 100).toFixed(1)}%` : ''}` : '月付不變', '',
        `目前月付 ${fmt1(X.mortPay)} 萬${X.mortgages.some((x) => x.guessN) ? '；部分房貸未填到期日，以 20 年估算' : ''}`);
    } else {
      setTag('rate', X.mortgages.length ? 'na' : 'ok');
      $('o-rate').innerHTML = out('房貸月付', '—', '', X.mortgages.length ? '房貸未填利率，無法試算' : '家族目前沒有房貸', '', '利率上升不影響每月負擔');
    }
    // 匯率
    const fx = +$('fx').value / 100;
    $('v-fx').textContent = fx >= 0 ? '新台幣升 ' + Math.round(fx * 100) + '%' : '新台幣貶 ' + Math.round(-fx * 100) + '%';
    const fxLoss = X.fxNet * (1 - 1 / (1 + fx));
    const lf = level(fxLoss / X.net, 0.01, 0.03, false); setTag('fx', lf);
    $('o-fx').innerHTML = X.fxNet
      ? out('外幣資產換回台幣', (fxLoss > 0 ? '−' : '+') + fmt(Math.abs(fxLoss)) + ' 萬', lf === 'bad' ? 'bad' : '', fxLoss > 0 ? '台幣升值時，外幣資產換回台幣變少' : '台幣貶值時，外幣資產反而增值', '', `占淨資產 ${(Math.abs(fxLoss) / X.net * 100).toFixed(1)}%（外幣淨部位 ${fmt(X.fxNet)} 萬）`)
      : out('外幣資產換回台幣', '—', '', '家族沒有外幣部位', '', '不受匯率影響');
    // 收入中斷
    const months = +$('inc').value;
    $('v-inc').textContent = months + ' 個月';
    if (X.expenseKnown && X.monthly > 0) {
      const need = X.monthly * months, canLast = Math.floor(X.liquid / X.monthly), l = level(X.liquid / need, 1.5, 1); setTag('inc', l);
      $('o-inc').innerHTML = out('存款可支撐', canLast + ' 個月', l === 'bad' ? 'bad' : '', `這段期間支出約 ${fmt(need)} 萬，存款 ${fmt(X.liquid)} 萬`, '', '不動用股票與基金', gauge(X.liquid / need, colOf(l)));
    } else {
      setTag('inc', 'na');
      $('o-inc').innerHTML = out('存款可支撐', '—', '', '還沒有家族的每月支出資料', '', '請在家族頁「家辦資料」填年支出，或在資產負債建立固定支出');
    }
  }

  function renderScen() {
    if (!SCEN.length) { $('scen').style.display = 'none'; return; }
    $('scen').innerHTML = SCEN.map((x) => { const [y, ...n] = x.title.split(' '); return `<button type="button" class="sc" data-c="${esc(x.code)}"><div class="yr"><b>${esc(y)}</b><span>${esc(n.join(' '))}</span></div>${spark(x.spark)}<small>台股最大跌幅 ${x.taiex.pct}%</small></button>`; }).join('');
    $('scen').querySelectorAll('.sc').forEach((b) => b.addEventListener('click', () => { pick(b.classList.contains('on') ? null : b.dataset.c); run(); }));
    $('scen-info').textContent = '點選上方任一段歷史，四格試算會套用當年的實際跌幅、利率與匯率變動。';
  }
  function pick(code) {
    if (!SCEN.length) return;
    $('scen').querySelectorAll('.sc').forEach((b) => b.classList.toggle('on', b.dataset.c === code));
    const x = SCEN.find((v) => v.code === code);
    if (!x) { $('scen-info').textContent = '自訂情境：依拉桿設定試算。點選上方任一段歷史可重演當年的變動。'; return; }
    const w = x.usdtwd ? x.usdtwd.twd_weaken_pct / 100 : 0;
    $('mkt').value = Math.round(-x.taiex.pct); $('rate').value = CBC_RISE[x.code] || 0; $('fx').value = Math.round((1 / (1 + w) - 1) * 100);
    const r = x.us10y ? (x.us10y.rise_pt >= 0.5 ? `美債 10 年殖利率最多升 ${x.us10y.rise_pt.toFixed(2)} 個百分點` : `美債 10 年殖利率最多降 ${(-x.us10y.fall_pt).toFixed(2)} 個百分點`) : '';
    $('scen-info').innerHTML = `<b>${esc(x.title)}</b>：${esc(x.note)}。台股 ${roc(x.taiex.from)} → ${roc(x.taiex.to)} 最大跌 ${-x.taiex.pct}%${x.spx ? `；S&P 500 跌 ${-x.spx.pct}%` : ''}；新台幣最多貶 ${x.usdtwd ? x.usdtwd.twd_weaken_pct : 0}%；${r}；台灣央行${CBC_RISE[x.code] ? '升息 ' + CBC_RISE[x.code] + ' 個百分點' : '降息或不變'}。資料：公開市場數據，${roc(SCEN.updated)} 更新。`;
  }

  function topics(worst) {
    const outT = [];
    if (worst) {
      const r = worst.coll / worst.loan, callAt = 1 - worst.call / 100 / r, crash = SCEN.find((x) => x.code === '2008');
      const r08 = crash ? r * (1 + crash.taiex.pct / 100) : null;
      outT.push([level(r * 100, worst.call + 50, worst.call + 20) === 'ok' && r08 != null && r08 * 100 < worst.call ? 'bad' : level(r * 100, worst.call + 50, worst.call + 20), '股票質借的追繳風險',
        `目前維持率約 ${Math.round(r * 100)}%，${callAt > 0 ? `股市跌超過 ${Math.round(callAt * 100)}% 就會碰到 ${worst.call}% 追繳線` : '已低於追繳線'}${r08 != null ? `；重演 2008 年時會跌到約 ${Math.round(r08 * 100)}%` : ''}。可討論保留多少現金作為緩衝，以及質借的用途與期限。`]);
    }
    const crash = SCEN.find((x) => x.code === '2008'), drop = crash ? -crash.taiex.pct / 100 : 0.58;
    outT.push([level(X.market / X.assets, 0.4, 0.6, false), '股市波動對家族資產的影響', `股票與基金約占總資產 ${Math.round(X.market / X.assets * 100)}%，重演 2008 年約減少 ${fmt(X.market * drop)} 萬。可依未來幾年的資金需求檢視比重。`]);
    if (X.expenseKnown && X.monthly > 0) { const m = Math.floor(X.liquid / X.monthly); outT.push([level(m, 24, 12), '收入中斷時的現金準備', `活存與定存約可支撐 ${m} 個月支出。可一併檢視失能、重大疾病與壽險保障。`]); }
    else outT.push(['warn', '補齊家族的支出資料', '目前沒有家族的每月支出，無法評估收入中斷時能撐多久。建議下次見面時一起整理。']);
    if (X.fxAssets) outT.push([level(X.fxAssets / X.assets, 0.3, 0.5, false), '外幣資產的匯率風險', `外幣資產約占總資產 ${Math.round(X.fxAssets / X.assets * 100)}%，可依未來的台幣支出需求檢視比重。`]);
    if (X.mortRated.length) outT.push(['ok', '房貸利率的敏感度', `房貸每月約 ${fmt1(X.mortPay)} 萬，利率每增加 1 個百分點，每年約多付 ${fmt1((sum(X.mortRated.map((x) => pmt(x.rate + 0.01, x.n, x.bal))) - X.mortPay) * 12)} 萬。`]);
    const rank = { bad: 0, warn: 1, ok: 2 };
    outT.sort((a, b) => rank[a[0]] - rank[b[0]]);
    $('topics').innerHTML = outT.map(([l, t, p], i) => `<div class="tp"><i class="${l}">${i + 1}</i><div><b>${t}</b>${pill(l)}<p>${p}</p></div></div>`).join('');
    // 總評
    const c = { ok: 0, warn: 0, bad: 0 }; outT.forEach(([l]) => { c[l]++; });
    const overall = c.bad ? 'bad' : c.warn ? 'warn' : 'ok';
    $('verdict').innerHTML = `${ringSvg(c)}<div><div class="lbl">整體評估</div><div class="v" style="color:${colOf(overall)}">${LV[overall]}</div><div class="cnt"><span style="color:var(--red)">優先處理 ${c.bad}</span><span style="color:var(--amber)">留意 ${c.warn}</span><span style="color:var(--green)">穩健 ${c.ok}</span></div></div>`;
  }

  function themeBtn() {
    const b = $('rk-theme'), T = window.EastoneTheme;
    if (!b || !T) return;
    const L = { auto: '外觀：自動', light: '外觀：淺色', dark: '外觀：深色' };
    const paint = () => { b.textContent = L[T.get()]; b.title = '外觀：點一下切換（自動跟隨系統 → 淺色 → 深色）'; };
    b.addEventListener('click', () => { const o = ['auto', 'light', 'dark']; T.set(o[(o.indexOf(T.get()) + 1) % 3]); paint(); });
    paint();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    themeBtn();
    await requireLogin('../');
    const fid = new URLSearchParams(location.search).get('f') || '';
    $('rk-back').href = `family.html?f=${encodeURIComponent(fid)}`;
    try {
      const scen = fetch(SCEN_URL, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      await load(fid);
      compute();
      $('rk-head').innerHTML = `<b>${esc(FAM.name)}</b><span>體檢日 ${roc(today)}　金額單位：萬元</span>`;
      document.title = `${FAM.name}｜資產風險體檢`;
      if (X.assets < MIN_ASSETS) {
        $('rk-main').innerHTML = `<div class="gate" style="grid-column:1/-1"><b>這個家族目前不適用資產風險體檢</b>資產風險體檢只提供給總資產達 1,000 萬以上的家族。目前登錄的總資產約 ${fmt(X.assets)} 萬${X.missing ? `（另有 ${X.missing} 筆缺估值或匯率，未計入）` : ''}。</div>`;
        return;
      }
      const s = await scen;
      if (s && Array.isArray(s.scenarios)) { SCEN = s.scenarios.filter((x) => x.taiex); SCEN.updated = s.updated; }
      render();
      window.__RK = { X };
    } catch (e) {
      console.error(e);
      $('rk-main').innerHTML = `<p class="loading">體檢產生失敗：${esc(e.message || e)}</p>`;
    }
  });
})();
