// ============================================================
// 產險案件追蹤（115/12/11）：每件一張卡、每張卡一條步驟線
// 資料表 pc_cases（owner 自動帶入，RLS：只看得到自己的；助理用 app_uid() 等同本人）
// data：{type, client, subject, insurer, expiry, source, done:{步驟序號:'YYYY-MM-DD'}, next, notes:[{at,text}], closed}
// ============================================================
(function () {
  const STEPS = {
    new: ['收件', '報價', '客戶確認', '出單', '收費', '送件'],
    renew: ['通知', '詢問意願', '報價', '客戶確認', '出單', '收費', '送件'],
    endorse: ['收件', '準備文件', '客戶簽名', '送件'],
  };
  const TYPE = { new: '新件', renew: '續保', endorse: '批改／退保' };
  const e = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const roc = (s) => { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${y - 1911}.${m}.${d}`; };
  const rocS = (s) => { if (!s) return ''; const [, m, d] = String(s).slice(0, 10).split('-'); return `${Number(m)}.${Number(d)}`; };
  const daysAgo = (iso) => Math.floor((Date.now() - new Date(iso)) / 864e5);
  const agoTxt = (n) => (n <= 0 ? '今天' : n === 1 ? '昨天' : `${n} 天前`);

  let rows = [], filter = 'all', showClosed = false, cur = null;
  const wrap = () => document.getElementById('casesWrap');

  function info(r) {
    const steps = STEPS[r.data.type] || STEPS.new, done = r.data.done || {};
    const idx = steps.findIndex((_, i) => !done[i]);
    const idle = daysAgo(r.updated_at);
    const closed = !!r.data.closed || idx === -1;
    const due = !closed && r.data.next && r.data.next <= today();
    const stuck = !closed && idle >= 3 && !due;
    return { steps, done, idx, next: idx === -1 ? '' : steps[idx], idle, closed, due, stuck };
  }

  async function load() {
    const { data, error } = await sb.from('pc_cases').select('id,data,updated_at,created_at').order('updated_at', { ascending: false });
    sbThrow(error, '讀取產險案件');
    rows = data || [];
  }
  async function save(r) {
    const { data, error } = await sb.from('pc_cases').update({ data: r.data }).eq('id', r.id).select('id,data,updated_at,created_at').single();
    sbThrow(error, '儲存案件');
    Object.assign(r, data);
  }

  function bar(i) {
    return `<div class="cs-bar">${i.steps.map((_, k) => `<i class="${i.done[k] ? 'on' : k === i.idx ? 'cur' : ''}"></i>`).join('')}</div>`;
  }

  function renderList() {
    const live = rows.map((r) => ({ r, i: info(r) }));
    const open = live.filter((x) => !x.i.closed);
    const nDue = open.filter((x) => x.i.due).length, nStuck = open.filter((x) => x.i.stuck).length;
    let list = live.filter((x) => (showClosed ? x.i.closed : !x.i.closed) && (filter === 'all' || x.r.data.type === filter));
    const rank = (x) => (x.i.stuck ? 0 : x.i.due ? 1 : 2);
    list.sort((a, b) => rank(a) - rank(b) || new Date(b.r.updated_at) - new Date(a.r.updated_at));
    wrap().innerHTML = `<div class="card cs-card">
      <div class="cs-top"><div class="step-title">產險案件</div><button type="button" class="btn btn-primary" id="csNew">＋ 開案</button></div>
      <div class="cs-kpi"><div><b>${open.length}</b><span>進行中</span></div><div class="due"><b>${nDue}</b><span>今天該動</span></div><div class="stk"><b>${nStuck}</b><span>卡住 3 天以上</span></div></div>
      <div class="cs-filter">${[['all', '全部'], ['new', '新件'], ['renew', '續保'], ['endorse', '批改／退保']].map(([k, t]) => `<button type="button" data-f="${k}" class="${filter === k ? 'on' : ''}">${t}</button>`).join('')}
        <button type="button" class="cs-closed${showClosed ? ' on' : ''}" id="csClosed">${showClosed ? '‹ 進行中' : '已結案 ›'}</button></div>
      <div class="cs-list">${list.length ? list.map(({ r, i }) => `<button type="button" class="cs-item${i.stuck ? ' stuck' : ''}" data-id="${r.id}">
        <div class="cs-h"><b>${e(r.data.client || '（未填客戶）')}</b><small>${e(r.data.subject || '')}</small><span class="cs-type t-${e(r.data.type)}">${TYPE[r.data.type] || ''}</span></div>
        ${bar(i)}
        <div class="cs-n">${i.closed ? '<span>已結案</span>' : `<span>下一步：<b>${e(i.next)}</b></span>`}<em class="${i.stuck ? 'red' : i.due ? 'gold' : ''}">${i.closed ? '' : i.stuck ? `卡 ${i.idle} 天` : i.due ? '今天' : r.data.next ? rocS(r.data.next) : ''}</em></div>
        <div class="cs-m">${r.data.source === 'tpbu' ? '思穎掛件' : '我自己開'}${r.data.expiry ? `・到期 ${roc(r.data.expiry)}` : ''}・${agoTxt(i.idle)}更新</div></button>`).join('')
        : `<p class="cs-none">${showClosed ? '還沒有結案的案件。' : '目前沒有進行中的案件，按「＋ 開案」新增。'}</p>`}</div>
      ${list.length && !showClosed ? '<p class="cs-hint">排序：卡住的最上面 → 今天該動 → 其他</p>' : ''}</div>`;
    wrap().querySelector('#csNew').onclick = () => renderForm();
    wrap().querySelector('#csClosed').onclick = () => { showClosed = !showClosed; renderList(); };
    wrap().querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { filter = b.dataset.f; renderList(); });
    wrap().querySelectorAll('.cs-item').forEach((b) => b.onclick = () => renderDetail(rows.find((r) => String(r.id) === b.dataset.id)));
  }

  function renderForm(r) {
    const d = r ? r.data : { type: 'new', source: 'tpbu' };
    wrap().innerHTML = `<div class="card cs-card"><button type="button" class="btn btn-ghost" id="csBack">‹ ${r ? '回案件' : '案件清單'}</button>
      <div class="step-title">${r ? '修改案件' : '開新案件'}</div>
      <form class="cs-form" id="csForm">
        <label>類型<select name="type" ${r ? 'disabled' : ''}>${Object.entries(TYPE).map(([k, t]) => `<option value="${k}"${d.type === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>客戶<input name="client" required value="${e(d.client)}" placeholder="客戶姓名"></label>
        <label>標的<input name="subject" value="${e(d.subject)}" placeholder="車牌、住宅火險…"></label>
        <label>保險公司<input name="insurer" value="${e(d.insurer)}"></label>
        <label>保單到期日<input type="date" name="expiry" value="${e(d.expiry)}"></label>
        <label>案件來源<select name="source"><option value="tpbu"${d.source === 'tpbu' ? ' selected' : ''}>陳思穎掛件</option><option value="me"${d.source === 'me' ? ' selected' : ''}>我自己開</option></select></label>
        <label>下次要動的日子<input type="date" name="next" value="${e(d.next || (r ? '' : today()))}"></label>
        <div class="cs-act">${r ? '<button type="button" class="btn btn-secondary" id="csDel">刪除案件</button>' : ''}<button type="submit" class="btn btn-primary">${r ? '儲存' : '開案'}</button></div>
      </form></div>`;
    wrap().querySelector('#csBack').onclick = () => (r ? renderDetail(r) : renderList());
    wrap().querySelector('#csForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      try {
        if (r) { Object.assign(r.data, f, { type: r.data.type }); await save(r); renderDetail(r); }
        else {
          const data = { ...f, done: {}, notes: [], closed: false };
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

  function renderDetail(r) {
    cur = r;
    const i = info(r), d = r.data;
    wrap().innerHTML = `<div class="card cs-card"><button type="button" class="btn btn-ghost" id="csBack">‹ 案件清單</button>
      <div class="cs-dh"><b>${e(d.client)}</b><span class="cs-type t-${e(d.type)}">${TYPE[d.type] || ''}</span><button type="button" class="cs-edit" id="csEdit">修改</button></div>
      <div class="cs-m">${[d.subject, d.insurer, d.expiry ? `到期 ${roc(d.expiry)}` : '', `${d.source === 'tpbu' ? '思穎掛件' : '我自己開'} ${roc(r.created_at)}`].filter(Boolean).map(e).join('・')}</div>
      <div class="cs-sec"><div class="cs-lbl">步驟（點一下打勾，自動記下日期）</div>
        ${i.steps.map((s, k) => `<button type="button" class="cs-step${i.done[k] ? ' on' : k === i.idx ? ' cur' : ''}" data-k="${k}"><i>${i.done[k] ? '✓' : ''}</i><span>${e(s)}${k === i.steps.length - 1 ? '（結案）' : ''}</span><em>${i.done[k] ? rocS(i.done[k]) : k === i.idx ? '現在這步' : ''}</em></button>`).join('')}</div>
      <div class="cs-sec"><label class="cs-row"><span class="cs-lbl">下次要動的日子</span><input type="date" id="csNext" value="${e(d.next || '')}"></label>
        <div class="cs-lbl">備註</div>
        ${(d.notes || []).slice().reverse().map((n) => `<div class="cs-note"><small>${rocS(n.at)}</small> ${e(n.text)}</div>`).join('') || '<p class="cs-none">還沒有備註。</p>'}
        <form class="cs-add" id="csAdd"><input id="csNote" aria-label="新增備註" placeholder="寫一句這次做了什麼…"><button type="submit" class="btn btn-primary">記下</button></form></div>
    </div>`;
    const W = wrap();
    W.querySelector('#csBack').onclick = () => { cur = null; renderList(); };
    W.querySelector('#csEdit').onclick = () => renderForm(r);
    W.querySelectorAll('.cs-step').forEach((b) => b.onclick = async () => {
      const k = Number(b.dataset.k), done = { ...(r.data.done || {}) };
      if (done[k]) { for (let j = k; j < i.steps.length; j++) delete done[j]; }       // 取消：這步之後一起取消
      else { for (let j = 0; j <= k; j++) if (!done[j]) done[j] = today(); }          // 打勾：前面沒勾的一起補勾
      r.data.done = done;
      r.data.closed = Object.keys(done).length >= i.steps.length;
      try { await save(r); renderDetail(r); } catch (err) { alert(err.message || err); }
    });
    W.querySelector('#csNext').onchange = async (ev) => { r.data.next = ev.target.value; try { await save(r); } catch (err) { alert(err.message || err); } };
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
