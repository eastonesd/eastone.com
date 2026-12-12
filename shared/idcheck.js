// ============================================================
// 身分證／居留證／統一編號 檢核（115/12/11 主人要求放進家辦）
// - 身分證、居留證（新式：第 2 碼 8/9；舊式：第 2 碼英文 A–D）：字母換兩位數，乘 1,9,8,7,6,5,4,3,2,1,1 加總可被 10 整除
// - 公司統一編號（8 碼）：乘 1,2,1,2,1,2,4,1，每個乘積的十位＋個位相加，總和可被 5 整除；
//   第 7 碼是 7 時，總和或總和＋1 可被 5 整除都算對（財政部新制，原本是被 10 整除）
// 只提醒、不擋：外籍人士或特殊號碼仍可存，但送出前會再問一次。
// 會自動接上：客戶資料的 #f-id、產險保單的 #f_id、電子簽名的 #es-idno，以及任何加上 data-idcheck 的輸入框。
// ============================================================
(function () {
  const L = 'ABCDEFGHJKLMNPQRSTUVXYWZIO';           // 字母依序對應 10..35
  const val = (ch) => L.indexOf(ch) + 10;
  function personOk(s) {
    if (!/^[A-Z][A-D12389]\d{8}$/.test(s)) return false;
    const a = val(s[0]);
    const second = /[A-D]/.test(s[1]) ? val(s[1]) % 10 : Number(s[1]);   // 舊式居留證第 2 碼是英文
    const d = [Math.floor(a / 10), a % 10, second, ...s.slice(2).split('').map(Number)];
    const w = [1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1];
    return d.reduce((t, x, i) => t + x * w[i], 0) % 10 === 0;
  }
  function ubnOk(s) {
    if (!/^\d{8}$/.test(s)) return false;
    const w = [1, 2, 1, 2, 1, 2, 4, 1];
    const sum = s.split('').reduce((t, c, i) => { const p = Number(c) * w[i]; return t + Math.floor(p / 10) + (p % 10); }, 0);
    return sum % 5 === 0 || (s[6] === '7' && (sum + 1) % 5 === 0);
  }
  function check(raw) {
    const s = String(raw || '').trim().toUpperCase();
    if (!s) return { kind: '', ok: true, msg: '' };
    if (/^\d+$/.test(s)) {
      if (s.length !== 8) return { kind: 'ubn', ok: false, msg: `統一編號要 8 碼，現在是 ${s.length} 碼` };
      return ubnOk(s) ? { kind: 'ubn', ok: true, msg: '✓ 統一編號檢核通過' } : { kind: 'ubn', ok: false, msg: '統一編號檢查碼不對，可能打錯一碼' };
    }
    if (/^[A-Z]/.test(s)) {
      if (s.length !== 10) return { kind: 'person', ok: false, msg: `身分證要 10 碼，現在是 ${s.length} 碼` };
      if (!/^[A-Z][A-D12389]\d{8}$/.test(s)) return { kind: 'person', ok: false, msg: '格式不對：1 個英文字母＋9 個數字' };
      const kind = /[12]/.test(s[1]) ? '身分證' : '居留證';
      return personOk(s) ? { kind: 'person', ok: true, msg: `✓ ${kind}檢核通過` } : { kind: 'person', ok: false, msg: `${kind}檢查碼不對，可能打錯一碼` };
    }
    return { kind: '', ok: false, msg: '不是身分證、居留證或統一編號的格式' };
  }
  window.IdCheck = { check, personOk, ubnOk };

  // ---- 自動接上輸入框：輸入時顯示一行提示 ----
  const SEL = '#f-id, #f_id, #es-idno, [data-idcheck]';
  function hint(inp) {
    let h = inp.nextElementSibling;
    if (!h || !h.classList || !h.classList.contains('idck-hint')) {
      h = document.createElement('div'); h.className = 'idck-hint'; h.setAttribute('aria-live', 'polite');
      inp.insertAdjacentElement('afterend', h);
    }
    return h;
  }
  function paint(inp) {
    const r = check(inp.value), h = hint(inp), s = inp.value.trim();
    const done = /^\d{8}$/.test(s) || /^[A-Za-z].{9,}$/.test(s) || s.length > 10;   // 打完才判斷，打到一半不吵
    h.textContent = s && (done || !r.ok && s.length > 10) ? r.msg : '';
    h.className = 'idck-hint' + (h.textContent ? (r.ok ? ' ok' : ' bad') : '');
  }
  function bind(inp) {
    if (inp.dataset.idckBound) return; inp.dataset.idckBound = '1';
    if (inp.maxLength === 10) inp.maxLength = 11;    // 多打一碼時也看得到，才知道是多打了
    inp.addEventListener('input', () => paint(inp));
    inp.addEventListener('blur', () => paint(inp));
    if (inp.value) paint(inp);
  }
  const scan = (root) => (root.querySelectorAll ? root.querySelectorAll(SEL) : []).forEach(bind);
  const css = document.createElement('style');
  css.textContent = '.idck-hint{font-size:12.5px;margin-top:4px;min-height:0}.idck-hint.ok{color:#2E7552}.idck-hint.bad{color:#B4452F;font-weight:500}';
  document.head.appendChild(css);
  const start = () => { scan(document); new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.matches && n.matches(SEL)) bind(n); scan(n); } }))).observe(document.body, { childList: true, subtree: true }); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

  // 送出前再確認一次（由各頁在存檔前呼叫）；回傳 true = 可以繼續
  window.IdCheck.confirmOk = function (raw, label) {
    const r = check(raw);
    if (r.ok || !String(raw || '').trim()) return true;
    return confirm(`${label || '證號'}：${r.msg}。\n確定要照這樣存嗎？`);
  };
})();

// 身分證字號與保單號碼：不管打大寫小寫，一律轉大寫（主人 115/12/12，全家辦適用）
(function () {
  const UP = '#f-id, #f_id, #es-idno, #p1_id, [data-idcheck], [data-upper], #pf-no, #f_compulsory_no, #f_voluntary_no, .p-policy-no, '
    + '[name=old_c_no], [name=old_v_no], [name=new_no], [name=new_c_no], [name=new_v_no], [name=t_no], #p1_pp_no, #p1_pp_name';
  document.addEventListener('focusin', (ev) => { const t = ev.target; if (t.matches && t.matches(UP)) { t.setAttribute('autocapitalize', 'characters'); t.setAttribute('autocorrect', 'off'); t.spellcheck = false; } });
  const fix = (ev) => {
    const t = ev.target; if (!t.matches || !t.matches(UP) || t.readOnly) return;
    const up = t.value.toUpperCase(); if (up === t.value) return;
    const p = t.selectionStart; t.value = up; try { t.setSelectionRange(p, p); } catch { /* 略過 */ }
  };
  document.addEventListener('input', fix, true);
  document.addEventListener('change', fix, true);
})();
