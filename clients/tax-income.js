// ============================================================
// 稅務規劃頁：「綜合所得稅」模式（計算：tax-calc.js 的 incomeFull）
// 自動比較：夫妻全部合併／薪資分開／各類所得分開 × 股利合併／分開，挑稅最少的組合
// 輸入以「萬元」為單位，即時試算；不存檔
// ============================================================
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const W = 10000;
  const wan = (y) => (y == null || !isFinite(y) ? '—' : `${(Math.round(y / 100) / 100).toLocaleString('zh-TW')} 萬`);
  const ntd = (y) => `${y < 0 ? '−' : ''}${Math.abs(Math.round(y)).toLocaleString('zh-TW')} 元`;
  const num = (v) => (v === '' || v == null ? 0 : Number(v) || 0);

  const S = { married: true, self: { age: 45 }, spouse: { age: 43 }, deps: [], rent: '', premium: '', premiumPersons: '', nhi: '', medical: '', donation: '', mortgage: '', otherItem: '', amtExtra: '', ltcSelf: false, ltcSpouse: false };
  const EARN = [
    { k: 'age', label: '年齡', ph: '70 歲以上免稅額較高', yuan: false },
    { k: 'salary', label: '薪資所得（萬）' },
    { k: 'interest', label: '利息所得（萬）', ph: '存款、債券利息' },
    { k: 'dividend', label: '股利所得（萬）', ph: '國內股利' },
    { k: 'other', label: '其他所得（萬）', ph: '執行業務、租賃、權利金等淨額' },
  ];
  const DEDS = [
    { k: 'rent', label: '房屋租金支出（萬）', ph: '每戶 18 萬為限', hint: '本人、配偶、受扶養直系親屬在國內沒有自有住宅；不能和購屋借款利息同時扣' },
    { k: 'premium', label: '人身保險費（萬）', ph: '健保費另外填', hint: '每人 2.4 萬為限' },
    { k: 'premiumPersons', label: '投保人數', ph: '留空＝申報戶全部人數', yuan: false },
    { k: 'nhi', label: '全民健保費（萬）', hint: '不受金額限制' },
    { k: 'medical', label: '醫藥及生育費（萬）', hint: '保險已理賠的部分不能扣' },
    { k: 'donation', label: '捐贈（萬）', hint: '一般捐贈以綜合所得總額 20% 為限' },
    { k: 'mortgage', label: '自用住宅購屋借款利息（萬）', hint: '每戶 30 萬為限，要先減儲蓄投資特別扣除額' },
    { k: 'otherItem', label: '其他列舉扣除（萬）', ph: '災害損失、政治獻金等' },
    { k: 'amtExtra', label: '其他計入基本所得額（萬）', ph: '海外所得、保險給付等', hint: '只用來判斷是否超過 750 萬（影響幼兒、長照、租金扣除）' },
  ];
  const REL = { child: '子女', parent: '父母／祖父母', other: '兄弟姊妹等' };

  const input = (ns, f, v) => `<label>${f.label}<input type="number" step="any" min="0" inputmode="decimal" data-in="${ns}" data-k="${f.k}" value="${esc(v ?? '')}" placeholder="${esc(f.ph || '')}">${f.hint ? `<small>${f.hint}</small>` : ''}</label>`;
  function renderForm() {
    const col = (who, title) => `<div class="ti-col"><h3>${title}</h3><div class="tp-grid ti-grid">${EARN.map((f) => input(who, f, S[who][f.k])).join('')}
      <label class="tp-check"><input type="checkbox" data-chk="${who}.disabled" ${S[who].disabled ? 'checked' : ''}> 身心障礙</label>
      <label class="tp-check"><input type="checkbox" data-chk="${who === 'self' ? 'ltcSelf' : 'ltcSpouse'}" ${S[who === 'self' ? 'ltcSelf' : 'ltcSpouse'] ? 'checked' : ''}> 符合長照需要</label></div></div>`;
    $('ti-people').innerHTML = `<label class="tp-check ti-married"><input type="checkbox" data-chk="married" ${S.married ? 'checked' : ''}> 有配偶（同一申報戶）</label>
      <div class="ti-cols">${col('self', '本人')}${S.married ? col('spouse', '配偶') : ''}</div>`;
    $('ti-deps').innerHTML = (S.deps.length ? `<table class="tax-table ti-dep"><thead><tr><th>#</th><th>關係</th><th>年齡</th><th>身心障礙</th><th>大專在學</th><th>長照</th><th></th></tr></thead><tbody>
      ${S.deps.map((d, i) => `<tr><td>${i + 1}</td>
        <td><select data-dep="${i}" data-k="relation">${Object.entries(REL).map(([k, t]) => `<option value="${k}"${d.relation === k ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
        <td><input type="number" min="0" max="130" step="1" inputmode="numeric" data-dep="${i}" data-k="age" value="${esc(d.age ?? '')}"></td>
        <td><input type="checkbox" data-dep="${i}" data-k="disabled" ${d.disabled ? 'checked' : ''}></td>
        <td><input type="checkbox" data-dep="${i}" data-k="college" ${d.college ? 'checked' : ''} ${d.relation !== 'child' ? 'disabled' : ''}></td>
        <td><input type="checkbox" data-dep="${i}" data-k="ltc" ${d.ltc ? 'checked' : ''}></td>
        <td><button type="button" class="tp-del" data-deldep="${i}" title="刪除">✕</button></td></tr>`).join('')}</tbody></table>` : '<p class="tax-empty">沒有受扶養親屬。</p>')
      + '<button type="button" class="btn-secondary ti-add" id="ti-add-dep">＋ 新增受扶養親屬</button>';
    $('ti-deds').innerHTML = DEDS.map((f) => input('h', f, S[f.k])).join('');
  }

  function payload() {
    const P = (o) => ({ age: o.age === '' || o.age == null ? null : Number(o.age), salary: num(o.salary) * W, interest: num(o.interest) * W, dividend: num(o.dividend) * W, other: num(o.other) * W, disabled: !!o.disabled });
    return {
      self: P(S.self), spouse: S.married ? P(S.spouse) : null,
      deps: S.deps.map((d) => ({ ...d, age: d.age === '' || d.age == null ? null : Number(d.age) })),
      ltcSelf: S.ltcSelf, ltcSpouse: S.married && S.ltcSpouse,
      rent: num(S.rent) * W, amtExtra: num(S.amtExtra) * W,
      itemized: { premium: num(S.premium) * W, premiumPersons: S.premiumPersons === '' ? null : num(S.premiumPersons), nhi: num(S.nhi) * W, medical: num(S.medical) * W, donation: num(S.donation) * W, mortgage: num(S.mortgage) * W, other: num(S.otherItem) * W },
    };
  }

  const SPLIT = { none: '全部合併', salary: '配偶薪資分開', all: '配偶各類所得分開' };
  const comboName = (c, div) => `${SPLIT[c.split]}${div ? `・股利${c.divSep ? '分開 28%' : '合併'}` : ''}`;
  let last = null;
  function renderResult() {
    const box = $('ti-result');
    let r;
    try { r = EastoneTax.incomeFull(payload()); } catch (e) { box.innerHTML = `<p class="tax-err">${esc(e.message)}</p>`; return; }
    last = r;
    const b = r.best;
    const rows = [
      ['綜合所得總額', b.gross, b.divSep ? '股利分開計稅，不計入' : ''],
      ['免稅額', -b.exemption, `${r.people} 人`],
      [b.generalType === 'itemized' ? '列舉扣除額' : '標準扣除額', -b.general, b.generalType === 'itemized' ? `高於標準扣除額 ${wan(EastoneTax.RULES.income.standard * (S.married ? 2 : 1))}` : (b.itemized.total ? `列舉合計 ${wan(b.itemized.total)}，用標準較划算` : '')],
      ['薪資所得特別扣除額', -b.salary, ''],
      ['儲蓄投資特別扣除額', -b.savings, '利息所得，每戶 27 萬為限'],
      ['身心障礙特別扣除額', -b.disability, ''],
      ['教育學費特別扣除額', -b.education, ''],
      ['幼兒學前特別扣除額', -b.pre, ''],
      ['長期照顧特別扣除額', -b.ltc, ''],
      ['房屋租金支出特別扣除額', -b.rent, ''],
      ['基本生活費差額', -b.living, `每人 ${wan(EastoneTax.RULES.income.basicLiving)} × ${r.people} 人，減去免稅額與扣除額後的差額`],
    ];
    box.innerHTML = `
      <h2>綜所稅試算<small class="tax-h-sub">${esc(r.label)}</small></h2>
      <div class="tax-eq">
        <div><span>最省稅的申報方式</span><b>${esc(comboName(b, r.dividend))}</b></div>
        <div><span>適用最高稅率</span><b>${b.rate}%</b></div>
        <div class="em"><span>應納（退）稅額</span><b>${ntd(b.tax)}</b></div>
      </div>
      ${r.saving > 0 ? `<p class="tax-note">比「全部合併、股利合併」少繳 <b>${ntd(r.saving)}</b>。</p>` : ''}
      ${b.richReason ? `<p class="tax-note warn">因為${esc(b.richReason)}，幼兒學前、長期照顧、房屋租金這三項特別扣除額不能扣。</p>` : ''}
      <h3>所得淨額怎麼算（最省稅的方式）</h3>
      <table class="tax-table"><tbody>
        ${rows.map(([l, v, n]) => `<tr class="${v ? '' : 'dim'}"><td>${l}${n ? `<small>${esc(n)}</small>` : ''}</td><td class="num">${v < 0 ? '− ' + wan(-v) : v ? wan(v) : '—'}</td></tr>`).join('')}
        <tr class="total"><td>綜合所得淨額（全戶）</td><td class="num">${wan(b.net)}</td></tr>
      </tbody></table>
      <table class="tax-table"><tbody>
        ${b.sepLabel ? `<tr><td>${esc(b.sepLabel)}：淨額 ${wan(b.sepNet)}</td><td class="num">${ntd(b.sepTax)}</td></tr><tr><td>其餘合併計稅：淨額 ${wan(b.mainNet)}</td><td class="num">${ntd(b.mainTax)}</td></tr>`
          : `<tr><td>依級距計算</td><td class="num">${ntd(b.mainTax)}</td></tr>`}
        ${b.divCredit ? `<tr><td>股利可抵減稅額<small>股利 × 8.5%，每戶 8 萬為限；抵減超過應納稅額可以退</small></td><td class="num">− ${ntd(b.divCredit)}</td></tr>` : ''}
        ${b.divSepTax ? `<tr><td>股利分開計稅<small>股利 ${wan(r.dividend)} × 28%</small></td><td class="num">${ntd(b.divSepTax)}</td></tr>` : ''}
        <tr class="total"><td>${b.tax < 0 ? '可退稅額（估）' : '應納稅額（估）'}</td><td class="num">${ntd(Math.abs(b.tax))}</td></tr>
      </tbody></table>
      ${r.combos.length > 1 ? `<h3>各種申報方式比較</h3>
      <div class="tp-tw"><table class="tp-table ti-cmp"><thead><tr><th>申報方式</th><th class="num">全戶淨額</th><th class="num">應納稅額</th></tr></thead><tbody>
        ${r.combos.map((c) => `<tr><td class="${c === b ? 'best' : ''}">${esc(comboName(c, r.dividend))}${c === b ? ' <em>稅最少</em>' : ''}</td><td class="num">${wan(c.net)}</td><td class="num${c === b ? ' best' : ''}">${ntd(c.tax)}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
      <ul class="tax-ul">
        <li>系統已自動比較夫妻「全部合併、薪資分開、各類所得分開」和股利「合併、分開」，取稅最少的組合；實際申報時，國稅局的預填和軟體也會幫忙比較。</li>
        <li>股利合併計稅可抵減 8.5%（每戶 8 萬為限）；所得越高，分開計稅 28% 越可能划算。股利選分開計稅時，幼兒學前、長照、租金扣除不能用。</li>
        <li>財產交易所得、退職所得、海外所得與證券期貨交易所得未列入；房地合一另外課稅。本頁為試算參考，實際以稽徵機關核定為準。</li>
      </ul>
      <div class="tax-actions"><button type="button" class="btn-secondary" id="ti-to-amt">帶入最低稅負試算</button><button type="button" class="btn-secondary" onclick="window.print()">列印／另存 PDF</button></div>`;
  }

  // 把結果帶到「最低稅負」：綜合所得淨額、一般所得稅額；股利分開計稅的部分算進「其他計入項目」
  function toAmt() {
    if (!last) return;
    const b = last.best, set = (id, v) => { const el = $(id); if (el) el.value = v ? Math.round(v / W * 10000) / 10000 : ''; };
    set('am-net', b.net);
    const auto = $('am-auto'); if (auto) auto.checked = false;
    set('am-regular', Math.max(0, b.tax));
    if (b.divSep) set('am-other', num($('am-other') && $('am-other').value) * W + last.dividend);
    if (num(S.amtExtra) && $('am-overseas') && !$('am-overseas').value) set('am-overseas', num(S.amtExtra) * W);
    document.querySelector('.tax-mode[data-mode="amt"]').click();
    ['am-net', 'am-regular'].forEach((id) => $(id) && $(id).dispatchEvent(new Event('input', { bubbles: true })));
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!$('mode-income')) return;
    renderForm(); renderResult();
    const sec = $('mode-income');
    sec.addEventListener('input', (e) => {
      const el = e.target;
      if (el.dataset.in) { (el.dataset.in === 'h' ? S : S[el.dataset.in])[el.dataset.k] = el.value; }
      else if (el.dataset.dep != null && el.type !== 'checkbox' && el.tagName !== 'SELECT') S.deps[+el.dataset.dep][el.dataset.k] = el.value;
      else return;
      renderResult();
    });
    sec.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.chk) {
        const [a, k] = el.dataset.chk.split('.');
        if (k) S[a][k] = el.checked; else S[a] = el.checked;
        if (a === 'married') renderForm();
      } else if (el.dataset.dep != null && (el.type === 'checkbox' || el.tagName === 'SELECT')) {
        const d = S.deps[+el.dataset.dep];
        d[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value;
        if (el.dataset.k === 'relation') { if (d.relation !== 'child') d.college = false; renderForm(); }
      } else return;
      renderResult();
    });
    sec.addEventListener('click', (e) => {
      const t = e.target;
      if (t.id === 'ti-add-dep') { S.deps.push({ relation: 'child', age: '' }); renderForm(); renderResult(); }
      else if (t.dataset && t.dataset.deldep != null) { S.deps.splice(+t.dataset.deldep, 1); renderForm(); renderResult(); }
      else if (t.id === 'ti-to-amt') toAmt();
    });
  });
})();
