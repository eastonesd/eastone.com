// ============================================================
// 產險案件追蹤（115/12/11）：每件一張卡、每張卡一條步驟線
// 資料表 pc_cases（owner 自動帶入，RLS：只看得到自己的；助理用 app_uid() 等同本人）
// data：{type, client, subject, plate, insurer, expiry, start, old_c_no, old_v_no, combo, new_no, new_c_no, new_v_no,
//        comm_date, comm_manual, src_policy:{id, owner}, source, done:{步驟序號:'YYYY-MM-DD'}, notes:[{at,text}], closed}
// 續保件：填車牌 → 從自己與陳思穎的產險保單找最近一張，帶入車輛、舊保單號、到期日（新保期 = 舊單到期日起算）
// 預計佣金發放日：出單日（還沒出單用今天）1～15 號 → 當月最後一天；16 號以後 → 次月最後一天
// ============================================================
(function () {
  const STEPS = {
    new: ['收件', '報價', '客戶確認', '出單', '收費', '送件受理'],
    renew: ['通知', '詢問意願', '報價', '客戶確認', '出單', '收費', '送件受理'],
    endorse: ['收件', '準備文件', '客戶簽名', '送件受理'],
    // 壽險（主人 115/12/12：案件改成「案件管理」，產壽一起管）
    life: ['預約面談', '需求分析', '建議書', '客戶確認', '送件受理', '核保（照會）', '發單', '保單簽收'],
    life_svc: ['收件', '準備文件', '客戶簽名', '送件受理'],
    claim: ['收件', '準備文件', '客戶簽名', '送件受理'],
    travel: ['收資料', '報價', '客戶確認', '出單', '收費'],   // 旅平險（115/12/12）
  };
  // 保單號碼裡的英文一律大寫（主人 115/12/12）：案件與保單表單的保單號欄位，打字當下就轉大寫
  const PNO = '#f_compulsory_no, #f_voluntary_no, .p-policy-no, [name=old_c_no], [name=old_v_no], [name=new_no], [name=new_c_no], [name=new_v_no]';
  document.addEventListener('focusin', (ev) => { if (ev.target.matches && ev.target.matches(PNO)) { ev.target.setAttribute('autocapitalize', 'characters'); ev.target.setAttribute('autocorrect', 'off'); ev.target.spellcheck = false; } });
  document.addEventListener('input', (ev) => {
    const t = ev.target; if (!t.matches || !t.matches(PNO)) return;
    const up = t.value.toUpperCase(); if (up === t.value) return;
    const p = t.selectionStart; t.value = up; try { t.setSelectionRange(p, p); } catch { /* 略過 */ }
  }, true);
  const LIFE = ['life', 'life_svc', 'claim'], isLife = (t) => LIFE.includes(t), isPC = (t) => t === 'new' || t === 'renew', isTravel = (t) => t === 'travel', hasIssue = (t) => isPC(t) || t === 'travel';
  const LIFE_INSURERS = ['全球人壽', '台灣人壽', '富邦人壽', '國泰人壽', '新光人壽', '南山人壽', '遠雄人壽', '三商美邦人壽', '安聯人壽', '元大人壽', '中國人壽', '宏泰人壽', '第一金人壽', '保誠人壽', '友邦人壽', '其他'];
  const ISSUE_STEP = { new: 3, renew: 4, travel: 3 };          // 「出單」是第幾步（佣金日由它起算）
  const TYPE = { new: '新件', renew: '續保', endorse: '批改／退保', life: '壽險新契約', life_svc: '壽險保全', claim: '理賠', travel: '旅平險' };
  const INSURERS = ['富邦產', '華南產', '兆豐產', '第一產', '國泰產', '新光產', '明台產', '泰安產', '和泰產', '旺旺友聯產', '新安東京海上產', '台灣產', '南山產', '中信產', '其他'];
  const TPBU = '74981ebf-fb96-4553-b2fc-b8b20119ae81'; // 陳思穎
  const e = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => ymd(new Date());
  const roc = (s) => { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${y - 1911}.${m}.${d}`; };
  const rocS = (s) => { if (!s) return ''; const [, m, d] = String(s).slice(0, 10).split('-'); return `${Number(m)}.${Number(d)}`; };
  const daysAgo = (iso) => Math.floor((Date.now() - new Date(iso)) / 864e5);
  const agoTxt = (n) => (n <= 0 ? '今天' : n === 1 ? '昨天' : `${n} 天前`);
  const fmtCard = (n) => String(n || '').replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
  // 本次投保範圍：both 強制＋任意（可二合一）／c 只有強制險／v 只有任意險 → 出單時必填的新保單號欄位
  const needFields = (d) => (d.type === 'travel' ? ['new_no'] : d.scope === 'c' ? ['new_c_no'] : d.scope === 'v' ? ['new_v_no'] : d.combo ? ['new_no'] : ['new_c_no', 'new_v_no']);
  const FIELD_NAME = { new_no: '保單號（二合一／旅平險）', new_c_no: '新強制險保單號', new_v_no: '新任意險保單號' };
  const cleanSubj = (t) => String(t || '').replace(/\b(?:[A-Z]{2}|\d{2})\d{6}/g, '').replace(/\s{2,}/g, ' ').trim();
  // 續保確認簡訊公版（主人 115/12/11 定稿）：稱呼用被保險人名字後兩個字（兩個字的名字就用全名）
  const callName = (n) => { const t = String(n || '').trim(); return t.length > 2 ? t.slice(-2) : t; };
  const renewSms = (d) => `${callName(d.client)}您好，我是東逵。您的車險 ${roc(d.expiry).replace(/\./g, '/') || '（到期日）'} 到期，請問要照原方案續保嗎？有要調整保障或資料有變動都可以跟我說，回覆「續保」我就幫您處理報價。謝謝！`;
  const normPlate = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  function commDate(base) {                          // 15 號（含）以前 → 當月底；以後 → 次月底
    const [y, m, d] = String(base || today()).slice(0, 10).split('-').map(Number);
    return ymd(new Date(y, m - 1 + (d <= 15 ? 1 : 2), 0));
  }

  let rows = [], filter = 'all', showClosed = false, cur = null;
  const wrap = () => document.getElementById('casesWrap');

  function info(r) {
    const steps = STEPS[r.data.type] || STEPS.new, done = r.data.done || {};
    const idx = steps.findIndex((_, i) => !done[i]);
    const idle = daysAgo(r.updated_at);
    const closed = !!r.data.closed || idx === -1;
    const stuck = !closed && idle >= 3;
    return { steps, done, idx, next: idx === -1 ? '' : steps[idx], idle, closed, stuck };
  }
  // 佣金日：手動改過就用手動的；否則跟著出單日（還沒出單就用今天預估）
  function autoComm(d) {
    if (d.comm_manual || !isPC(d.type)) return d.comm_date || '';
    const k = ISSUE_STEP[d.type]; return commDate((d.done || {})[k] || today());
  }

  async function load() {
    const { data, error } = await sb.from('pc_cases').select('id,data,updated_at,created_at').order('updated_at', { ascending: false });
    sbThrow(error, '讀取產險案件');
    rows = data || [];
    if (!window.COMM_TABLE) {                    // 佣金表存在資料庫（不放公開網站），只有登入的本人讀得到
      const { data: t } = await sb.from('pc_comm_table').select('data').maybeSingle();
      if (t) window.COMM_TABLE = t.data;
    }
  }
  async function save(r) {
    const { data, error } = await sb.from('pc_cases').update({ data: r.data }).eq('id', r.id).select('id,data,updated_at,created_at').single();
    sbThrow(error, '儲存案件');
    Object.assign(r, data);
  }

  // 用車牌找要續保的那張保單：自己的 + 陳思穎的（主管權限讀），取到期日最晚的一張
  let pcCache = null;
  async function findByPlate(plate) {
    const key = normPlate(plate); if (!key) return null;
    if (!pcCache) {
      const mine = (await dbGetAll().catch(() => [])).map((p) => ({ p, owner: 'me' }));
      let hers = [];
      try {
        const { data, error } = await sb.rpc('team_policies', { p_owner: TPBU });
        if (!error) { hers = (data || []).map((x) => ({ p: { ...x.data, id: Number(x.id) }, owner: TPBU })); sb.rpc('team_policies_log', { p_owner: TPBU }).then(() => {}, () => {}); }
      } catch { /* 沒有主管權限就只找自己的 */ }
      pcCache = [...mine, ...hers];
    }
    const end = (p) => [p.policy_end_date, p.compulsory_end_date, p.voluntary_end_date].filter(Boolean).sort().pop() || '';
    const hits = pcCache.filter((x) => x.p.category !== 'personal' && normPlate(x.p.plate_number) === key);
    hits.sort((a, b) => end(b.p).localeCompare(end(a.p)));
    return hits[0] ? { ...hits[0], end: end(hits[0].p) } : null;
  }

  function bar(i) {
    return `<div class="cs-bar">${i.steps.map((_, k) => `<i class="${i.done[k] ? 'on' : k === i.idx ? 'cur' : ''}"></i>`).join('')}</div>`;
  }

  function renderList() {
    const live = rows.map((r) => ({ r, i: info(r) }));
    const open = live.filter((x) => !x.i.closed);
    const nStuck = open.filter((x) => x.i.stuck).length;
    const ym = today().slice(0, 7);
    const mon = live.filter((x) => String(autoComm(x.r.data)).startsWith(ym));
    const nComm = mon.length, sumBy = (life) => mon.filter((x) => isLife(x.r.data.type) === life).reduce((a, x) => { const c = commission(x.r.data); return a + (c && !c.na ? c.net : 0); }, 0);
    const sumPC = sumBy(false), sumLife = sumBy(true), sumComm = sumPC + sumLife;
    // 結案了但新保單號還沒填的，留在進行中清單提醒補單號
    const needNo = (r) => hasIssue(r.data.type) && needFields(r.data).some((k) => !r.data[k]);
    live.forEach((x) => { x.i.missing = x.i.closed && needNo(x.r); });
    const list = live.filter((x) => (showClosed ? x.i.closed && !x.i.missing : (!x.i.closed || x.i.missing)) && (filter === 'all' || x.r.data.type === filter));
    list.sort((a, b) => (b.i.stuck - a.i.stuck) || new Date(b.r.updated_at) - new Date(a.r.updated_at));
    wrap().innerHTML = `<div class="card cs-card">
      <div class="cs-top"><div class="step-title">案件管理</div><button type="button" class="btn btn-secondary" id="csTable">佣金表</button><button type="button" class="btn btn-primary" id="csNew">＋ 開案</button></div>
      <div class="cs-kpi"><div><b>${open.length}</b><span>進行中</span></div><div class="stk"><b>${nStuck}</b><span>卡住 3 天以上</span></div><div class="due"><b>${money(sumComm)}</b><span>本月入佣 ${nComm} 件${sumLife ? `・產 ${money(sumPC)}／壽 ${money(sumLife)}` : ''}</span></div></div>
      <div class="cs-filter">${[['all', '全部'], ['new', '新件'], ['renew', '續保'], ['endorse', '批改／退保'], ['life', '壽險新契約'], ['life_svc', '保全'], ['claim', '理賠']].map(([k, t]) => `<button type="button" data-f="${k}" class="${filter === k ? 'on' : ''}">${t}</button>`).join('')}
        <button type="button" class="cs-closed${showClosed ? ' on' : ''}" id="csClosed">${showClosed ? '‹ 進行中' : '已結案 ›'}</button></div>
      <div class="cs-list">${list.length ? list.map(({ r, i }) => { const cd = autoComm(r.data); return `<button type="button" class="cs-item${i.stuck ? ' stuck' : ''}" data-id="${r.id}">
        <div class="cs-h"><b>${e(r.data.client || '（未填客戶）')}</b><small>${e(cleanSubj(r.data.subject))}</small><span class="cs-type t-${e(r.data.type)}">${TYPE[r.data.type] || ''}</span></div>
        ${bar(i)}
        <div class="cs-n">${i.missing ? '<span>已送件・<b>待補新保單號</b></span>' : i.closed ? '<span>已結案</span>' : `<span>下一步：<b>${e(i.next)}</b></span>`}<em class="${i.stuck || cardWarn(r.data) ? 'red' : ''}">${i.stuck ? `卡 ${i.idle} 天` : cardWarn(r.data) ? '💳 要換卡' : ''}</em></div>
        <div class="cs-m">${[r.data.source === 'tpbu' ? '思穎掛件' : '我自己開', r.data.insurer, r.data.start ? `起保 ${roc(r.data.start)}` : '', cd ? `入佣 ${roc(cd)}${(() => { const c = commission(r.data); return c && !c.na ? ` ${money(c.net)}` : ''; })()}` : '', `${agoTxt(i.idle)}更新`].filter(Boolean).map(e).join('・')}</div></button>`; }).join('')
        : `<p class="cs-none">${showClosed ? '還沒有結案的案件。' : '目前沒有進行中的案件，按「＋ 開案」新增。'}</p>`}</div>
      ${list.length && !showClosed ? '<p class="cs-hint">卡住 3 天以上的排最上面</p>' : ''}</div>`;
    wrap().querySelector('#csNew').onclick = () => renderForm();
    wrap().querySelector('#csTable').onclick = () => renderTable();
    wrap().querySelector('#csClosed').onclick = () => { showClosed = !showClosed; renderList(); };
    wrap().querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { filter = b.dataset.f; renderList(); });
    wrap().querySelectorAll('.cs-item').forEach((b) => b.onclick = () => renderDetail(rows.find((r) => String(r.id) === b.dataset.id)));
  }

  function renderTable() {
    const T = window.COMM_TABLE;
    if (!T) { alert('佣金表讀不到，請重新整理再試。'); return; }
    wrap().innerHTML = `<div class="card cs-card"><button type="button" class="btn btn-ghost" id="csBack">‹ 案件清單</button>
      <div class="step-title">${e(T.source)}</div><p class="cs-tip">最後更新 ${e(T.updated)}・${e(T.note)}。案件的佣金試算就是用這張表，實拿再打八折。</p>
      <div class="cs-tbl"><table><thead><tr><th>險種</th><th></th>${T.cols.map((c) => `<th>${e(c)}</th>`).join('')}</tr></thead>
      <tbody>${T.rows.map((r) => `<tr><th>${e(r.name)}</th><td>${e(r.term)}</td>${r.v.map((v) => `<td>${e(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
    wrap().querySelector('#csBack').onclick = () => renderList();
  }

  function renderForm(r) {
    const d = r ? { ...r.data } : { type: 'renew', source: 'tpbu', insurer: '富邦產', combo: true };
    const LIST = isLife(d.type) ? LIFE_INSURERS : INSURERS, inSel = LIST.includes(d.insurer) ? d.insurer : (d.insurer ? '其他' : LIST[0]);
    wrap().innerHTML = `<div class="card cs-card"><button type="button" class="btn btn-ghost" id="csBack">‹ ${r ? '回案件' : '案件清單'}</button>
      <div class="step-title">${r ? '修改案件' : '開新案件'}</div>
      <form class="cs-form" id="csForm" novalidate>
        <label>類型<select name="type" ${r ? 'disabled' : ''}>${Object.entries(TYPE).map(([k, t]) => `<option value="${k}"${d.type === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>案件來源<select name="source"><option value="tpbu"${d.source === 'tpbu' ? ' selected' : ''}>陳思穎掛件</option><option value="me"${d.source === 'me' ? ' selected' : ''}>我自己開</option></select></label>
        <div class="cs-plate" data-for="renew"><label>車牌<span class="cs-inline"><input name="plate" type="email" inputmode="email" lang="en" value="${e(d.plate)}" placeholder="例：ABC-1234" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" style="text-transform:uppercase"><button type="button" class="btn btn-secondary" id="csFind">帶入舊保單</button></span></label>
          <p class="cs-found" id="csFound">${d.src_policy ? `已連結舊保單（${d.src_policy.owner === 'me' ? '我的' : '陳思穎的'}保單資料）` : '填車牌後按「帶入舊保單」，會從您和陳思穎的產險保單找出這台車。'}</p></div>
        <label>客戶<input name="client" required value="${e(d.client)}" placeholder="被保人姓名"></label>
        <label>標的<input name="subject" value="${e(d.subject)}" placeholder="車牌＋車型、住宅火險、壽險商品…"></label>
        <label>保險公司<select name="insurer_sel">${(isLife(d.type) ? LIFE_INSURERS : INSURERS).map((x) => `<option${x === inSel ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
        <label class="cs-other"${inSel === '其他' ? '' : ' hidden'}>其他保險公司<input name="insurer_other" value="${e(inSel === '其他' ? d.insurer : '')}"></label>
        <fieldset class="cs-fs" data-for="renew"><legend>舊保單</legend>
          <label>強制險保單號<input name="old_c_no" value="${e(d.old_c_no)}"></label>
          <label>任意險保單號<input name="old_v_no" value="${e(d.old_v_no)}"></label>
          <label>舊單到期日<input type="date" name="expiry" value="${e(d.expiry)}"></label></fieldset>
        <fieldset class="cs-fs" data-for="new renew"><legend>新保單</legend>
          <label>本次投保<select name="scope"><option value="both"${(d.scope || 'both') === 'both' ? ' selected' : ''}>強制險＋任意險</option><option value="c"${d.scope === 'c' ? ' selected' : ''}>只有強制險</option><option value="v"${d.scope === 'v' ? ' selected' : ''}>只有任意險</option></select></label>
          <label class="cs-chk cs-both"><input type="checkbox" name="combo"${d.combo ? ' checked' : ''}> 強制險＋任意險同一張（二合一）</label>
          <label class="cs-combo">新保單號<input name="new_no" value="${e(d.new_no)}" placeholder="出單時填"></label>
          <label class="cs-split">新強制險保單號<input name="new_c_no" value="${e(d.new_c_no)}" placeholder="出單時填"></label>
          <label class="cs-split">新任意險保單號<input name="new_v_no" value="${e(d.new_v_no)}" placeholder="出單時填"></label>
          <label>保期起算日<input type="date" name="start" value="${e(d.start)}"></label>
          <label>強制險起保日<input type="date" name="start_c" value="${e(d.start_c || '')}"><small class="cs-tip">強制險跟任意險起保日不同時才填（同一張單號也可能不同天），一樣就留空。</small></label>
          <label>預計佣金發放日<input type="date" name="comm_date" value="${e(d.comm_manual ? d.comm_date : autoComm(d))}"><small class="cs-tip">出單日 15 號（含）以前 → 當月底；16 號以後 → 次月底。自動算，要改可以直接改。</small></label></fieldset>
        <fieldset class="cs-fs" data-for="travel"><legend>旅平險</legend>
          <label>國內／國外<select name="trip"><option value="dom"${d.trip !== 'intl' ? ' selected' : ''}>國內</option><option value="intl"${d.trip === 'intl' ? ' selected' : ''}>國外</option></select></label>
          <label>掛在誰名下<select name="filed_under"><option value="me"${d.filed_under !== 'tpbu' ? ' selected' : ''}>我自己</option><option value="tpbu"${d.filed_under === 'tpbu' ? ' selected' : ''}>陳思穎（佣金算我的）</option></select></label>
          <label>保單號<input name="t_no" value="${e(d.new_no)}" placeholder="出單時填"></label>
          <label>保期起<input type="date" name="t_from" value="${e(d.start)}"></label>
          <label>保期迄<input type="date" name="t_to" value="${e(d.t_end)}"></label>
          <label class="cs-intl">旅遊國家<input name="countries" value="${e(d.countries)}" placeholder="例：日本、韓國"></label>
          <div class="cs-intl cs-flight"><b>去程航班</b>
            <label>航班代號<span class="cs-inline"><input name="fo_no" value="${e((d.flights || {}).out?.no)}" placeholder="例：BR198" autocapitalize="characters"><button type="button" class="btn btn-secondary cs-fl" data-leg="fo">查航班</button></span></label>
            <label>日期<input type="date" name="fo_date" value="${e((d.flights || {}).out?.date)}"></label>
            <label>起飛時間<input type="time" name="fo_time" value="${e((d.flights || {}).out?.time)}"></label>
            <label>起飛機場<input name="fo_ap" value="${e((d.flights || {}).out?.ap)}" placeholder="例：TPE 桃園"></label></div>
          <div class="cs-intl cs-flight"><b>回程航班</b>
            <label>航班代號<span class="cs-inline"><input name="fb_no" value="${e((d.flights || {}).back?.no)}" placeholder="例：BR197" autocapitalize="characters"><button type="button" class="btn btn-secondary cs-fl" data-leg="fb">查航班</button></span></label>
            <label>日期<input type="date" name="fb_date" value="${e((d.flights || {}).back?.date)}"></label>
            <label>起飛時間<input type="time" name="fb_time" value="${e((d.flights || {}).back?.time)}"></label>
            <label>起飛機場<input name="fb_ap" value="${e((d.flights || {}).back?.ap)}" placeholder="例：NRT 成田"></label></div>
          <p class="cs-found" id="csFl"></p>
          <div class="cs-one"><b>加一個人（客戶傳來的資料直接貼）</b>
            <textarea id="csOneTxt" rows="2" placeholder="例：王小明 A123456789 0900203 0912345678 abc@gmail.com 106台北市大安區… 護照號碼 護照效期 英文名，順序不拘"></textarea>
            <small class="cs-tip">貼上後系統自動分辨：身分證、生日、電話、信箱、地址、護照號碼、護照效期、英文名。讀錯的直接在下面格子改。</small>
            <div class="cs-onegrid">
              <label>姓名<input id="p1_name"></label><label>身分證字號<input id="p1_id" autocapitalize="characters"></label>
              <label>生日（民國，例 0900203）<input id="p1_bday" inputmode="numeric"></label><label>電話<input id="p1_phone" inputmode="tel"></label>
              <label>電子信箱<input id="p1_email" type="email"></label><label class="cs-wide">地址<input id="p1_addr"></label>
              <label class="cs-intl">護照英文名（例 HU, YU-HSUAN）<input id="p1_pp_name" autocapitalize="characters"></label><label class="cs-intl">護照號碼<input id="p1_pp_no" inputmode="numeric"></label>
              <label class="cs-intl">護照到期日<input id="p1_pp_exp" type="date"></label></div>
            <p class="cs-found" id="csOneMsg"></p>
            <button type="button" class="btn btn-secondary" id="csOneAdd">加入名單</button>
            <details class="cs-pp"><summary>怎麼讀護照（客戶拍護照資料頁給你時）</summary>
              <ol><li><b>護照號碼</b>：右上角「護照號碼 Passport No.」，台灣護照是 9 碼數字。</li>
              <li><b>英文名</b>：「姓名 Name」那行，照抄大寫，姓在前、逗號、再名字，例 <code>HU, YU-HSUAN</code>。</li>
              <li><b>身分證字號</b>：「身分證統一編號 Personal Id. No.」。</li>
              <li><b>生日</b>：「出生日期 Date of birth」，例 03 FEB 2001 → 民國 0900203。</li>
              <li><b>到期日</b>：「效期截止日期 Date of expiry」。出國回程日起最好還有 6 個月以上，不夠就提醒客戶換護照。</li>
              <li>最下面兩行 <code>&lt;&lt;&lt;</code> 亂碼是機器讀的，不用抄。</li></ol></details></div>
          <label>被保險人名單<textarea name="roster" rows="5" placeholder="多人時從 Excel 直接複製貼上，一人一列：姓名、身分證字號、地址、電話、電子信箱（國外再加：護照英文名、護照號碼、護照到期日、生日）"></textarea>
            <small class="cs-tip" id="csRoster">${(d.insured || []).length ? `目前 ${d.insured.length} 人（主被保人 ${e(d.insured[0].name)}）。貼新名單會整份換掉；用上面「加一個人」則是加在後面。` : '還沒有名單。'}</small></label>
        </fieldset>
        <fieldset class="cs-fs" data-for="life travel"><legend>佣金（自己填）</legend>
          <label>保費（壽險填年繳）<input name="l_prem" inputmode="numeric" value="${e(d.l_prem || '')}" placeholder="例：36000"></label>
          <label>佣金率（%）<input name="l_rate" inputmode="decimal" value="${e(d.l_rate || '')}" placeholder="例：35"></label>
          <label>預計佣金發放日<input type="date" name="l_comm" value="${e(isLife(d.type) || isTravel(d.type) ? d.comm_date || '' : '')}"></label>
          <p class="cs-found" id="csLComm"></p></fieldset>
        <fieldset class="cs-fs" data-for="new renew"><legend>佣金計算</legend>
          <label>車種<select name="veh">${Object.entries(VEH).map(([k, t]) => `<option value="${k}"${(d.veh || 'car') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>強制險年期<select name="c_years">${[1, 2, 3].map((y) => `<option value="${y}"${Number(d.c_years || 1) === y ? ' selected' : ''}>${y} 年</option>`).join('')}</select></label>
          <label>任意險保費（總額）<input name="v_prem" inputmode="numeric" value="${e(d.v_prem || '')}" placeholder="只保強制險就留空"></label>
          <label>其中颱風洪水險保費<input name="ty_prem" inputmode="numeric" value="${e(d.ty_prem || '')}" placeholder="沒有就留空"></label>
          <p class="cs-found" id="csComm"></p></fieldset>
        <fieldset class="cs-fs" data-for="new renew travel"><legend>信用卡（繳保費用）</legend>
          <label>持卡人<input name="card_holder" value="${e(d.card_holder)}" autocomplete="off"></label>
          <label>發卡銀行<input name="card_bank" value="${e(d.card_bank)}" autocomplete="off"></label>
          <label>卡號<input name="card_no" value="${e(fmtCard(d.card_no))}" inputmode="numeric" autocomplete="off" placeholder="${d.card_last4 && !d.card_no ? `已清除，末四碼 ${e(d.card_last4)}` : '0000 0000 0000 0000'}"></label>
          <label>有效期限<input name="card_exp" value="${e(d.card_exp)}" inputmode="numeric" autocomplete="off" placeholder="MM/YY"></label>
          <small class="cs-tip">不用填背面三碼。卡號會留著，明年續保沿用；卡在續保前到期會提醒換卡。</small></fieldset>
        <div class="cs-act">${r ? '<button type="button" class="btn btn-secondary" id="csDel">刪除案件</button>' : ''}<button type="submit" class="btn btn-primary">${r ? '儲存' : '開案'}</button></div>
      </form></div>`;
    const F = wrap().querySelector('#csForm'), $f = (n) => F.elements[n];
    const sync = () => {
      const t = $f('type').value;
      F.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(t); });
      const sc = $f('scope').value, c = sc === 'both' && $f('combo').checked;
      F.querySelector('.cs-both').hidden = sc !== 'both';
      F.querySelectorAll('.cs-combo').forEach((el) => { el.hidden = !c; });
      F.querySelectorAll('.cs-split').forEach((el) => { el.hidden = c || (sc === 'c' && el.querySelector('[name=new_v_no]')) || (sc === 'v' && el.querySelector('[name=new_c_no]')); });
      F.querySelectorAll('.cs-intl').forEach((el) => { el.hidden = t !== 'travel' || $f('trip').value !== 'intl'; });
      const want = isLife(t) ? LIFE_INSURERS : INSURERS, sel = $f('insurer_sel');
      if (sel.options[0] && sel.options[0].value !== want[0]) sel.innerHTML = want.map((x) => `<option>${x}</option>`).join('');
      F.querySelector('.cs-other').hidden = $f('insurer_sel').value !== '其他';
    };
    const preview = () => {
      const g = (n) => (F.elements[n] ? F.elements[n].value : '');
      const ins = g('insurer_sel') === '其他' ? g('insurer_other') : g('insurer_sel');
      const c = commission({ type: g('type'), insurer: ins, scope: g('scope'), combo: F.elements.combo.checked && g('scope') === 'both', new_no: g('new_no'), new_c_no: g('new_c_no'), new_v_no: g('new_v_no'), veh: g('veh'), c_years: g('c_years'), v_prem: g('v_prem').replace(/\D/g, ''), ty_prem: g('ty_prem').replace(/\D/g, '') });
      const out = wrap().querySelector('#csComm'); if (!out) return;
      out.textContent = !c ? '' : c.na ? '這家保險公司不在佣金表上，算不出來。' : `預估實拿 ${money(c.net)}（強制 ${money(c.c)}${c.xt ? '・行投' : ''}＋任意 ${money(c.v)}，打八折）${c.needV ? '　※ 任意險保費還沒填' : ''}${c.noC ? '　※ 這家這種車的強制險表上沒有佣金' : ''}`;
    };
    const lprev = () => { const o = wrap().querySelector('#csLComm'); if (!o) return; const p = Number((F.elements.l_prem.value || '').replace(/\D/g, '')), rt = Number(F.elements.l_rate.value); o.textContent = p && rt ? `預估佣金 ${money(p * rt / 100)}` : ''; };
    F.addEventListener('input', lprev); lprev();
    F.addEventListener('input', preview); F.addEventListener('change', preview);
    sync(); preview();
    ['type', 'combo', 'insurer_sel', 'scope', 'trip'].forEach((n) => $f(n).addEventListener('change', sync));
    // 車牌：手機用 email 鍵盤（會直接跳英文輸入法），打進來一律轉大寫、只留英數和 -
    $f('plate').addEventListener('input', (ev) => { const v = ev.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''); if (v !== ev.target.value) ev.target.value = v; });
    $f('card_no').addEventListener('input', (ev) => { ev.target.value = fmtCard(ev.target.value).slice(0, 23); });
    $f('card_exp').addEventListener('input', (ev) => { const v = ev.target.value.replace(/\D/g, '').slice(0, 4); ev.target.value = v.length > 2 ? `${v.slice(0, 2)}/${v.slice(2)}` : v; });
    let commTouched = !!d.comm_manual;
    $f('comm_date').addEventListener('input', () => { commTouched = true; });
    $f('expiry').addEventListener('change', () => { if (!$f('start').value || $f('start').dataset.auto) { $f('start').value = $f('expiry').value; $f('start').dataset.auto = '1'; } });
    let link = d.src_policy || null;
    wrap().querySelector('#csFind').onclick = async () => {
      const out = wrap().querySelector('#csFound'); out.textContent = '尋找中…';
      const hit = await findByPlate($f('plate').value).catch(() => null);
      if (!hit) { out.textContent = '找不到這個車牌的產險保單，可以直接手動填。'; link = null; return; }
      const p = hit.p, co = p.compulsory_company || '';
      link = { id: p.id, owner: hit.owner };
      if (!$f('client').value) $f('client').value = p.insured_name || '';
      $f('plate').value = fmtPlate(p.plate_number);
      $f('subject').value = [fmtPlate(p.plate_number), p.brand_model].filter(Boolean).join(' ');
      $f('old_c_no').value = p.compulsory_policy_no || '';
      $f('old_v_no').value = p.voluntary_policy_no || '';
      $f('expiry').value = hit.end;
      $f('start').value = hit.end;                    // 續保：新保期接在舊單到期那天
      const ce = p.compulsory_end_date || '', ve = p.voluntary_end_date || '';
      if (ce && ve && ce !== ve) { $f('start').value = ve; $f('start_c').value = ce; $f('expiry').value = ce; }   // 強制、任意到期日不同：各自接
      $f('veh').value = vehOf(p.vehicle_type);
      if (p.has_voluntary !== false && p.has_voluntary !== 'false' && p.voluntary_premium) $f('v_prem').value = p.voluntary_premium;
      const ty = (p.voluntary_items || []).filter((x) => /颱風|洪水/.test(x.item || '')).reduce((a, x) => a + (Number(x.premium) || 0), 0);
      $f('ty_prem').value = ty || '';
      preview();
      const match = INSURERS.find((x) => co && co.includes(x.replace('產', '')));
      if (match) $f('insurer_sel').value = match;
      sync();
      out.textContent = `已帶入${hit.owner === 'me' ? '您的' : '陳思穎的'}保單：${p.insured_name || ''} ${fmtPlate(p.plate_number)}，舊單到期 ${roc(hit.end)}`;
    };
    wrap().querySelector('#csBack').onclick = () => (r ? renderDetail(r) : renderList());
    // 名單：從 Excel 複製貼上（Tab 分隔），一人一列；第一列如果是標題就跳過
    const parseRoster = (txt) => String(txt || '').split(/\r?\n/).map((l) => l.split('\t').map((x) => x.trim())).filter((c) => c[0] && !/姓名|name/i.test(c[0]))
      .map((c) => ({ name: c[0], id: (c[1] || '').toUpperCase(), addr: c[2] || '', phone: c[3] || '', email: c[4] || '', pp_name: (c[5] || '').toUpperCase(), pp_no: (c[6] || '').toUpperCase(), pp_exp: c[7] || '', bday: c[8] || '' }));
    $f('roster').addEventListener('input', () => { const L = parseRoster($f('roster').value); wrap().querySelector('#csRoster').textContent = L.length ? `讀到 ${L.length} 人，主被保人 ${L[0].name}${L.some((x) => x.id && window.IdCheck && !IdCheck.check(x.id).ok) ? '・⚠ 有身分證字號檢核不過，存檔後在名單裡會標出來' : ''}` : '貼上名單後會顯示讀到幾人。'; });
    // 加一個人：一串資料自動分辨欄位（115/12/12）
    let people = r ? [...(r.data.insured || [])] : [], peopleTouched = false;
    const adDate = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const toRoc7 = (y, m, d) => `${String(y - 1911).padStart(3, '0')}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`;
    const parseOne = (txt) => {
      const o = {}; let t = ' ' + String(txt || '').replace(/[，,、；;／/|\t]+(?=\s|$)/g, ' ') + ' ';
      const take = (re, fn) => { const m = t.match(re); if (m) { fn(m); t = t.replace(m[0], ' '); } };
      take(/\S+@\S+\.\S+/, (m) => (o.email = m[0].toLowerCase()));
      take(/\b(\d{8})\s*[-~～至]\s*(\d{8})\b/, (m) => { const b = m[2]; o.pp_exp = adDate(b.slice(0, 4), b.slice(4, 6), b.slice(6)); });
      take(/\b[A-Za-z][12895]\d{8}\b/, (m) => (o.id = m[0].toUpperCase()));
      take(/\b09\d{2}-?\d{3}-?\d{3}\b/, (m) => (o.phone = m[0].replace(/-/g, '')));
      take(/\b(19|20)(\d{2})(\d{2})(\d{2})\b/, (m) => (o.bday = toRoc7(Number(m[1] + m[2]), Number(m[3]), Number(m[4]))));
      take(/\b0?\d{2,3}[01]\d[0-3]\d\b(?=\s)/, (m) => { if (!o.bday && m[0].length === 7) o.bday = m[0]; else t += ' ' + m[0]; });
      take(/\b\d{9}\b/, (m) => (o.pp_no = m[0]));
      take(/\d{3,6}?[\u4e00-\u9fff]{1,6}[縣市][\u4e00-\u9fff0-9０-９\-之號樓巷弄段路街鄰里村F ]+/, (m) => (o.addr = m[0].trim()));
      take(/\b[A-Z]{2,}\s*,?\s+[A-Z][A-Z\-]+(?:\s+[A-Z][A-Z\-]+)*\b/, (m) => { const w = m[0].replace(/,/g, ' ').trim().split(/\s+/); o.pp_name = `${w[0]}, ${w.slice(1).join(' ')}`; });
      take(/[\u4e00-\u9fff]{2,4}/, (m) => (o.name = m[0]));
      return o;
    };
    const P1 = ['name', 'id', 'bday', 'phone', 'email', 'addr', 'pp_name', 'pp_no', 'pp_exp'];
    const one = wrap().querySelector('#csOneTxt'), oneMsg = wrap().querySelector('#csOneMsg');
    const peopleMsg = () => { wrap().querySelector('#csRoster').textContent = people.length ? `目前 ${people.length} 人（主被保人 ${people[0].name}）${peopleTouched ? '・還沒存檔' : ''}。` : '還沒有名單。'; };
    if (one) {
      one.addEventListener('input', () => {
        const o = parseOne(one.value);
        for (const k of P1) wrap().querySelector('#p1_' + k).value = o[k] || '';
        const got = P1.filter((k) => o[k]).length;
        oneMsg.textContent = one.value.trim() ? `讀到 ${got} 項${o.id && window.IdCheck && !IdCheck.check(o.id).ok ? '・⚠ 身分證字號檢核不過，請再確認' : ''}${o.pp_exp && $f('t_to').value && new Date(o.pp_exp) < new Date(new Date($f('t_to').value).getTime() + 182 * 864e5) ? '・⚠ 護照效期不到回程後 6 個月，提醒客戶' : ''}` : '';
      });
      wrap().querySelector('#csOneAdd').onclick = () => {
        const x = {}; for (const k of P1) x[k] = wrap().querySelector('#p1_' + k).value.trim();
        if (!x.name) { oneMsg.textContent = '至少要有姓名'; return; }
        x.id = x.id.toUpperCase(); x.pp_name = x.pp_name.toUpperCase(); x.pp_no = x.pp_no.toUpperCase();
        const i = people.findIndex((p) => (x.id && p.id === x.id) || (!p.id && p.name === x.name));
        if (i >= 0) people[i] = { ...people[i], ...Object.fromEntries(Object.entries(x).filter(([, v]) => v)) }; else people.push(x);
        peopleTouched = true; one.value = ''; for (const k of P1) wrap().querySelector('#p1_' + k).value = '';
        oneMsg.textContent = `已加入 ${x.name}，記得按儲存。`; peopleMsg();
        if (!$f('client').value.trim()) $f('client').value = x.name;
      };
    }
    // 查航班：打航班代號，帶出起飛時間和機場（AeroDataBox 免費方案）
    wrap().querySelectorAll('.cs-fl').forEach((b) => b.onclick = async () => {
      const leg = b.dataset.leg, no = $f(`${leg}_no`).value.trim().toUpperCase().replace(/\s/g, ''), out = wrap().querySelector('#csFl');
      if (!no) { out.textContent = '先填航班代號'; return; }
      out.textContent = '查詢中…';
      try {
        const { data: s } = await sb.auth.getSession();
        const r = await fetch(`${SUPABASE_URL}/functions/v1/flight-lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${s.session?.access_token || ''}` }, body: JSON.stringify({ flight: no, date: $f(`${leg}_date`).value || '' }) });
        const j = await r.json();
        if (j.error === 'no_key') { out.textContent = '航班速查還沒設定金鑰，先手動填。'; return; }
        if (j.error === 'quota') { out.textContent = '本月免費查詢額度用完了，先手動填。'; return; }
        if (!j.flight) { out.textContent = `查不到 ${no}，請確認代號、日期或手動填。`; return; }
        $f(`${leg}_no`).value = no; $f(`${leg}_time`).value = j.flight.dep_time || ''; $f(`${leg}_ap`).value = [j.flight.dep_iata, j.flight.dep_name].filter(Boolean).join(' ');
        out.textContent = `${no}：${j.flight.dep_iata || ''} ${j.flight.dep_time || ''} 起飛 → ${j.flight.arr_iata || ''} ${j.flight.arr_time || ''}${j.flight.days ? `（${j.flight.days}）` : ''}（資料來源 AeroDataBox）`;
      } catch { out.textContent = '查詢失敗，先手動填。'; }
    });
    F.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!F.elements.client.value.trim()) { F.elements.client.focus(); alert('請填客戶姓名'); return; }
      const f = Object.fromEntries(new FormData(F));
      const type = r ? r.data.type : f.type;
      const insurer = f.insurer_sel === '其他' ? (f.insurer_other || '其他') : f.insurer_sel;
      const patch = {
        type, source: f.source, client: f.client.trim(), subject: f.subject.trim(), insurer,
        plate: type === 'renew' ? f.plate || '' : '', src_policy: type === 'renew' ? link : null,
        old_c_no: f.old_c_no || '', old_v_no: f.old_v_no || '', expiry: f.expiry || '',
        veh: f.veh || 'car', c_years: Number(f.c_years) || 1, v_prem: (f.v_prem || '').replace(/\D/g, ''), ty_prem: (f.ty_prem || '').replace(/\D/g, ''),
        scope: f.scope || 'both', combo: f.scope === 'both' && !!f.combo, new_no: f.new_no || '', new_c_no: f.new_c_no || '', new_v_no: f.new_v_no || '',
        start: f.start || '', start_c: f.start_c && f.start_c !== f.start ? f.start_c : '', comm_manual: isLife(type) || type === 'travel' ? true : commTouched, comm_date: isLife(type) || type === 'travel' ? f.l_comm || '' : f.comm_date || '',
        l_prem: (f.l_prem || '').replace(/\D/g, ''), l_rate: (f.l_rate || '').replace(/[^\d.]/g, ''),
        ...(type === 'travel' ? { trip: f.trip, filed_under: f.filed_under, new_no: (f.t_no || '').toUpperCase(), start: f.t_from || '', t_end: f.t_to || '', countries: f.trip === 'intl' ? (f.countries || '').trim() : '',
          flights: f.trip === 'intl' ? { out: { no: (f.fo_no || '').toUpperCase(), date: f.fo_date || '', time: f.fo_time || '', ap: f.fo_ap || '' }, back: { no: (f.fb_no || '').toUpperCase(), date: f.fb_date || '', time: f.fb_time || '', ap: f.fb_ap || '' } } : null,
          ...(parseRoster(f.roster).length ? { insured: parseRoster(f.roster) } : peopleTouched ? { insured: people } : {}) } : {}),
        card_holder: (f.card_holder || '').trim(), card_bank: (f.card_bank || '').trim(), card_exp: f.card_exp || '',
        card_no: (f.card_no || '').replace(/\D/g, ''),
        card_last4: ((f.card_no || '').replace(/\D/g, '').slice(-4)) || (r ? r.data.card_last4 || '' : ''),
      };
      try {
        if (r) { Object.assign(r.data, patch); await save(r); renderDetail(r); }
        else {
          const data = { ...patch, done: {}, notes: [], closed: false };
          const { data: row, error } = await sb.from('pc_cases').insert({ data }).select('id,data,updated_at,created_at').single();
          sbThrow(error, '開案'); rows.unshift(row); renderDetail(row);
        }
      } catch (err) { alert(err.message || err); }
    };
    const del = wrap().querySelector('#csDel');
    if (del) del.onclick = async () => {
      if (!confirm(`確定刪除「${r.data.client}」這個案件？刪除後無法復原。`)) return;
      const { error } = await sb.from('pc_cases').delete().eq('id', r.id);
      if (error) return alert(error.message);
      rows = rows.filter((x) => x !== r); renderList();
    };
  }


  // ── 佣金（富邦，信安保經車險佣金率簡表 114.03.31 版）。保單號 115 開頭 = 行動投保（行投）欄；實拿先打八折（主人 115/12/11） ──
  const SHARE = 0.8;
  // 佣金率讀 comm-table.js（信安車險佣金率簡表，全部 15 欄）；保險公司名稱 → 表上的欄
  const COL = { '富邦產': '富邦', '華南產': '華南', '兆豐產': '兆豐', '第一產': '第一', '國泰產': '國泰', '新光產': '新光', '明台產': '明台', '泰安產': '泰安',
    '和泰產': '和泰', '旺旺友聯產': '旺旺友聯', '新安東京海上產': '新安東京', '台灣產': '台灣產物', '南山產': '南山', '中信產': '中信' };
  const VEH = { car: '汽車', moto: '機車', micro: '微型電動車' };
  const vehOf = (vt) => (/微型|電動自行/.test(vt || '') ? 'micro' : /普重|大重|輕|機車|重型/.test(vt || '') ? 'moto' : 'car');
  const isXT = (no) => /^115/.test(String(no || '').trim());
  function cell(key, col, withV) {
    const T = window.COMM_TABLE; if (!T) return null;
    const row = T.rows.find((x) => x.k === key), i = T.cols.indexOf(col);
    if (!row || i < 0) return null;
    let v = String(row.v[i] || '');
    if (v.includes('／')) v = withV ? v.split('／')[0] : v.split('／')[1];      // 中信機車強制：有沒有同時投保任意
    const m = v.match(/([\d.]+)\s*(%|元)/); if (!m) return null;
    return m[2] === '%' ? { rate: Number(m[1]) / 100 } : { amt: Number(m[1]) };
  }
  function commission(d) {
    if (isLife(d.type) || isTravel(d.type)) {               // 壽險、旅平險：沒有總表，每件自己填保費和佣金率
      if (d.type !== 'life' && d.type !== 'travel') return null;
      const prem = Number(d.l_prem) || 0, rate = Number(d.l_rate) || 0;
      return prem && rate ? { life: true, net: Math.round(prem * rate / 100), prem, rate } : { life: true, net: 0, need: true };
    }
    if (d.type === 'endorse') return null;
    let col = COL[d.insurer || '富邦產']; if (!col) return { na: true };
    const sc = d.scope || 'both', hasC = sc !== 'v', hasV = sc !== 'c';
    const cNo = d.combo ? d.new_no : d.new_c_no;
    const xt = col === '富邦' && hasC && isXT(cNo); if (xt) col = '富邦（行投）';
    const yrs = Math.min(3, Math.max(1, Number(d.c_years) || 1)), veh = d.veh || 'car';
    const cc = hasC ? cell(`${veh}_c_${veh === 'car' ? 1 : yrs}`, col, hasV) : null;
    const c = cc && cc.amt ? cc.amt * (veh === 'car' ? yrs : 1) : 0;
    const vr = (cell(`${veh === 'micro' ? 'moto' : veh}_v_1`, col) || {}).rate || 0.184;
    const tr = (cell('car_ty', col) || {}).rate || vr;
    const vp = hasV ? Number(d.v_prem) || 0 : 0, ty = hasV ? Math.min(vp, Number(d.ty_prem) || 0) : 0;
    const v = (vp - ty) * vr + ty * tr;
    const gross = c + v;
    return { c, v, gross, net: Math.round(gross * SHARE), xt, needV: hasV && !vp, noC: hasC && !c };
  }
  const money = (n) => `NT$${Math.round(n).toLocaleString('zh-TW')}`;
  // 信用卡效期 vs 下次續保日（起保日＋1 年；強制、任意不同天取較早的）：'expired' 已過期／'soon' 續保前會到期
  const cardWarn = (d) => {
    const m = String(d.card_exp || '').match(/^(\d{2})\/(\d{2})$/); if (!m || !(d.card_no || d.card_last4)) return '';
    const end = new Date(2000 + Number(m[2]), Number(m[1]), 0);                       // 效期月份最後一天
    const base = [d.start, d.start_c].filter(Boolean).sort()[0] || d.expiry; if (!base) return '';
    const next = new Date(base); next.setFullYear(next.getFullYear() + 1);
    if (end < new Date(today())) return 'expired';
    return end < next ? 'soon' : '';
  };
  const CARD_WARN = { expired: '信用卡已過期，請客戶換卡', soon: '信用卡在下次續保前到期，請客戶換卡' };
  const hasCard = (d) => !!(String(d.card_no || '').replace(/\D/g, '').length >= 12 || d.card_last4);
  const BUCKET = 'pc-receipts';
  async function paintReceipts(r, box) {
    const dir = `${APP_UID}/${r.id}`;
    const { data, error } = await sb.storage.from(BUCKET).list(dir, { sortBy: { column: 'name', order: 'asc' } });
    const files = error ? [] : (data || []).filter((f) => f.name && !f.name.startsWith('.'));
    if ((r.data.receipts || 0) !== files.length) { r.data.receipts = files.length; save(r).catch(() => {}); }
    const urls = await Promise.all(files.map((f) => sb.storage.from(BUCKET).createSignedUrl(`${dir}/${f.name}`, 600).then((x) => x.data?.signedUrl || '')));
    const card = hasCard(r.data);
    box.innerHTML = `<div class="cs-lbl">繳費證明（繳費截圖或收據正本照片）</div>
      <p class="cs-rnote ${card || files.length ? 'ok' : ''}">${card ? '✓ 已填信用卡，不用上傳。' : files.length ? `✓ 已上傳 ${files.length} 張。` : '還沒上傳。客戶自己繳費的，要上傳繳費截圖或收據照片才能勾「收費」。'}</p>
      ${files.length ? `<div class="cs-rgrid">${files.map((f, k) => `<div class="cs-rit">${/\.pdf$/i.test(f.name) ? `<a class="cs-rpdf" href="${urls[k]}" target="_blank" rel="noopener">PDF<br><small>${rocS(f.name.slice(0, 10))}</small></a>` : `<a href="${urls[k]}" target="_blank" rel="noopener"><img src="${urls[k]}" alt="繳費證明 ${k + 1}"></a>`}<button type="button" class="cs-rdel" data-n="${e(f.name)}" aria-label="刪除這張">×</button></div>`).join('')}</div>` : ''}
      <label class="btn btn-secondary cs-rup">＋ 上傳繳費截圖／收據<input type="file" accept="image/*,application/pdf" multiple hidden></label>`;
    box.querySelector('input').onchange = async (ev) => {
      const list = [...ev.target.files]; if (!list.length) return;
      box.querySelector('.cs-rnote').textContent = '上傳中…';
      for (const file of list) {
        const ext = file.type === 'application/pdf' ? 'pdf' : ((file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg'));
        const name = `${today()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
        const { error: er } = await sb.storage.from(BUCKET).upload(`${dir}/${name}`, file, { contentType: file.type || 'image/jpeg' });
        if (er) { alert('上傳失敗：' + er.message); break; }
      }
      paintReceipts(r, box);
    };
    box.querySelectorAll('.cs-rdel').forEach((b) => b.onclick = async () => {
      if (!confirm('確定刪除這張繳費證明？刪除後無法復原。')) return;
      await sb.storage.from(BUCKET).remove([`${dir}/${b.dataset.n}`]);
      paintReceipts(r, box);
    });
  }

  function policyLink(sp) {
    if (!sp) return '';
    return sp.owner === 'me' ? `index.html#p=${sp.id}` : `index.html?owner=${encodeURIComponent(sp.owner)}#p=${sp.id}`;
  }

  // 旅平險：行程＋名單（身分證、護照預設遮起來，按「顯示完整資料」才打開，30 秒後自動遮回）
  const maskId = (x) => { const t = String(x || ''); return t.length > 5 ? `${t.slice(0, 3)}${'*'.repeat(t.length - 5)}${t.slice(-2)}` : t; };
  function travelHtml(d, full) {
    const kv = (k, v) => (v ? `<div class="cs-kv"><span>${k}</span><b>${e(v)}</b></div>` : '');
    const fl = (k, f) => (f && f.no ? kv(k, [f.no, f.date ? roc(f.date) : '', f.time, f.ap].filter(Boolean).join(' ')) : '');
    const L = d.insured || [], intl = d.trip === 'intl';
    return `<div class="cs-sec"><div class="cs-lbl">旅平險行程</div>${kv('國內／國外', intl ? '國外' : '國內')}${kv('掛名', d.filed_under === 'tpbu' ? '陳思穎（佣金算東逵）' : '')}
      ${kv('保期', d.start ? `${roc(d.start)} ～ ${roc(d.t_end)}` : '')}${kv('旅遊國家', d.countries)}${fl('去程', (d.flights || {}).out)}${fl('回程', (d.flights || {}).back)}</div>
      <div class="cs-sec" id="csTrav"><div class="cs-lbl">被保險人（${L.length} 人）</div>${L.length ? `<div class="cs-tbl"><table><thead><tr><th>#</th><th>姓名</th><th>身分證</th><th>電話</th><th>信箱</th><th>地址</th><th>生日</th>${intl ? '<th>護照英文名</th><th>護照號碼</th><th>護照到期</th>' : ''}</tr></thead><tbody>
        ${L.map((x, i) => `<tr><td>${i + 1}</td><td style="white-space:nowrap">${e(x.name)}</td><td>${e(full ? x.id : maskId(x.id))}${x.id && window.IdCheck && !IdCheck.check(x.id).ok ? ' ⚠' : ''}</td><td>${e(x.phone)}</td><td>${e(x.email)}</td><td>${e(x.addr)}</td><td>${e(full ? x.bday : (x.bday ? '•••' : ''))}</td>${intl ? `<td>${e(x.pp_name)}</td><td>${e(full ? x.pp_no : maskId(x.pp_no))}</td><td>${x.pp_exp ? e(roc(x.pp_exp)) + (d.t_end && new Date(x.pp_exp) < new Date(new Date(d.t_end).getTime() + 182 * 864e5) ? ' ⚠' : '') : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>
        <button type="button" class="cs-link cs-btnlink" id="csTravFull">${full ? '遮起來' : '顯示完整資料'}</button>` : '<p class="cs-none">還沒有名單，按「修改」從 Excel 貼上。</p>'}</div>`;
  }
  function renderDetail(r) {
    cur = r;
    const i = info(r), d = r.data, cd = autoComm(d);
    const kv = (k, v) => (v ? `<div class="cs-kv"><span>${k}</span><b>${e(v)}</b></div>` : '');
    const newNo = needFields(d).map((k) => kv(FIELD_NAME[k], d[k])).join('');
    wrap().innerHTML = `<div class="card cs-card"><button type="button" class="btn btn-ghost" id="csBack">‹ 案件清單</button>
      <div class="cs-dh"><b>${e(d.client)}</b><span class="cs-type t-${e(d.type)}">${TYPE[d.type] || ''}</span><button type="button" class="cs-edit" id="csEdit">修改</button></div>
      ${d.type === 'renew' ? '<button type="button" class="btn btn-secondary cs-sms" id="csSms">複製續保確認簡訊</button>' : ''}
      <div class="cs-m">${[d.subject, d.insurer, `${d.source === 'tpbu' ? '思穎掛件' : '我自己開'} ${roc(r.created_at)}`].filter(Boolean).map(e).join('・')}</div>
      <div class="cs-sec">
        ${kv('舊強制險保單號', d.old_c_no)}${kv('舊任意險保單號', d.old_v_no)}${kv('舊單到期日', roc(d.expiry))}
        ${newNo}${d.start_c ? kv('強制險起保日', roc(d.start_c)) + kv('任意險起保日', roc(d.start)) : kv('保期起算日', roc(d.start))}${kv('預計佣金發放日', roc(cd))}${(() => { const c = commission(d); if (!c) return ''; if (c.life) return c.need ? kv('預估佣金', '保費、佣金率還沒填') : `<div class="cs-kv"><span>預估佣金</span><b>${money(c.net)}</b></div><div class="cs-tip" style="text-align:right">年繳保費 ${money(c.prem)} × ${c.rate}%</div>`; if (c.na) return kv('預估佣金', '佣金表上沒有這家'); return `<div class="cs-kv"><span>預估佣金（實拿）</span><b>${money(c.net)}</b></div><div class="cs-tip" style="text-align:right">強制 ${money(c.c)}${c.xt ? '（行投）' : ''}＋任意 ${money(c.v)}，打八折${c.needV ? '・任意險保費還沒填' : ''}</div>`; })()}
        ${d.src_policy ? `<a class="cs-link" href="${policyLink(d.src_policy)}">開舊保單資料 ›</a>` : ''}
        ${!d.old_c_no && !d.old_v_no && !newNo && !d.start && !cd ? '<p class="cs-none">保單號與日期還沒填，按「修改」補上。</p>' : ''}</div>
      ${isTravel(d.type) ? travelHtml(d, false) : ''}
      ${d.card_no || d.card_last4 || d.card_holder ? `<div class="cs-sec"><div class="cs-lbl">信用卡（繳保費用）</div>
        ${kv('持卡人', d.card_holder)}${kv('發卡銀行', d.card_bank)}
        <div class="cs-kv"><span>卡號</span><b id="csCard">${d.card_no ? `•••• •••• •••• ${e(d.card_no.slice(-4))}` : d.card_last4 ? `已清除（末四碼 ${e(d.card_last4)}）` : '—'}</b></div>
        ${kv('有效期限', d.card_exp)}${cardWarn(d) ? `<p class="cs-warn">⚠ ${CARD_WARN[cardWarn(d)]}</p>` : ''}
        ${d.card_no ? '<button type="button" class="cs-link cs-btnlink" id="csShow">顯示完整卡號</button>' : ''}</div>` : ''}
      ${hasIssue(d.type) ? `<div class="cs-sec" id="csRcpt"><div class="cs-lbl">繳費證明（繳費截圖或收據正本照片）</div><p class="cs-none">讀取中…</p></div>` : ''}
      <div class="cs-sec"><div class="cs-lbl">步驟（點一下打勾，自動記下日期）</div>
        ${i.steps.map((s, k) => `<button type="button" class="cs-step${i.done[k] ? ' on' : k === i.idx ? ' cur' : ''}" data-k="${k}"><i>${i.done[k] ? '✓' : ''}</i><span>${e(s)}${k === i.steps.length - 1 ? '（結案）' : ''}</span><em>${i.done[k] ? rocS(i.done[k]) : k === i.idx ? '現在這步' : ''}</em></button>`).join('')}</div>
      <div class="cs-sec"><div class="cs-lbl">備註</div>
        ${(d.notes || []).slice().reverse().map((n) => `<div class="cs-note"><small>${rocS(n.at)}</small> ${e(n.text)}</div>`).join('') || '<p class="cs-none">還沒有備註。</p>'}
        <form class="cs-add" id="csAdd"><input id="csNote" aria-label="新增備註" placeholder="寫一句這次做了什麼…"><button type="submit" class="btn btn-primary">記下</button></form></div>
    </div>`;
    const W = wrap();
    W.querySelector('#csBack').onclick = () => { cur = null; renderList(); };
    W.querySelector('#csEdit').onclick = () => renderForm(r);
    const sms = W.querySelector('#csSms');
    if (sms) sms.onclick = async () => { try { await navigator.clipboard.writeText(renewSms(d)); sms.textContent = '已複製 ✓'; } catch { prompt('複製這段簡訊：', renewSms(d)); } };
    if (W.querySelector('#csRcpt')) paintReceipts(r, W.querySelector('#csRcpt'));
    const sh = W.querySelector('#csShow');
    if (sh) sh.onclick = () => { const el = W.querySelector('#csCard'), on = sh.dataset.on === '1';
      el.textContent = on ? `•••• •••• •••• ${d.card_no.slice(-4)}` : fmtCard(d.card_no); sh.dataset.on = on ? '' : '1'; sh.textContent = on ? '顯示完整卡號' : '隱藏卡號';
      if (!on) setTimeout(() => { if (sh.isConnected && sh.dataset.on === '1') sh.click(); }, 30000); };
    const tv = (full) => { const box = W.querySelector('#csTrav'); if (!box) return; const tmp = document.createElement('div'); tmp.innerHTML = travelHtml(d, full); box.replaceWith(tmp.querySelector('#csTrav')); const bt = W.querySelector('#csTravFull'); if (bt) bt.onclick = () => { tv(!full); if (!full) setTimeout(() => { if (W.querySelector('#csTravFull')?.textContent === '遮起來') tv(false); }, 30000); }; };
    tv(false);
    W.querySelectorAll('.cs-step').forEach((b) => b.onclick = async () => {
      const k = Number(b.dataset.k), done = { ...(r.data.done || {}) };
      if (done[k]) { for (let j = k; j < i.steps.length; j++) delete done[j]; }       // 取消：這步之後一起取消
      else {
        const iss = ISSUE_STEP[r.data.type];
        if (iss !== undefined && k >= iss) {                        // 出單：一定要填新保單號
          for (const f of needFields(r.data)) {
            if (r.data[f]) continue;
            const v = (prompt(`出單了，請填${FIELD_NAME[f]}：`) || '').trim().toUpperCase();
            if (!v) { alert(`沒有${FIELD_NAME[f]}不能打勾「出單」。`); return; }
            r.data[f] = v;
          }
        }
        const pay = i.steps.indexOf('收費');                                          // 公司規定：收費要有卡號，或上傳繳費截圖／收據
        if (pay >= 0 && k >= pay && !i.done[pay] && !hasCard(r.data) && !(r.data.receipts > 0)) {
          alert('「收費」要先上傳繳費截圖或收據照片（在上面的「繳費證明」），刷卡的話在「修改」填卡號。'); return;
        }
        for (let j = 0; j <= k; j++) if (!done[j]) done[j] = today();               // 打勾：前面沒勾的一起補勾
      }
      r.data.done = done;
      r.data.closed = Object.keys(done).length >= i.steps.length;
      if (!r.data.comm_manual) r.data.comm_date = autoComm(r.data);
      try { await save(r); renderDetail(r); } catch (err) { alert(err.message || err); }
    });
    W.querySelector('#csAdd').onsubmit = async (ev) => {
      ev.preventDefault();
      const t = W.querySelector('#csNote').value.trim(); if (!t) return;
      r.data.notes = [...(r.data.notes || []), { at: today(), text: t }];
      try { await save(r); renderDetail(r); } catch (err) { alert(err.message || err); }
    };
  }

  window.showCases = async function () {
    setView('cases');
    if (!rows.length) wrap().innerHTML = '<div class="card cs-card">載入中...</div>';
    try { await load(); } catch (err) { wrap().innerHTML = `<div class="card cs-card">${e(err.message || err)}</div>`; return; }
    if (cur) { const r = rows.find((x) => x.id === cur.id); if (r) return renderDetail(r); }
    renderList();
  };
})();
