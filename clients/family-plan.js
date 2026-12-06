// ============================================================
// 家辦資料（每個家族一筆，存在 fo_plans.data）：給「家辦整合報告」用
//   基本：規劃對象、夫妻財產制、婚前／無償取得財產、傳承意願
//   收支：每位成員每年收入、支出（留空＝用資產負債的固定收支）
//   贈與紀錄、法律安排（遺囑、信託、意定監護…）、家族目標
// 金額輸入以「萬元」為單位；自動存檔
// family.js 選到家族時呼叫 FoPlan.show(familyId, people, rels)
// ============================================================
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const REL = { spouse: '配偶', child: '子女', grandchild: '孫子女', parent: '父母', sibling: '兄弟姊妹', in_law: '女婿／媳婦', other: '其他（非繼承人）' };
  const LISTS = {
    gifts: { title: '贈與紀錄', hint: '每位贈與人每年免稅 244 萬（116 年起 273 萬；配偶之間互贈不計入）；死亡前 2 年內贈與配偶、子女等繼承人的財產會併入遺產。', add: '＋ 新增贈與',
      cols: [
        { k: 'date', label: '日期', type: 'date' },
        { k: 'from', label: '贈與人', type: 'person' },
        { k: 'to', label: '受贈人', type: 'person', other: true },
        { k: 'toRel', label: '受贈人是贈與人的', type: 'select', opts: REL },
        { k: 'amount', label: '金額（萬）', type: 'number' },
        { k: 'form', label: '形式', type: 'select', opts: { cash: '現金', property: '不動產', securities: '股票／基金', policy: '保單', other: '其他' } },
        { k: 'filed', label: '已申報', type: 'check' },
        { k: 'note', label: '備註', type: 'text' },
      ] },
    legal: { title: '法律安排', hint: '有沒有遺囑、信託、意定監護，會直接改變傳承規劃的結論。', add: '＋ 新增安排',
      cols: [
        { k: 'pid', label: '對象', type: 'person' },
        { k: 'kind', label: '類別', type: 'select', opts: { will_notary: '公證遺囑', will_self: '自書遺囑', will_other: '代筆／密封遺囑', trust: '信託', ins_trust: '保險金信託', guardian: '意定監護', marital: '夫妻財產制約定', medical: '預立醫療決定', poa: '授權書', other: '其他' } },
        { k: 'status', label: '狀態', type: 'select', opts: { done: '已完成', planned: '規劃中', none: '還沒有' } },
        { k: 'date', label: '日期', type: 'date' },
        { k: 'note', label: '內容摘要', type: 'text' },
      ] },
    goals: { title: '家族目標', hint: '報告的建議會對著這些目標寫。', add: '＋ 新增目標',
      cols: [
        { k: 'kind', label: '類別', type: 'select', opts: { education: '子女教育金', house: '購屋', retire: '退休生活', care: '照顧長輩', legacy: '財富傳承', business: '事業交棒', medical: '醫療長照', other: '其他' } },
        { k: 'title', label: '說明', type: 'text' },
        { k: 'pid', label: '對象', type: 'person' },
        { k: 'amount', label: '需要金額（萬）', type: 'number' },
        { k: 'year', label: '目標年（西元）', type: 'number' },
        { k: 'priority', label: '優先', type: 'select', opts: { high: '高', mid: '中', low: '低' } },
      ] },
  };
  const TABS = [['base', '基本・夫妻財產'], ['cash', '收支'], ['prem', '家族保費'], ['gifts', '贈與紀錄'], ['legal', '法律安排'], ['goals', '家族目標']];

  let FID = null, PEOPLE = [], RELS = [], D = {}, tab = 'base', timer = null, PREM = null;

  const relBetween = (a, b) => {
    const r = RELS.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (!r) return '';
    if (r.kind === 'spouse') return 'spouse';
    if (r.kind === 'parent') return r.a === a ? 'child' : 'parent';
    if (r.kind === 'grandparent') return r.a === a ? 'grandchild' : 'other';
    if (r.kind === 'sibling') return 'sibling';
    if (r.kind === 'in_law') return 'in_law';
    return '';
  };
  const age = (b) => { if (!b) return 0; const t = new Date(), d = new Date(b); return t.getFullYear() - d.getFullYear() - (t < new Date(t.getFullYear(), d.getMonth(), d.getDate()) ? 1 : 0); };
  const defaultHead = () => [...PEOPLE].filter((p) => p.client_id).sort((a, b) => age(b.birthday) - age(a.birthday))[0] || PEOPLE[0];

  async function show(fid, people, rels) {
    const card = $('fo-plan');
    if (!card) return;
    FID = fid; PEOPLE = people; RELS = rels;
    $('fp-report').href = `family-report.html?f=${encodeURIComponent(fid)}`;
    if ($('fp-risk')) $('fp-risk').href = `risk.html?f=${encodeURIComponent(fid)}`;
    if ($('fp-one')) $('fp-one').href = `onepage.html?family=${encodeURIComponent(fid)}`;
    $('fp-body').innerHTML = '<p class="fo-none">讀取中…</p>';
    const { data, error } = await sb.from('fo_plans').select('data, updated_at').eq('family_id', fid).maybeSingle();
    if (FID !== fid) return;
    if (error) { $('fp-body').innerHTML = `<p class="fo-none">讀取失敗：${esc(error.message)}</p>`; return; }
    D = (data && data.data) || {};
    ['gifts', 'legal', 'goals'].forEach((k) => { D[k] = D[k] || []; });
    D.marital = D.marital || {}; D.cash = D.cash || {};
    if (!D.head && defaultHead()) D.head = defaultHead().id;
    PREM = null;
    $('fp-saved').textContent = data ? `上次更新 ${new Date(data.updated_at).toLocaleDateString('zh-TW')}` : '';
    render();
  }

  function save() {
    clearTimeout(timer);
    $('fp-saved').textContent = '儲存中…';
    timer = setTimeout(async () => {
      const { error } = await sb.from('fo_plans').upsert({ family_id: FID, data: D, updated_at: new Date().toISOString() });
      $('fp-saved').textContent = error ? `儲存失敗：${error.message}` : `已儲存 ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`;
    }, 700);
  }

  const personOpts = (sel, other) => `<option value="">（選擇）</option>${PEOPLE.map((p) => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}${other ? `<option value="__other"${sel === '__other' ? ' selected' : ''}>家族以外的人</option>` : ''}`;
  const opts = (o, sel) => `<option value="">（選擇）</option>${Object.entries(o).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(v)}</option>`).join('')}`;
  const num = (v) => (v === '' || v == null ? '' : v);

  function render() {
    $('fp-tabs').innerHTML = TABS.map(([k, v]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'on' : ''}">${v}${LISTS[k] && D[k].length ? `<i>${D[k].length}</i>` : ''}</button>`).join('');
    const body = $('fp-body');
    if (tab === 'base') {
      const head = PEOPLE.find((p) => p.id === D.head);
      const sp = head ? RELS.filter((r) => r.kind === 'spouse' && (r.a === head.id || r.b === head.id)).map((r) => PEOPLE.find((p) => p.id === (r.a === head.id ? r.b : r.a))).find(Boolean) : null;
      const m = D.marital;
      body.innerHTML = `<div class="fp-form">
        <label>規劃對象（主要被繼承人）<select data-k="head">${personOpts(D.head)}</select><small>遺產稅、傳承、退休以這個人為主；資產負債、保障會整個家族一起看。</small></label>
        <label>夫妻財產制<select data-k="marital.regime">${opts({ legal: '法定財產制（沒有約定）', separate: '分別財產制', joint: '共同財產制' }, m.regime || 'legal')}</select><small>${sp ? `配偶：${esc(sp.name)}` : '<span class="warn">家族關係裡找不到規劃對象的配偶</span>'}</small></label>
        <fieldset class="fp-fs"><legend>剩餘財產差額分配（萬元）</legend>
          <div class="fp-3"><span></span><b>${esc(head ? head.name : '規劃對象')}</b><b>${esc(sp ? sp.name : '配偶')}</b>
          <span>婚前財產</span><input type="number" step="any" inputmode="decimal" data-k="marital.headPre" value="${num(m.headPre)}"><input type="number" step="any" inputmode="decimal" data-k="marital.spousePre" value="${num(m.spousePre)}">
          <span>婚後繼承、受贈</span><input type="number" step="any" inputmode="decimal" data-k="marital.headFree" value="${num(m.headFree)}"><input type="number" step="any" inputmode="decimal" data-k="marital.spouseFree" value="${num(m.spouseFree)}">
          <span>現有財產淨額</span><input type="number" step="any" inputmode="decimal" data-k="marital.headNet" value="${num(m.headNet)}" placeholder="自動帶入"><input type="number" step="any" inputmode="decimal" data-k="marital.spouseNet" value="${num(m.spouseNet)}" placeholder="自動帶入"></div>
          <small>「現有財產淨額」留空＝用資產負債算出的淨資產。配偶可以請求婚後財產差額的一半，這部分不課遺產稅。</small></fieldset>
        <label>傳承意願、家族特殊狀況<textarea data-k="wishes" rows="3" placeholder="例：長子接手公司股權、次女出國不回台、希望照顧到孫子女教育費…">${esc(D.wishes || '')}</textarea></label>
        <p class="fp-tip">公司股權請到<a href="finance.html">資產負債</a>新增「公司股權／未上市」，報告會獨立列出。</p></div>`;
    } else if (tab === 'cash') {
      body.innerHTML = `<p class="fp-hint">每年收入、支出（萬元）。留空＝用<a href="finance.html">資產負債</a>的固定收支自動計算；非客戶的成員請在這裡填。</p>
        <div class="fp-cash">${PEOPLE.map((p) => { const c = D.cash[p.id] || {}; return `<div class="fp-cash-row"><b>${esc(p.name)}</b>
          <label>年收入<input type="number" step="any" inputmode="decimal" data-cash="${p.id}" data-f="income" value="${num(c.income)}" placeholder="${p.client_id ? '自動' : '萬'}"></label>
          <label>年支出<input type="number" step="any" inputmode="decimal" data-cash="${p.id}" data-f="expense" value="${num(c.expense)}" placeholder="${p.client_id ? '自動' : '萬'}"></label></div>`; }).join('')}</div>`;
    } else if (tab === 'prem') {
      renderPrem(body);
    } else {
      const L = LISTS[tab];
      const rows = D[tab];
      const cell = (c, r, i) => {
        const v = r[c.k];
        if (c.type === 'person') return `<select data-l="${i}" data-f="${c.k}">${personOpts(v, c.other)}</select>${c.other && v === '__other' ? `<input data-l="${i}" data-f="toName" value="${esc(r.toName || '')}" placeholder="姓名">` : ''}`;
        if (c.type === 'select') return `<select data-l="${i}" data-f="${c.k}">${opts(c.opts, v)}</select>`;
        if (c.type === 'check') return `<input type="checkbox" data-l="${i}" data-f="${c.k}" ${v ? 'checked' : ''}>`;
        return `<input type="${c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text'}" ${c.type === 'number' ? 'step="any" inputmode="decimal"' : ''} data-l="${i}" data-f="${c.k}" value="${esc(v ?? '')}">`;
      };
      let summary = '';
      if (tab === 'gifts' && rows.length && window.EastoneFamily) {
        const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
        const g = EastoneFamily.giftSummary(rows.map((r) => ({ ...r, amount: (Number(r.amount) || 0) * 10000 })), D.head, today);
        const name = (id) => (PEOPLE.find((p) => p.id === id) || {}).name || '（未選）';
        summary = `<div class="fp-sum">${Object.entries(g.thisYear).map(([id, x]) => `<span><b>${esc(name(id))}</b> 今年已用 ${Math.round(x.used / 1e4)} 萬、還剩 <b>${Math.round(x.left / 1e4)} 萬</b>免稅額</span>`).join('')}
          ${g.addBack ? `<span class="warn">規劃對象 2 年內贈與 ${Math.round(g.addBack / 1e4)} 萬，若身故會併入遺產</span>` : ''}
          ${Object.entries(g.byGiver).flatMap(([id, ys]) => Object.entries(ys).filter(([, b]) => b.over).map(([y, b]) => `<span class="warn">${esc(name(id))} ${y} 年超過免稅額 ${Math.round(b.over / 1e4)} 萬，需申報贈與稅</span>`)).join('')}</div>`;
      }
      body.innerHTML = `<p class="fp-hint">${L.hint}</p>${summary}
        ${rows.length ? `<div class="fp-list">${rows.map((r, i) => `<div class="fp-item">${L.cols.map((c) => `<label class="fp-c-${c.type}${c.k === 'note' || c.k === 'title' ? ' fp-wide' : ''}"><span>${c.label}</span>${cell(c, r, i)}</label>`).join('')}
          <button type="button" class="fo-link danger" data-del="${i}">刪除</button></div>`).join('')}</div>` : '<p class="fo-none">還沒有資料。</p>'}
        <button type="button" class="btn-secondary fo-sm" data-add>${L.add}</button>`;
    }
  }

  function bind() {
    const card = $('fo-plan');
    if (!card) return;
    $('fp-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; render(); });
    $('fp-body').addEventListener('input', onEdit);
    $('fp-body').addEventListener('change', onEdit);
    $('fp-body').addEventListener('click', (e) => {
      if (e.target.closest('[data-add]')) {
        const row = { id: uid() };
        if (tab === 'gifts') Object.assign(row, { date: new Date().toISOString().slice(0, 10), from: D.head || '', form: 'cash' });
        if (tab === 'legal') Object.assign(row, { pid: D.head || '', status: 'done' });
        if (tab === 'goals') Object.assign(row, { priority: 'mid' });
        D[tab].push(row); save(); render(); return;
      }
      const d = e.target.closest('[data-del]');
      if (d && confirm('刪除這一筆？')) { D[tab].splice(+d.dataset.del, 1); save(); render(); }
    });
  }

  function onEdit(e) {
    const el = e.target;
    if (el.dataset.k) {
      const v = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
      const [a, b] = el.dataset.k.split('.');
      if (b) D[a][b] = v; else D[a] = v;
      save();
      if (e.type === 'change' && el.tagName === 'SELECT') render();
      return;
    }
    if (el.dataset.cash) {
      const c = (D.cash[el.dataset.cash] = D.cash[el.dataset.cash] || {});
      c[el.dataset.f] = el.value === '' ? '' : Number(el.value);
      save(); return;
    }
    if (el.dataset.l !== undefined) {
      const r = D[tab][+el.dataset.l], f = el.dataset.f;
      r[f] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
      // 選了受贈人 → 依家族關係自動帶「受贈人是贈與人的」
      if (tab === 'gifts' && (f === 'to' || f === 'from') && r.from && r.to && r.to !== '__other') { const k = relBetween(r.from, r.to); if (k) r.toRel = k; }
      if (tab === 'gifts' && f === 'to' && r.to === '__other') r.toRel = 'other';
      save();
      if (e.type === 'change' && (el.tagName === 'SELECT' || f === 'amount' || f === 'date')) render();
    }
  }

  // ---------- 家族保費：依「繳費人」歸戶，算出每人每年實際要付多少 ----------
  const FREQ = { 年繳: ['annual', 1, 12], 半年繳: ['semiannual', 2, 6], 季繳: ['quarterly', 4, 3], 月繳: ['monthly', 12, 1] };
  const fmt = (n) => Math.round(n).toLocaleString('zh-TW');
  const fmt2 = (n) => (Math.round(n * 100) / 100).toLocaleString('zh-TW', { maximumFractionDigits: 2 });
  const addYears = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };
  const todayIso = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

  async function loadPrem() {
    const fid = FID;
    const cids = PEOPLE.filter((p) => p.client_id).map((p) => p.client_id);
    let clients = [], scheds = [];
    if (cids.length) {
      const [c, s] = await Promise.all([
        sb.from('clients').select('id, owner, data').in('id', cids),
        sb.from('fin_cash_schedules').select('id, client_id, owner, kind, amount, currency, frequency, note, meta, status').in('client_id', cids).eq('kind', 'premium').eq('status', 'active'),
      ]);
      if (c.error) throw c.error;
      clients = c.data || []; scheds = s.data || [];
    }
    if (fid !== FID) return null;
    return buildPrem(clients, scheds);
  }

  // 把每張保單換成「誰繳、一年多少、哪幾個月繳」
  function buildPrem(clients, scheds) {
    const today = todayIso();
    const byClient = new Map(PEOPLE.filter((p) => p.client_id).map((p) => [p.client_id, p]));
    const byName = new Map(PEOPLE.map((p) => [p.name, p]));
    const rows = [], skipped = [];
    clients.forEach((c) => {
      const insured = byClient.get(c.id);
      ((c.data && c.data.policies) || []).forEach((pol) => {
        const L = pol.life || {};
        const amt = Number(pol.total_premium) || 0;
        const mode = L.pay_mode || '年繳';
        const name = (L.main && L.main.name) || pol.main_name || pol.main_code || '';
        const term = (L.main && L.main.term) || '';
        const why = L.status && !['正常', '繳費中', '催告'].includes(L.status) ? `狀態：${L.status}` : term === '躉繳' ? '躉繳（一次繳清）' : !amt ? '保費 0（已繳費期滿）' : !FREQ[mode] ? `繳別：${mode}` : '';
        if (why) { skipped.push({ insured: insured.name, no: pol.policy_no, name, why }); return; }
        const payer = (L.payer_id && byClient.get(L.payer_id)) || (L.payer_name && byName.get(L.payer_name)) || null;
        const eff = L.effective_date || '';
        const [freq, times, step] = FREQ[mode];
        const m = /^(\d+)年$/.exec((L.main && L.main.term) || '');
        const end = m && eff ? addYears(eff, +m[1]) : '';
        const months = new Set();
        if (eff) { const m0 = +eff.slice(5, 7); for (let k = 0; k < 12; k += step) months.add(((m0 - 1 + k) % 12) + 1); }
        rows.push({ pol, no: pol.policy_no, name, company: (L.main && L.main.company) || '', insured: insured.name, insuredId: insured.id,
          payerId: payer ? payer.id : '', payerName: payer ? payer.name : (L.payer_name || '（未填繳費人）'), outside: !payer,
          payerClient: payer ? payer.client_id : '', ccy: pol.currency || 'TWD', per: amt, mode, freq, year: amt * times, months: [...months].sort((a, b) => a - b),
          eff, end: end && end > today ? end : '' });
      });
    });
    const payers = new Map();
    rows.forEach((r) => {
      const k = r.payerId || 'x:' + r.payerName;
      if (!payers.has(k)) payers.set(k, { key: k, id: r.payerId, name: r.payerName, client: r.payerClient, outside: r.outside, rows: [], TWD: 0, USD: 0, other: {} });
      const p = payers.get(k);
      p.rows.push(r);
      if (r.ccy === 'TWD' || r.ccy === 'USD') p[r.ccy] += r.year; else p.other[r.ccy] = (p.other[r.ccy] || 0) + r.year;
    });
    const list = [...payers.values()].sort((a, b) => (a.outside - b.outside) || (b.TWD - a.TWD));
    const missing = PEOPLE.filter((p) => p.client_id && !clients.some((c) => c.id === p.client_id));
    return { rows, skipped, payers: list, scheds, missing };
  }

  function renderPrem(body) {
    if (!PREM) {
      body.innerHTML = '<p class="fo-none">讀取保單中…</p>';
      loadPrem().then((r) => { if (r) { PREM = r; if (tab === 'prem') render(); } }).catch((e) => { body.innerHTML = `<p class="fo-none">讀取失敗：${esc(e.message || e)}</p>`; });
      return;
    }
    const P = PREM;
    if (!P.rows.length) { body.innerHTML = `<p class="fo-none">家族成員還沒有需要繳費的保單。${P.missing.length ? `（${esc(P.missing.map((p) => p.name).join('、'))} 是其他業務員的客戶，看不到保單）` : ''}</p>`; return; }
    const tot = P.payers.reduce((s, p) => ({ TWD: s.TWD + p.TWD, USD: s.USD + p.USD }), { TWD: 0, USD: 0 });
    const ccyText = (p) => [p.TWD ? `NT$ ${fmt(p.TWD)}` : '', p.USD ? `US$ ${fmt2(p.USD)}` : '', ...Object.entries(p.other || {}).map(([c, v]) => `${c} ${fmt2(v)}`)].filter(Boolean).join('　＋　') || '—';
    // 12 個月繳費日曆（以生效月份推算繳費月）
    const cal = Array.from({ length: 12 }, () => ({ TWD: 0, USD: 0, n: 0 }));
    P.rows.forEach((r) => r.months.forEach((mo) => { const c = cal[mo - 1]; if (r.ccy === 'TWD' || r.ccy === 'USD') c[r.ccy] += r.per; c.n++; }));
    const maxT = Math.max(1, ...cal.map((c) => c.TWD));
    const sync = D.premSync || {};
    body.innerHTML = `<p class="fp-hint">依每張保單的「繳費人」歸戶：誰付錢就算在誰身上（例如媽媽幫女兒繳的保單，算在媽媽名下）。金額為年化保費，月繳×12、季繳×4、半年繳×2；已繳清或保費為 0 的保單不列入。</p>
      <div class="fpp-total"><div><span>家族年度總保費</span><b>${ccyText(tot)}</b></div><div><span>需繳費保單</span><b>${P.rows.length} 張</b></div><div><span>繳費人</span><b>${P.payers.length} 位</b></div></div>
      <div class="fpp-payers">${P.payers.map((p) => {
        const nOut = p.rows.filter((r) => r.insuredId !== p.id).length;
        const manual = p.client ? P.scheds.filter((s) => s.client_id === p.client && !(s.meta && s.meta.src === 'family_premium')) : [];
        const synced = p.client ? P.scheds.filter((s) => s.client_id === p.client && s.meta && s.meta.src === 'family_premium') : [];
        return `<details class="fpp-payer"${P.payers.length <= 3 ? ' open' : ''}><summary><b>${esc(p.name)}</b>${p.outside ? '<span class="fpp-tag">家族以外</span>' : ''}
          <span class="fpp-amt">${ccyText(p)}</span><small>${p.rows.length} 張${nOut ? `・其中 ${nOut} 張是幫別人繳` : ''}</small></summary>
          <table class="fpp-t"><thead><tr><th>被保人</th><th>保單</th><th>繳別</th><th class="r">每期</th><th class="r">年化</th><th>繳費月</th><th>繳費期滿</th></tr></thead><tbody>
          ${p.rows.map((r) => `<tr${r.insuredId !== p.id ? ' class="fpp-other"' : ''}><td>${esc(r.insured)}</td><td>${esc(r.company.replace('人壽', ''))} ${esc(r.no)}<div class="fo-mini">${esc(r.name)}</div></td><td>${esc(r.mode)}</td>
            <td class="r">${r.ccy === 'TWD' ? '' : esc(r.ccy) + ' '}${fmt2(r.per)}</td><td class="r">${r.ccy === 'TWD' ? '' : esc(r.ccy) + ' '}${fmt2(r.year)}</td><td>${r.mode === '月繳' ? '每月' : r.months.map((m) => m + '月').join('、') || '—'}</td><td>${r.end || '—'}</td></tr>`).join('')}
          </tbody></table>
          ${p.client ? `<div class="fpp-sync"><label class="fo-chk"><input type="checkbox" data-psync="${esc(p.client)}" ${sync[p.client] ? 'checked' : ''}>把這些保費寫進 ${esc(p.name)} 的資產負債收支日曆</label>
            ${synced.length ? `<small>目前已寫入 ${synced.length} 筆</small>` : ''}${manual.length ? `<small class="warn">${esc(p.name)} 已有 ${manual.length} 筆手動輸入的保費（${esc(manual.map((s) => s.note || '保費').join('、'))}），勾選前請確認不會重複計算</small>` : ''}</div>`
            : '<div class="fpp-sync"><small>繳費人不是客戶，無法寫入資產負債。</small></div>'}
        </details>`; }).join('')}</div>
      <div class="fpp-cal"><b>每月繳費日曆</b><small>依生效月份推算，實際扣款日以保險公司通知為準；美元另列</small>
        <div class="fpp-bars">${cal.map((c, i) => `<div class="fpp-bar"><i style="height:${Math.round((c.TWD / maxT) * 100)}%"></i><span>${i + 1}月</span><em>${c.TWD ? fmt(c.TWD) : '—'}</em>${c.USD ? `<em class="usd">US$${fmt2(c.USD)}</em>` : ''}</div>`).join('')}</div></div>
      ${P.skipped.length ? `<details class="fpp-skip"><summary>未列入的保單 ${P.skipped.length} 張</summary><ul>${P.skipped.map((x) => `<li>${esc(x.insured)}・${esc(x.no)} ${esc(x.name)}：${esc(x.why)}</li>`).join('')}</ul></details>` : ''}
      ${P.missing.length ? `<p class="fp-hint">${esc(P.missing.map((p) => p.name).join('、'))} 是其他業務員的客戶，這裡看不到他的保單。</p>` : ''}`;
  }

  // 勾選 → 在繳費人的收支日曆建立保費排程（meta.src = family_premium）；取消 → 移除這些排程
  async function setPremSync(clientId, on) {
    const p = PREM && PREM.payers.find((x) => x.client === clientId);
    if (!p) return;
    const del = await sb.from('fin_cash_schedules').delete().eq('client_id', clientId).eq('kind', 'premium').contains('meta', { src: 'family_premium' });
    if (del.error) throw del.error;
    if (on) {
      const rows = p.rows.filter((r) => r.eff).map((r) => {
        // 起始日：下一次應繳日（以生效日為基準往後推）
        let next = r.eff; const t = todayIso(), step = FREQ[r.mode][2];
        let guard = 0; while (next < t && guard++ < 1200) { const d = new Date(next + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + step); next = d.toISOString().slice(0, 10); }
        const row = { client_id: clientId, kind: 'premium', direction: 'out', amount: r.per, currency: r.ccy, start_date: next, frequency: r.freq, end_date: r.end || null, basis: 'contract',
          note: `${r.company.replace('人壽', '')} ${r.no} ${r.name}${r.insuredId !== p.id ? `（被保人 ${r.insured}）` : ''}`, meta: { src: 'family_premium', policy_no: r.no, insured: r.insured, family_id: FID } };
        return row;
      });
      if (rows.length) { const ins = await sb.from('fin_cash_schedules').insert(rows); if (ins.error) throw ins.error; }
    }
    D.premSync = D.premSync || {};
    if (on) D.premSync[clientId] = true; else delete D.premSync[clientId];
    save();
    PREM = null; render();
  }

  function bindPrem() {
    const b = $('fp-body');
    if (!b) return;
    b.addEventListener('change', (e) => {
      const el = e.target.closest('[data-psync]');
      if (!el) return;
      const name = (PREM.payers.find((x) => x.client === el.dataset.psync) || {}).name || '';
      const ok = el.checked ? confirm(`把 ${name} 繳的保費寫進他的資產負債收支日曆？`) : confirm(`移除系統替 ${name} 寫入的保費排程？（手動輸入的不會動）`);
      if (!ok) { el.checked = !el.checked; return; }
      el.disabled = true;
      setPremSync(el.dataset.psync, el.checked).catch((err) => { alert('寫入失敗：' + (err.message || err)); el.checked = !el.checked; el.disabled = false; });
    });
  }

  document.addEventListener('DOMContentLoaded', bind);
  document.addEventListener('DOMContentLoaded', bindPrem);
  window.FoPlan = { show, _buildPrem: buildPrem, _setPeople: (p) => { PEOPLE = p; } };
})();
