// 保單健診（主人 115/12/09）：每年在生日月的前一個月做；這輪前 10 個月內做過就算完成；沒填生日才用上次健診滿一年
const checkupNext = (birthday, last) => {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
// ============================================================
// 團隊頁（主管）：唯讀檢視成員的客戶——保單數、產險、上次健診、個資同意書、近期到期
// 資料走 security definer RPC：team_clients／team_overview（只有主管能呼叫，查看會寫入 team_access_log）
// 點「健診報告」「傳承規劃」會帶 ?owner=<成員 uid> 開啟唯讀頁面
// ============================================================
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const days = (iso) => Math.round((Date.parse(iso) - Date.parse(today)) / 864e5);
  const roc = (iso) => (iso ? `${+iso.slice(0, 4) - 1911}/${iso.slice(5, 7)}/${iso.slice(8, 10)}` : '');
  let me = null, members = [], cur = null, rows = [], pcAll = null;

  async function init() {
    me = await requireLogin('../');
    const { data: team, error } = await sb.from('team_members').select('user_id, name, role, life_license, pc_license').order('created_at');
    const mine = (team || []).find((t) => t.user_id === me.id);
    if (error || !mine || mine.role !== 'manager') { $('tm-load').textContent = '這一頁只有團隊主管可以使用。'; return; }
    members = team.filter((t) => t.user_id !== me.id);
    if (!members.length) { $('tm-load').textContent = '團隊裡還沒有其他成員。'; return; }
    $('tm-members').innerHTML = members.map((m) => `<button type="button" data-u="${m.user_id}"><b>${esc(m.name)}</b><span>${m.role === 'manager' ? '主管' : '業務員'}${m.life_license ? `・壽 ${esc(m.life_license)}` : ''}${m.pc_license ? `・產 ${esc(m.pc_license)}` : ''}</span></button>`).join('');
    $('tm-members').hidden = false; $('tm-load').hidden = true;
    $('tm-members').addEventListener('click', (e) => { const b = e.target.closest('button[data-u]'); if (b) open(b.dataset.u); });
    $('tm-search').addEventListener('input', draw);
    loadMfa();
    const want = new URLSearchParams(location.search).get('member');
    open(members.some((m) => m.user_id === want) ? want : members[0].user_id);
  }

  // 雙重驗證：誰綁定了、主管可重設
  async function loadMfa() {
    const { data, error } = await sb.rpc('team_mfa_status');
    if (error) return;
    const KIND = { manager: '主管', member: '業務員', assistant: '助理' };
    $('tm-mfa').innerHTML = `<ul class="tm-mfa">${(data || []).map((r) => `<li><b>${esc(r.name)}</b><span>${KIND[r.kind] || ''}</span>
      <i class="${r.bound ? 'ok' : 'no'}">${r.bound ? '已綁定' : '尚未綁定'}</i>
      ${r.bound ? `<button type="button" class="link-btn" data-reset="${r.user_id}" data-name="${esc(r.name)}">重設</button>` : ''}</li>`).join('')}</ul>`;
    $('tm-mfa-card').hidden = false;
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-reset]'); if (!b) return;
    if (!confirm(`重設 ${b.dataset.name} 的驗證 App？對方下次登入要重新掃描綁定。`)) return;
    const { error } = await sb.rpc('team_mfa_reset', { p_user: b.dataset.reset });
    if (error) { alert(`重設失敗：${error.message}`); return; }
    loadMfa();
  });

  async function open(uid) {
    cur = members.find((m) => m.user_id === uid);
    document.querySelectorAll('#tm-members button').forEach((b) => b.classList.toggle('on', b.dataset.u === uid));
    history.replaceState(null, '', `?member=${uid}`);
    $('tm-body').hidden = false;
    $('tm-table').innerHTML = '<tbody><tr><td>讀取中…</td></tr></tbody>';
    pcAll = null;
    const [cRes, oRes, pRes] = await Promise.all([sb.rpc('team_clients', { p_owner: uid }), sb.rpc('team_overview', { p_owner: uid }), sb.rpc('team_policies', { p_owner: uid })]);
    pcAll = pRes.error ? [] : (pRes.data || []).map((r) => ({ ...r.data, id: Number(r.id) }));
    if (cRes.error || oRes.error) { $('tm-table').innerHTML = `<tbody><tr><td>讀取失敗：${esc((cRes.error || oRes.error).message)}</td></tr></tbody>`; return; }
    const ov = oRes.data || { pc: [], consents: [] };
    const signed = new Set((ov.consents || []).map((k) => k.client_id));
    const pcBy = new Map();
    (ov.pc || []).forEach((p) => { if (!p.insured) return; pcBy.set(p.insured, [...(pcBy.get(p.insured) || []), p]); });
    rows = (cRes.data || []).filter(Boolean).map((c) => {
      const life = (c.policies || []).filter((p) => !p.life || !['解約', '停效', '失效', '終止'].includes(p.life.status)).length;
      const pcs = pcBy.get(String(c.id).toUpperCase()) || [];
      const due = pcs.map((p) => p.end).filter((d) => d && days(d) >= 0 && days(d) <= 90).sort()[0] || '';
      const b = c.birthday; const age = b ? (() => { const [y, m, d] = b.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number); return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0); })() : '';
      const nextCheck = checkupNext(c.birthday, c.last_checkup)?.date || '';
      return { c, life, pc: pcs.length, due, age, signed: signed.has(c.id), nextCheck };
    });
    draw();
    loadLog(uid);
  }

  function draw() {
    const kw = $('tm-search').value.trim().toLowerCase();
    const list = rows.filter((r) => !kw || `${r.c.name}${r.c.id}`.toLowerCase().includes(kw));
    const unsigned = rows.filter((r) => !r.signed).length, dueN = rows.filter((r) => r.due).length;
    const checkDue = rows.filter((r) => !r.c.last_checkup || days(r.nextCheck) <= 30).length;
    $('tm-stats').innerHTML = `<span><b>${rows.length}</b>位客戶</span><span><b>${dueN}</b>位 60 天內產險到期</span><span><b>${checkDue}</b>位該做健診</span><span><b>${unsigned}</b>位同意書未上傳</span>`;
    $('tm-pc-btn').href = `../policies/index.html?owner=${cur.user_id}`;
    $('tm-pc-btn').hidden = false;
    $('tm-table').innerHTML = `<thead><tr><th>客戶</th><th class="c">年齡</th><th>保單</th><th>健診</th><th></th></tr></thead><tbody>
      ${list.map((r) => `<tr class="tm-row" data-card="${esc(r.c.id)}" title="點一下開啟資料卡">
        <td><b>${esc(r.c.name || '（未填姓名）')}</b><small>${esc(r.c.id)}${r.due ? `<em class="warn">產險 ${roc(r.due)} 到期</em>` : ''}</small></td>
        <td class="c">${r.age}</td>
        <td class="fl-tags"><span class="fl-tag life${r.life ? '' : ' off'}">壽險 ${r.life}</span><span class="fl-tag pc${r.pc ? '' : ' off'}">產險 ${r.pc}</span><span class="cs-lamp sm ${r.signed ? 'on' : 'off'}" title="個資同意書${r.signed ? '已上傳' : '未上傳'}"><i></i>同意書</span></td>
        <td>${r.c.last_checkup ? `${roc(r.c.last_checkup)}${days(r.nextCheck) <= 30 ? '<em class="warn">該做健診</em>' : ''}` : '<em class="warn">未登錄</em>'}</td>
        <td class="tm-act">${actBtns(r, 'sm')}</td>
      </tr>`).join('') || '<tr><td colspan="5">沒有符合的客戶</td></tr>'}</tbody>`;
    document.querySelectorAll('#tm-table tr[data-card]').forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('.tm-btn')) return; // 按鍵自己處理
      openCard(tr.dataset.card);
    }));
  }

  // 保單健診（需有壽險保單）＋傳承規劃
  function actBtns(r, size = '') {
    const q = `id=${encodeURIComponent(r.c.id)}&owner=${cur.user_id}`;
    return `${r.life ? `<a class="tm-btn ${size}" href="report.html?${q}">保單健診</a>` : `<span class="tm-btn ${size} off" title="沒有壽險保單，無法健診">保單健診</span>`}<a class="tm-btn ghost ${size}" href="legacy.html?${q}">傳承規劃</a>`;
  }

  // ---------- 客戶資料卡（唯讀，比照客戶總覽） ----------
  const money = (n) => (Number(n) || 0).toLocaleString('zh-TW');
  const cell = (k, v, cls = '') => `<div class="detail-cell ${cls}"><span>${k}</span><strong>${v === '' || v == null ? '—' : v}</strong></div>`;
  const per = (a, b) => (a || b ? `${roc(a)}～${roc(b)}` : '');
  const ym = (s) => (s ? `${+String(s).slice(0, 4) - 1911}/${String(s).slice(5, 7)}` : '');
  function pcCard(p, cid) {
    const items = p.voluntary_items || [];
    const sum = items.reduce((t, x) => t + (Number(x.premium) || 0), 0);
    const vp = Number(p.voluntary_premium) || 0;
    const role = String(p.insured_id_number || '').toUpperCase() === cid ? '' : `<em class="tm-tag">要保人</em>`;
    const head = p.category === 'personal'
      ? `<b>${esc((p.personal_items || []).map((i) => i.item).join('、') || '個人險')}</b>`
      : `<b>${esc(p.plate_number || '—')}</b><span>${esc(p.vehicle_type || '')}</span>`;
    const car = p.category === 'personal' ? '' : `<div class="detail-row tm-pc-grid">
        ${cell('廠牌型式', esc(p.brand_model || ''), 'detail-full')}
        ${cell('發照日', roc(p.vehicle_license_date))}${cell('出廠年月', ym(p.vehicle_manufacture_date))}
        ${cell('排氣量', p.displacement ? esc(p.displacement) + ' cc' : '')}${cell('乘載', p.seating_capacity ? esc(p.seating_capacity) + ' 人' : '')}
        ${cell('引擎號碼', esc(p.engine_number || ''))}</div>`;
    const comp = p.has_compulsory ? `<tr><td>強制險</td><td>${esc(p.compulsory_policy_no || '')}</td><td>${per(p.compulsory_start_date, p.compulsory_end_date)}</td><td class="num">${money(p.compulsory_premium)}</td></tr>` : '';
    const vol = p.has_voluntary ? `<tr><td>任意險</td><td>${esc(p.voluntary_policy_no || '')}</td><td>${per(p.voluntary_start_date, p.voluntary_end_date)}</td><td class="num">${money(vp)}</td></tr>` : '';
    return `<details class="tm-pc">
      <summary>${head}${role}<span>${p.policy_end_date ? `到期 ${roc(p.policy_end_date)}` : ''}</span><span class="num">${p.total_premium ? money(p.total_premium) + ' 元' : ''}</span></summary>
      <div class="tm-pc-body">
        ${car}
        ${comp || vol ? `<table class="tm-mini"><thead><tr><th>險別</th><th>保單號碼</th><th>保險期間</th><th class="num">保費</th></tr></thead><tbody>${comp}${vol}</tbody></table>` : ''}
        ${items.length ? `<table class="tm-mini"><thead><tr><th>代號</th><th>任意險項目</th><th>保額</th><th class="num">保費</th></tr></thead><tbody>
          ${items.map((x) => `<tr><td>${esc(x.id)}</td><td>${esc(x.item)}</td><td>${esc(x.amount || '')}</td><td class="num">${money(x.premium)}</td></tr>`).join('')}
          <tr class="tm-sum ${sum === vp ? 'ok' : 'bad'}"><td colspan="3">${sum === vp ? '✓ 項目加總與任意險保費相符' : `⚠ 項目加總與任意險保費（${money(vp)}）不符`}</td><td class="num">${money(sum)}</td></tr>
        </tbody></table>` : (p.has_voluntary ? '<p class="tm-none">任意險項目尚未建檔</p>' : '')}
        <a class="tm-open" href="../policies/index.html?owner=${cur.user_id}#p=${p.id}">開啟完整保單 →</a>
      </div></details>`;
  }
  function openCard(id) {
    const r = rows.find((x) => x.c.id === id); if (!r) return;
    const c = r.c, cid = String(c.id).toUpperCase();
    const life = c.policies || [];
    const pcs = (pcAll || []).filter((p) => [p.insured_id_number, p.applicant_id_number].some((x) => String(x || '').toUpperCase() === cid));
    const email = c.email_local ? `${c.email_local}@${c.email_domain || ''}` : '';
    const addr = [c.zip_code, c.city, c.district, c.address_detail].filter(Boolean).join(' ');
    $('tm-card-body').innerHTML = `
      <div class="tm-card-head"><b>${esc(c.name || '')}</b><span>${esc(cur.name)} 的客戶・唯讀</span></div>
      <div class="detail-row">${cell('客戶ID', esc(c.id))}${cell('性別', esc(c.gender || ''))}${cell('生日', roc(c.birthday))}${cell('實際年齡', r.age)}${cell('保險年齡', c.insurance_age ?? '')}</div>
      <div class="detail-row">${cell('電話', esc(c.phone || ''))}${cell('信箱', esc(email))}</div>
      <div class="detail-row"><div class="detail-cell detail-full"><span>地址</span><strong>${esc(addr || '—')}</strong>${(c.other_addresses || []).map((a) => `<strong class="dt-addr-more">其他：${esc(a)}</strong>`).join('')}</div></div>
      <div class="detail-row">${cell('上次健診日', c.last_checkup ? roc(c.last_checkup) : '尚未登錄')}<div class="detail-cell"><span>個資同意書</span><strong><span class="tm-lamp ${r.signed ? 'on' : 'off'}"></span> ${r.signed ? '已上傳' : '未上傳'}</strong></div></div>
      <div class="detail-section-title"><span>人壽保單${life.length ? `（${life.length}）` : ''}</span></div>
      ${life.length ? `<table class="tm-mini"><thead><tr><th>保單號碼</th><th>主約</th><th>狀態</th><th class="num">每期保費</th></tr></thead><tbody>${life.map((p) => `<tr><td>${esc(p.policy_no || '')}</td><td>${esc([p.main_code, p.main_name].filter(Boolean).join(' '))}</td><td>${esc((p.life && p.life.status) || '')}</td><td class="num">${p.total_premium ? money(p.total_premium) : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="tm-none">尚無人壽保單</p>'}
      <div class="detail-section-title"><span>產險保單${pcs.length ? `（${pcs.length}）` : ''}</span>${pcs.length ? '<em>點一張展開車籍與任意險明細</em>' : ''}</div>
      ${pcs.length ? pcs.map((p) => pcCard(p, cid)).join('') : '<p class="tm-none">尚無產險保單</p>'}
      <div class="tm-card-act">${actBtns(r)}
      </div>`;
    $('tm-card').hidden = false;
  }
  $('tm-card-x').addEventListener('click', () => { $('tm-card').hidden = true; });
  $('tm-card').addEventListener('click', (e) => { if (e.target.id === 'tm-card') $('tm-card').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('tm-card').hidden = true; });

  async function loadLog(uid) {
    const { data } = await sb.from('team_access_log').select('client_id, action, at').eq('member', uid).order('at', { ascending: false }).limit(30);
    const name = new Map(rows.map((r) => [r.c.id, r.c.name]));
    const A = { list: '查看客戶清單', report: '開啟健診報告', fin: '開啟傳承規劃（資產負債）', policy_import: '代為建立保單（截圖）', policy_edit: '代為修改保單', pc_list: '查看產險保單' };
    $('tm-log-card').hidden = false;
    $('tm-log').innerHTML = (data || []).length ? `<ul>${data.map((l) => `<li>${new Date(l.at).toLocaleString('zh-TW', { hour12: false })}　${A[l.action] || esc(l.action)}${l.client_id ? `：${esc(name.get(l.client_id) || l.client_id)}` : ''}</li>`).join('')}</ul>` : '<p>還沒有紀錄。</p>';
  }

  document.addEventListener('DOMContentLoaded', init);
})();
