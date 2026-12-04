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

  // ---------------- 畫面 ----------------
  const kpi = (t, v, s, l) => `<div class="kpi ${l}"><small>${t}</small><b>${v}</b><span>${s}</span></div>`;
  const tag = (id, l) => { const e = $(id); e.className = 'tag ' + (l === 'na' ? 'warn' : l); e.textContent = LBL[l]; };

  function render() {
    const pctOf = (v) => (X.assets ? Math.round(v / X.assets * 100) : 0) + '%';
    const worst = X.pledges.length ? X.pledges.reduce((a, b) => (b.coll / b.loan < a.coll / a.loan ? b : a)) : null;
    $('rk-main').innerHTML = `
      <aside class="col-l">
        ${X.missing ? `<div class="warnbox">有 ${X.missing} 筆資產或負債缺少估值、匯率或餘額，只計算已完整的項目。</div>` : ''}
        <section class="card">
          <h2>一、體檢總覽</h2>
          <div class="kpis">
            ${kpi('家族總資產', fmt(X.assets) + ' 萬', '負債 ' + fmt(X.liab) + '・淨資產 ' + fmt(X.net), 'ok')}
            ${kpi('股市相關資產', pctOf(X.market), '股票與基金 ' + fmt(X.market) + ' 萬', level(X.market / X.assets, 0.4, 0.6, false))}
            ${kpi('外幣資產', pctOf(X.fxAssets), '外幣部位 ' + fmt(X.fxAssets) + ' 萬', level(X.fxAssets / X.assets, 0.3, 0.5, false))}
            ${kpi('可立即動用', fmt(X.liquid) + ' 萬', '活存與定存', X.expenseKnown && X.monthly > 0 ? level(X.liquid / X.monthly, 12, 6) : 'warn')}
            ${worst ? kpi('質押維持率', Math.round(worst.coll / worst.loan * 100) + '%', `${esc(worst.who)}・追繳線 ${worst.call}%`, level(worst.coll / worst.loan * 100, worst.call + 50, worst.call + 20)) : ''}
          </div>
        </section>
        <section class="card grow">
          <h2>三、建議討論的主題</h2>
          <div class="topics" id="topics"></div>
        </section>
      </aside>
      <section class="card col-r">
        <h2>二、壓力測試 <small>拖動拉桿，或直接重演歷史</small></h2>
        <div class="scen" id="scen"></div>
        <div class="scen-info" id="scen-info"></div>
        <div class="grid2">
          <div class="stress"><h3>股市下跌 <span class="tag" id="t-mkt"></span></h3>
            <label>跌幅<span id="v-mkt"></span></label><input type="range" id="mkt" min="0" max="60" step="1" value="30">
            <div class="out" id="o-mkt"></div><div class="bar" id="bar-mkt"><i id="b-mkt"></i><s id="s-mkt"></s></div>
            <div class="note">股票與基金一律視為跟大盤同幅下跌（偏保守）。${worst ? `紅線＝追繳線 ${worst.call}%。${worst.guessColl ? '質借未連結擔保品，以名下股票與基金估算。' : ''}` : ''}</div></div>
          <div class="stress"><h3>利率上升 <span class="tag" id="t-rate"></span></h3>
            <label>房貸利率增加<span id="v-rate"></span></label><input type="range" id="rate" min="0" max="3" step="0.125" value="1">
            <div class="out" id="o-rate"></div>
            <div class="note">${X.mortgages.some((x) => x.guessN) ? '部分房貸未填到期日，以剩餘 20 年估算。' : ''}${X.mortgages.length > X.mortRated.length ? '部分房貸未填利率，未納入。' : ''}</div></div>
          <div class="stress"><h3>匯率變動 <span class="tag" id="t-fx"></span></h3>
            <label>新台幣升值（往左＝貶值）<span id="v-fx"></span></label><input type="range" id="fx" min="-20" max="20" step="1" value="10">
            <div class="out" id="o-fx"></div></div>
          <div class="stress"><h3>主要收入中斷 <span class="tag" id="t-inc"></span></h3>
            <label>中斷期間<span id="v-inc"></span></label><input type="range" id="inc" min="6" max="60" step="6" value="24">
            <div class="out" id="o-inc"></div><div class="bar"><i id="b-inc"></i></div></div>
        </div>
      </section>`;
    ['mkt', 'rate', 'fx', 'inc'].forEach((id) => $(id).addEventListener('input', () => { pick(null); run(); }));
    renderScen();
    run();
    topics(worst);
  }

  function run() {
    const mkt = +$('mkt').value / 100;
    $('v-mkt').textContent = '−' + Math.round(mkt * 100) + '%';
    const loss = X.market * mkt;
    const worst = X.pledges.length ? X.pledges.reduce((a, b) => (b.coll / b.loan < a.coll / a.loan ? b : a)) : null;
    if (worst) {
      const ratio = worst.coll * (1 - mkt) / worst.loan, call = worst.call / 100, callAt = 1 - call * worst.loan / worst.coll;
      const l = level(ratio, call + 0.3, call);
      tag('t-mkt', l);
      $('o-mkt').innerHTML = `資產減少 <b>${fmt(loss)} 萬</b>，淨資產剩 ${fmt(X.net - loss)} 萬<br>質押維持率 <b>${Math.round(ratio * 100)}%</b>（${callAt > 0 ? `股市跌超過 ${Math.round(callAt * 100)}% 就會被追繳` : '目前已低於追繳線'}）`;
      $('b-mkt').style.width = Math.min(100, ratio / 3 * 100) + '%';
      $('b-mkt').style.background = l === 'ok' ? 'var(--green)' : l === 'warn' ? 'var(--amber)' : 'var(--red)';
      $('s-mkt').style.left = (call / 3 * 100) + '%';
    } else {
      $('bar-mkt').style.display = 'none';
      const l = level(loss / X.net, 0.1, 0.2, false);
      tag('t-mkt', l);
      $('o-mkt').innerHTML = `資產減少 <b>${fmt(loss)} 萬</b>，淨資產剩 ${fmt(X.net - loss)} 萬<br>占淨資產 ${(loss / X.net * 100).toFixed(1)}%（沒有股票質借）`;
    }

    const dr = +$('rate').value;
    $('v-rate').textContent = '+' + (+dr.toFixed(3)) + '%';
    if (X.mortRated.length) {
      const up = sum(X.mortRated.map((x) => pmt(x.rate + dr / 100, x.n, x.bal)));
      const extra = (up - X.mortPay) * 12;
      const base = X.expenseKnown && X.monthly > 0 ? X.monthly * 12 : null;
      tag('t-rate', base ? level(extra / base, 0.03, 0.08, false) : 'ok');
      $('o-rate').innerHTML = `房貸月付由 ${fmt1(X.mortPay)} 萬增加到 <b>${fmt1(up)} 萬</b><br>每年多付 <b>${fmt1(extra)} 萬</b>${base ? `，占年支出 ${(extra / base * 100).toFixed(1)}%` : ''}`;
    } else {
      tag('t-rate', X.mortgages.length ? 'na' : 'ok');
      $('o-rate').innerHTML = `<span class="na">${X.mortgages.length ? '房貸未填利率，無法試算。' : '家族目前沒有房貸，利率上升不影響每月負擔。'}</span>`;
    }

    const fx = +$('fx').value / 100;
    $('v-fx').textContent = fx >= 0 ? '升值 ' + Math.round(fx * 100) + '%' : '貶值 ' + Math.round(-fx * 100) + '%';
    const fxLoss = X.fxNet * (1 - 1 / (1 + fx));
    tag('t-fx', level(fxLoss / X.net, 0.01, 0.03, false));
    $('o-fx').innerHTML = X.fxNet ? (fxLoss >= 0 ? `外幣資產換回台幣價值減少 <b>${fmt(fxLoss)} 萬</b><br>` : `外幣資產換回台幣價值反而增加 <b>${fmt(-fxLoss)} 萬</b><br>`) + `占淨資產 ${(Math.abs(fxLoss) / X.net * 100).toFixed(1)}%（外幣淨部位 ${fmt(X.fxNet)} 萬）` : '<span class="na">家族沒有外幣部位，不受匯率影響。</span>';

    const months = +$('inc').value;
    $('v-inc').textContent = months + ' 個月';
    if (X.expenseKnown && X.monthly > 0) {
      const need = X.monthly * months, canLast = Math.floor(X.liquid / X.monthly);
      const l = level(X.liquid / need, 1.5, 1);
      tag('t-inc', l);
      $('o-inc').innerHTML = `這段期間的支出約 <b>${fmt(need)} 萬</b><br>可立即動用的存款 ${fmt(X.liquid)} 萬，可支撐約 <b>${canLast} 個月</b>（不動用股票與基金）`;
      $('b-inc').style.width = Math.min(100, X.liquid / need * 100) + '%';
      $('b-inc').style.background = l === 'ok' ? 'var(--green)' : l === 'warn' ? 'var(--amber)' : 'var(--red)';
    } else {
      tag('t-inc', 'na');
      $('o-inc').innerHTML = '<span class="na">還沒有家族的每月支出資料。請在家族頁「家辦資料」填寫年支出，或在資產負債建立固定支出。</span>';
    }
  }

  function renderScen() {
    if (!SCEN.length) { $('scen').style.display = 'none'; return; }
    $('scen').innerHTML = '<b>重演歷史：</b>' + SCEN.map((x) => `<button type="button" data-c="${esc(x.code)}">${esc(x.title)}</button>`).join('');
    $('scen').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { pick(b.classList.contains('on') ? null : b.dataset.c); run(); }));
  }
  function pick(code) {
    if (!SCEN.length) return;
    $('scen').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === code));
    const x = SCEN.find((v) => v.code === code);
    if (!x) { $('scen-info').textContent = ''; return; }
    const w = x.usdtwd ? x.usdtwd.twd_weaken_pct / 100 : 0;
    $('mkt').value = Math.round(-x.taiex.pct); $('rate').value = CBC_RISE[x.code] || 0; $('fx').value = Math.round((1 / (1 + w) - 1) * 100);
    const r = x.us10y ? (x.us10y.rise_pt >= 0.5 ? `美國 10 年期公債殖利率最多上升 ${x.us10y.rise_pt.toFixed(2)} 個百分點` : `美國 10 年期公債殖利率最多下降 ${(-x.us10y.fall_pt).toFixed(2)} 個百分點`) : '';
    $('scen-info').innerHTML = `<b>${esc(x.title)}</b>：${esc(x.note)}。台股從 ${roc(x.taiex.from)} 高點跌到 ${roc(x.taiex.to)}，最大跌幅 <b>${x.taiex.pct}%</b>${x.spx ? `；美股 S&P 500 最大跌幅 ${x.spx.pct}%` : ''}；新台幣最多貶值 ${x.usdtwd ? x.usdtwd.twd_weaken_pct : 0}%；${r}；台灣央行${CBC_RISE[x.code] ? '升息 ' + CBC_RISE[x.code] + ' 個百分點' : '降息或不變'}。<br><span style="font-size:12px">資料：公開市場數據（台股加權指數、S&P 500、美元兌新台幣、美國 10 年期公債殖利率），更新於 ${roc(SCEN.updated)}；房貸利率變動以中央銀行重貼現率調幅估算。</span>`;
  }

  function topics(worst) {
    const out = [];
    if (worst) {
      const callAt = 1 - worst.call / 100 * worst.loan / worst.coll;
      out.push([level(worst.coll / worst.loan * 100, worst.call + 50, worst.call + 20), '股票質借的追繳風險', `目前維持率約 ${Math.round(worst.coll / worst.loan * 100)}%，${callAt > 0 ? `股市跌超過 ${Math.round(callAt * 100)}% 就會碰到追繳線` : '已低於追繳線'}。可討論保留多少現金作為緩衝，以及質借資金的用途與期限。`]);
    }
    out.push([level(X.market / X.assets, 0.4, 0.6, false), '股市波動對家族資產的影響', `股票與基金約占總資產 ${Math.round(X.market / X.assets * 100)}%。若重演 2008 年的跌幅，資產約減少 ${fmt(X.market * 0.58)} 萬。可依家族未來幾年的資金需求，檢視這個比重是否合適。`]);
    if (X.expenseKnown && X.monthly > 0) { const m = Math.floor(X.liquid / X.monthly); out.push([level(m, 24, 12), '收入中斷時的現金準備', `不動用股票與基金的情況下，現有活存與定存約可支撐 ${m} 個月的支出。可一併檢視失能、重大疾病與壽險保障是否與這個期間相符。`]); }
    else out.push(['warn', '補齊家族的支出資料', '目前沒有家族的每月支出，無法評估收入中斷時能撐多久。建議下次見面時一起整理。']);
    if (X.fxAssets) out.push([level(X.fxAssets / X.assets, 0.3, 0.5, false), '外幣資產的匯率風險', `外幣資產約占總資產 ${Math.round(X.fxAssets / X.assets * 100)}%，可依未來的台幣支出需求檢視比重是否合適。`]);
    if (X.mortRated.length) out.push(['ok', '房貸利率的敏感度', `房貸目前每月約 ${fmt1(X.mortPay)} 萬。利率每增加 1 個百分點，每年約多付 ${fmt1((sum(X.mortRated.map((x) => pmt(x.rate + 0.01, x.n, x.bal))) - X.mortPay) * 12)} 萬。`]);
    const rank = { bad: 0, warn: 1, na: 1, ok: 2 };
    out.sort((a, b) => rank[a[0]] - rank[b[0]]);
    $('topics').innerHTML = out.map(([l, t, p]) => `<div class="topic" style="border-left-color:${l === 'bad' ? 'var(--red)' : l === 'ok' ? 'var(--green)' : 'var(--gold)'}"><b>${t} <span class="tag ${l === 'na' ? 'warn' : l}">${LBL[l]}</span></b><p>${p}</p></div>`).join('');
  }

  function themeBtn() {
    const b = $('rk-theme'), T = window.EastoneTheme;
    if (!b || !T) return;
    const L = { auto: '◐ 自動', light: '☀ 淺色', dark: '☾ 深色' };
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
      $('rk-head').textContent = `${FAM.name}｜體檢日 ${roc(today)}｜金額單位：新台幣萬元`;
      document.title = `${FAM.name}｜資產風險體檢`;
      if (X.assets < MIN_ASSETS) {
        $('rk-main').innerHTML = `<div class="gate"><b>這個家族目前不適用資產風險體檢</b>資產風險體檢只提供給總資產達 1,000 萬以上的家族。目前登錄的總資產約 ${fmt(X.assets)} 萬${X.missing ? `（另有 ${X.missing} 筆缺估值或匯率，未計入）` : ''}。</div>`;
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
