// ============================================================
// 客戶專區「我的保單」：客戶用業務員給的邀請碼註冊，登入後唯讀查看自己的保單
// 資料只透過資料庫函式 portal_policies() 讀取（只回傳自己的保單、不含扣款帳號等內部欄位）
// ============================================================
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const VIEWS = ['v-login', 'v-signup', 'v-forgot', 'v-reset', 'v-bind', 'v-list', 'v-home', 'v-car'];
  const SUB = { 'v-home': '客戶專區', 'v-list': '保單資料', 'v-car': '我的強制險', 'v-login': '客戶登入', 'v-signup': '註冊', 'v-forgot': '重設密碼', 'v-reset': '設定新密碼', 'v-bind': '輸入邀請碼' };
  let curView = 'v-home';
  const show = (v) => {
    curView = v;
    VIEWS.forEach((x) => { $(x).hidden = x !== v; });
    $('cbar-sub').textContent = SUB[v] || '客戶專區';
    $('cbar-back').hidden = v === 'v-home';
    $('cbar-btn').hidden = ['v-login', 'v-signup', 'v-forgot', 'v-reset'].includes(v);
    window.scrollTo(0, 0);
  };
  const KEY = 'eastone-portal-invite';
  const store = { get: () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } },
    set: (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* 無痕 */ } } };
  const errText = (e) => {
    const m = String((e && e.message) || e || '');
    if (/invalid login credentials/i.test(m)) return '手機號碼或密碼錯誤';
    if (/email not confirmed/i.test(m)) return '信箱還沒確認，請到信箱點確認信後再登入';
    if (/already registered|already been registered/i.test(m)) return '這個信箱已經註冊過，請直接登入';
    if (/signups not allowed|signup is disabled/i.test(m)) return '目前暫停開放註冊，請透過 LINE 聯繫東石';
    if (/password/i.test(m) && /least|short|weak/i.test(m)) return '密碼太簡單，請至少 8 碼並混合英數字';
    if (/fetch|network/i.test(m)) return '無法連線，請確認網路後再試';
    return m.replace(/^.*?ERROR:\s*/, '') || '發生錯誤，請稍後再試';
  };
  const lineUrl = `https://line.me/R/ti/p/${encodeURIComponent(LINE_OA_ID || '')}`;
  $('my-line').href = lineUrl;

  // ---------- 客戶首頁：四大區塊；未登入時保單資料、東石行情上鎖，點了去登入 ----------
  const ICON = {
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    news: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',
    chart: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    car: '<path d="M5 17h14M5 17a2 2 0 1 1-4 0v-5l2-5h14l2 5v5a2 2 0 1 1-4 0"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M3 12h18"/>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
  let signedIn = false;
  $('mh-contact').href = lineUrl;
  function home(name, sub) {
    signedIn = !!name;
    $('mh-hello').textContent = name ? `${name} 您好` : '歡迎';
    $('mh-sub').textContent = sub || '登入後可查看您的保單資料';
    $('cbar-btn').textContent = signedIn ? '登出' : '登入';
    $('cbar-btn').classList.toggle('in', signedIn);
    if (!signedIn) $('mh-car').hidden = true; else loadCars();
    document.querySelectorAll('#v-list .mh-tile').forEach((t) => { t.querySelector('i').innerHTML = svg(t.dataset.icon); });
    document.querySelectorAll('#v-home .mh-tile').forEach((t) => {
      const locked = !signedIn && t.dataset.lock;
      t.classList.toggle('locked', !!locked);
      t.querySelector('i').innerHTML = svg(locked ? 'lock' : t.dataset.icon);
      if (!t.dataset.sub) t.dataset.sub = t.querySelector('span').textContent;
      t.querySelector('span').textContent = locked ? '登入後查看' : t.dataset.sub;
    });
    show('v-home');
  }
  document.querySelectorAll('.mh-tile[data-lock]').forEach((t) => t.addEventListener('click', (e) => {
    if (!signedIn) { e.preventDefault(); show('v-login'); }
  }));
  $('mh-policy').addEventListener('click', (e) => { e.preventDefault(); if (signedIn) show('v-list'); });
  $('cbar-back').addEventListener('click', () => (signedIn ? show('v-home') : home(null)));

  // ---------- 我的強制險與車險（產險資料，115/12/08）：打開東石就找得到強制險，不用再去保險公司網站 ----------
  const rocDay = (d) => (/^\d{4}-\d\d-\d\d$/.test(d || '') ? `${+d.slice(0, 4) - 1911}/${d.slice(5, 7)}/${d.slice(8, 10)}` : '—');
  const daysLeft = (d) => Math.round((Date.parse(d) - Date.parse(new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10))) / 864e5);
  const state = (end, start) => { if (start && daysLeft(start) > 0) return ['warn', `${rocDay(start)} 起生效`]; const n = daysLeft(end); return !isFinite(n) ? ['', ''] : n < 0 ? ['bad', '已到期'] : n <= 30 ? ['warn', `剩 ${n} 天到期`] : ['ok', '有效中']; };
  let cars = [];
  async function loadCars() {
    try { const { data } = await sb.rpc('portal_vehicles'); cars = data || []; } catch { cars = []; }
    const a = $('mh-car');
    if (!cars.length) { a.hidden = true; $('my-pc').innerHTML = ''; return; }
    const soon = cars.filter((c) => c.compulsory && daysLeft(c.compulsory.end) <= 30);
    a.innerHTML = `<i>${svg('car')}</i><div><b>我的強制險保險證</b><span>${cars.length} 輛車${soon.length ? `・${soon.length} 輛 30 天內到期` : '・皆在有效期間'}</span></div><em>›</em>`;
    a.classList.toggle('warn', !!soon.length);
    a.hidden = false;
    const html = cars.map((c) => {
      const k = c.compulsory, v = c.voluntary;
      const [cls, txt] = k ? state(k.end, k.start) : ['', ''];
      return `<article class="car-card">
        <div class="car-plate">${esc(c.plate || '—')}</div>
        <div class="car-sub">${esc([c.vehicle_type && c.vehicle_type.replace(/^\d+\s*/, ''), c.model].filter(Boolean).join('・'))}${c.insured_name ? `・被保險人 ${esc(c.insured_name)}` : ''}</div>
        ${k ? `<div class="car-k"><div class="car-k-h"><b>強制汽車責任保險</b><span class="car-st ${cls}">${txt}</span></div>
          <dl><div><dt>保險公司</dt><dd>${esc(k.company)}</dd></div><div><dt>保險證號碼</dt><dd class="mono">${esc(k.policy_no)}</dd></div>
          <div class="wide"><dt>保險期間</dt><dd>${rocDay(k.start)} ～ ${rocDay(k.end)}</dd></div></dl>
          ${c.cert ? `<button type="button" class="car-cert" data-path="${esc(c.cert)}">查看強制險保險證</button>` : ''}
          <label class="car-up">${c.cert ? '換一張保險證' : '上傳電子式保險證'}<input type="file" accept="image/*,application/pdf" hidden data-key="${esc(c.key || '')}" data-old="${esc(c.cert || '')}"></label>
          <button type="button" class="car-copy" data-no="${esc(k.policy_no)}">複製保險證號碼</button></div>` : '<div class="car-none">這輛車目前沒有強制險紀錄</div>'}
        ${v ? `<details class="car-v"><summary>任意險 ${rocDay(v.start)} ～ ${rocDay(v.end)}</summary>
          <div class="mono">保單號碼 ${esc(v.policy_no)}</div>
          ${(v.items || []).map((i) => `<div class="car-i"><span>${esc(i.item)}</span><b>${esc(i.amount || '')}</b></div>`).join('')}</details>` : ''}
      </article>`;
    }).join('');
    $('car-list').innerHTML = html;
    // 保單資料頁也列出產險（車險）；沒有壽險時拿掉「沒有建檔的保單」
    $('my-pc').innerHTML = `<h2 class="my-h2">產險（車險）${cars.length} 張</h2>${html}`;
    const empty = document.querySelector('#my-policies .my-empty');
    if (empty) empty.remove();
    const lifeN = document.querySelectorAll('#my-policies .my-card').length;
    if (lifeN) document.querySelector('#my-policies').insertAdjacentHTML('afterbegin', `<h2 class="my-h2">壽險 ${lifeN} 張</h2>`);
    const okCars = cars.filter((c) => c.compulsory && daysLeft(c.compulsory.end) >= 0).length;
    $('my-stats').innerHTML = `<div><b>${lifeN}</b><span>張壽險</span></div><div><b>${cars.length}</b><span>張產險</span></div><div><b>${okCars}</b><span>張強制險有效</span></div>`;
  }
  $('mh-car').addEventListener('click', (e) => { e.preventDefault(); show('v-car'); });
  // 保險證：開成全螢幕圖片，長按就能存到手機；PDF 直接開新分頁
  async function openCert(path) {
    const { data } = await sb.storage.from('cali-certs').createSignedUrl(path, 600);
    if (!data?.signedUrl) return alert('目前打不開保險證，請按「聯繫東石」。');
    if (/\.pdf$/i.test(path)) { window.open(data.signedUrl, '_blank'); return; }
    const ov = document.createElement('div');
    ov.className = 'cert-ov';
    ov.innerHTML = `<img src="${data.signedUrl}" alt="強制險保險證"><p>長按圖片可存到手機</p><button type="button">關閉</button>`;
    ov.addEventListener('click', (e) => { if (e.target.tagName !== 'IMG') ov.remove(); });
    document.body.appendChild(ov);
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('.car-cert'); if (b) openCert(b.dataset.path); });
  // 客戶自己上傳電子式保險證（官方網站下載的圖片或 PDF），之後打開東石或在 LINE 就拿得到
  document.addEventListener('change', async (e) => {
    const inp = e.target.closest('.car-up input'); if (!inp || !inp.files[0]) return;
    const file = inp.files[0], lab = inp.parentElement;
    if (file.size > 10 * 1024 * 1024) { alert('檔案超過 10MB，請改傳較小的圖片。'); return; }
    const ext = file.type === 'application/pdf' ? 'pdf' : (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    lab.firstChild.textContent = '上傳中…';
    if (inp.dataset.old) await sb.storage.from('cali-certs').remove([inp.dataset.old]);
    const { error } = await sb.storage.from('cali-certs').upload(`${inp.dataset.key}.${ext}`, file, { upsert: true, contentType: file.type });
    if (error) { lab.firstChild.textContent = '上傳失敗，請再試一次'; return; }
    await loadCars();
  });
  $('car-list').addEventListener('click', async (e) => {
    const b = e.target.closest('.car-copy'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.no); b.textContent = '已複製'; } catch { b.textContent = b.dataset.no; }
    setTimeout(() => { b.textContent = '複製保險證號碼'; }, 1800);
  });
  $('cbar-btn').addEventListener('click', async () => {
    if (!signedIn) return show('v-login');
    await sb.auth.signOut({ scope: 'local' }); home(null);
  });

  // ---------- LINE 收財經日報：產生綁定碼，傳給官方帳號就完成（週一到週五早上 9 點送達；主人 115/12/07） ----------
  $('my-daily').addEventListener('click', async (ev) => {
    ev.preventDefault();
    const box = $('my-daily-box');
    box.hidden = false;
    box.innerHTML = '產生中…';
    const { data: code, error } = await sb.rpc('create_line_link_code');
    if (error) { box.textContent = errText(error); return; }
    box.innerHTML = `<b>每天早上的財經日報，傳到您的 LINE</b>
      <ol><li><a href="${lineUrl}" target="_blank" rel="noopener">加入東石官方帳號</a>（已加入可略過）</li>
      <li>把下面這組號碼傳給官方帳號（30 分鐘內有效）</li></ol>
      <div class="my-code">${esc(code)}</div>
      <small>收到「訂閱成功」就完成了。週一到週五早上 9 點送達；不想收時傳「解除綁定」。</small>`;
  });

  const invite = (new URLSearchParams(location.search).get('invite') || '').trim().toUpperCase();
  if (invite) store.set(invite);

  async function redeem(code) {
    const { data, error } = await sb.rpc('portal_redeem', { p_code: code });
    if (error) throw error;
    store.set('');
    if (invite) history.replaceState(null, '', location.pathname);
    return data;
  }

  async function enter() {
    const { data, error } = await sb.rpc('portal_policies');
    if (error) throw error;
    if (data) {
      render(data);
      const { data: reps } = await sb.rpc('portal_reports');
      const ymd = (d) => { const [y, m, dd] = String(d).split('-').map(Number); return `${y} 年 ${m} 月 ${dd} 日`; };
      loadFunds();
      $('my-reports').innerHTML = (reps || []).length ? `<h2 class="my-h2">我的資產負債報表</h2>${reps.map((r) =>
        `<a class="my-rep" href="report.html?snap=${encodeURIComponent(r.id)}"><b>${esc(r.title || '資產負債報表')}</b><span>${ymd(r.as_of)} 的資料</span></a>`).join('')}<h2 class="my-h2">我的保單</h2>` : '';
      return;
    }
    const pending = store.get();
    if (pending) {
      try { await redeem(pending); return enter(); } catch (e) { $('bd-code').value = pending; $('bd-msg').textContent = errText(e); store.set(''); }
    }
    show('v-bind');
  }

  // ---------- 我的基金：投資型保單連結標的與基金的淨值、報酬、配息（資料：東石行情，政府開放資料） ----------
  const FUND_DATA = 'https://eastonesd.github.io/eastone.stock/data/funds/';
  const rocD = (d) => `${+d.slice(0, 4) - 1911}/${d.slice(5, 7)}/${d.slice(8, 10)}`;
  const pctTxt = (x) => (x == null || !isFinite(x) ? '—' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)}%`);
  const csvRows = async (path) => {
    try {
      const r = await fetch(FUND_DATA + path, { cache: 'no-cache' });
      return r.ok ? (await r.text()).trim().split('\n').slice(1).map((l) => l.split(',')) : [];
    } catch { return []; }
  };
  async function loadFunds() {
    const box = $('my-funds');
    const { data: list } = await sb.rpc('portal_funds');
    if (!(list || []).length) { box.innerHTML = ''; return; }
    let names = {};
    try {
      const idx = await (await fetch(FUND_DATA + 'index.json', { cache: 'no-cache' })).json();
      const want = new Set(list.map((f) => f.id));
      idx.funds.forEach((r) => { if (want.has(r[0])) names[r[0]] = { name: r[1], ccy: r[3] }; });
    } catch { /* 沒有名稱就顯示代號 */ }
    const cards = await Promise.all(list.map(async (f) => {
      const nav = (await csvRows(`nav/${encodeURIComponent(f.id)}.csv`)).map(([d, v]) => [d, Number(v)]).filter(([d, v]) => /^\d{4}-\d\d-\d\d$/.test(d) && v > 0);
      const divs = (await csvRows(`div/${encodeURIComponent(f.id)}.csv`)).map(([d, a, i, c]) => ({ d, amt: Number(a), cap: c === undefined || c === '' ? null : Number(c) })).filter((x) => x.amt > 0);
      if (!nav.length) return '';
      const [lastD, last] = nav[nav.length - 1];
      const back = (days) => { const t = new Date(Date.parse(lastD) - days * 864e5).toISOString().slice(0, 10); const b = [...nav].reverse().find(([d]) => d <= t); return b && Date.parse(lastD) - Date.parse(b[0]) <= (days + 10) * 864e5 && nav[0][0] <= t ? last / b[1] - 1 : null; };
      const yearAgo = new Date(Date.parse(lastD) - 365 * 864e5).toISOString().slice(0, 10);
      const yrDivs = divs.filter((x) => x.d > yearAgo);
      const yieldY = yrDivs.length && nav[0][0] <= yearAgo ? yrDivs.reduce((s, x) => s + x.amt, 0) / last : null;
      const lastDiv = divs[divs.length - 1];
      const nm = names[f.id] || { name: f.id, ccy: '' };
      const row = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
      return `<div class="my-fund">
        <div class="my-fund-h"><b>${esc(nm.name)}</b>${f.policy ? `<small>${esc(f.policy)}</small>` : ''}</div>
        <div class="my-fund-g">
          ${row('最新淨值', `${last}${nm.ccy && nm.ccy !== 'TWD' ? ' ' + esc(nm.ccy) : ''}<small>${rocD(lastD)}</small>`)}
          ${row('近 1 個月', pctTxt(back(30)))}
          ${row('近 3 個月', pctTxt(back(91)))}
          ${row('近 1 年', pctTxt(back(365)))}
          ${lastDiv ? row('最近配息', `每單位 ${lastDiv.amt}<small>除息 ${rocD(lastDiv.d)}</small>`) : ''}
          ${yieldY != null ? row('近一年配息率', `${(yieldY * 100).toFixed(2)}%`) : ''}
          ${lastDiv && lastDiv.cap != null ? row('配息來自本金', `${lastDiv.cap}%`) : ''}
        </div></div>`;
    }));
    const html = cards.filter(Boolean).join('');
    box.innerHTML = html ? `<h2 class="my-h2">我的基金與投資標的</h2>${html}
      <p class="my-fund-note">淨值與配息取自投信投顧公會、集保結算所等公開資料，報酬未含配息；「—」代表資料累積中。僅供查閱，不構成投資建議，實際以基金公司與保險公司公告為準。</p>` : '';
  }

  const money = (v, ccy) => {
    const n = Number(v);
    if (!isFinite(n) || !v) return '—';
    return `${n.toLocaleString('zh-TW')}${!ccy || ccy === 'TWD' ? ' 元' : ' ' + ccy}`;
  };
  const sa = (x) => {
    const n = x && x.sum_assured;
    if (!x || x.sa_unit === '附加' || !n || Number(n) === 0) return '—';
    const u = x.sa_unit || '';
    if (u === '萬') return `${Number(n).toLocaleString('zh-TW')} 萬元`;
    if (u === '元') return `${Number(n).toLocaleString('zh-TW')} 元`;
    return `${n} ${u}`;
  };

  function render(d) {
    $('my-name').textContent = d.name ? `${d.name} 的保單` : '保單資料';
    const list = d.policies || [];
    const active = list.filter((p) => !p.status || p.status === '正常').length;
    const companies = new Set(list.map((p) => p.company).filter(Boolean)).size;
    $('my-stats').innerHTML = list.length ? `<div><b>${list.length}</b><span>張保單</span></div><div><b>${active}</b><span>張正常有效</span></div><div><b>${companies}</b><span>家保險公司</span></div>` : '';
    $('my-policies').innerHTML = list.length ? list.map((p) => {
      const m = p.main || {};
      const riders = (p.riders || []).map((r) => `<tr><td>${esc(r.name || r.code)}<div class="my-mini">${esc(r.code || '')}${r.insured_name ? '・被保人 ' + esc(r.insured_name) : ''}</div></td>
        <td>${sa(r)}</td><td>${esc(r.coverage || r.term || '—')}</td><td class="num">${money(r.premium)}</td></tr>`).join('');
      const bens = (p.beneficiaries || []).filter((b) => b.name).map((b) => `${esc(b.name)}${b.ratio ? ` ${esc(b.ratio)}%` : ''}`).join('、');
      const ag = p.agent || {};
      return `<article class="my-card">
        <header><div><span class="my-co">${esc(p.company || '')}</span><b>${esc(m.name || m.code || '保單')}</b></div>
          <span class="my-st ${p.status && p.status !== '正常' ? 'warn' : ''}">${esc(p.status || '正常')}</span></header>
        <dl>
          <div><dt>保單號碼</dt><dd>${esc(p.policy_no || '—')}</dd></div>
          <div><dt>生效日</dt><dd>${esc(p.effective_date || '—')}</dd></div>
          <div><dt>要保人</dt><dd>${esc(p.applicant_name || '—')}</dd></div>
          <div><dt>被保人</dt><dd>${esc(p.insured_name || '—')}</dd></div>
          <div><dt>主約保額</dt><dd>${sa(m)}</dd></div>
          <div><dt>繳費年期／保障</dt><dd>${esc(m.term || '—')}／${esc(m.coverage || '—')}</dd></div>
          <div><dt>繳別</dt><dd>${esc(p.pay_mode || '—')}</dd></div>
          <div><dt>總保費</dt><dd>${money(p.total_premium, p.currency)}</dd></div>
          <div class="wide"><dt>受益人</dt><dd>${bens || '—'}</dd></div>
          ${ag.name ? `<div class="wide"><dt>服務業務員</dt><dd>${esc(ag.name)}${ag.license_no ? `（登錄字號 ${esc(ag.license_no)}）` : ''}</dd></div>` : ''}
        </dl>
        ${riders ? `<table><thead><tr><th>附約</th><th>保額</th><th>保障</th><th class="num">保費</th></tr></thead><tbody>${riders}</tbody></table>` : ''}
      </article>`;
    }).join('') : '<div class="my-empty">目前沒有建檔的保單。如有疑問請透過 LINE 聯繫東石。</div>';
    const t = new Date(Date.now() + 8 * 3600e3);
    const wk = '日一二三四五六'[t.getUTCDay()];
    const today = `${t.getUTCFullYear() - 1911}/${String(t.getUTCMonth() + 1).padStart(2, '0')}/${String(t.getUTCDate()).padStart(2, '0')}（${wk}）`;
    home(d.name || '', list.length ? `${today}・${active === list.length ? '保單皆正常有效' : `${active}／${list.length} 張保單正常有效`}` : today);
  }

  async function boot() {
    const { data } = await sb.auth.getSession();
    if (/type=recovery/.test(location.hash)) return show('v-reset');
    if (data && data.session) {
      try { await enter(); } catch (e) { show('v-bind'); $('bd-msg').textContent = errText(e); }
    } else if (invite) { $('su-code').value = invite; show('v-signup'); } else home(null);
  }
  sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') show('v-reset'); });

  // 手機帳號在系統內存成 <手機>@phone.eastone.invalid；以前用信箱註冊的照樣可以打信箱登入
  const normPhone = (v) => { let d = String(v || '').replace(/\D/g, ''); if (d.startsWith('886')) d = '0' + d.slice(3); return d; };
  const loginId = (v) => (String(v).includes('@') ? String(v).trim() : `${normPhone(v)}@phone.eastone.invalid`);
  const busy = (form, on) => { const b = form.querySelector('button[type=submit]'); b.disabled = on; };
  const go = (v) => (e) => { e.preventDefault(); show(v); };
  $('to-signup').addEventListener('click', go('v-signup'));
  $('to-login').addEventListener('click', go('v-login'));
  $('to-forgot').addEventListener('click', go('v-forgot'));
  document.querySelectorAll('.back-login').forEach((a) => a.addEventListener('click', go('v-login')));
  document.querySelectorAll('.do-logout').forEach((a) => a.addEventListener('click', async (e) => { e.preventDefault(); await sb.auth.signOut({ scope: 'local' }); home(null); }));

  $('v-login').addEventListener('submit', async (e) => {
    e.preventDefault(); busy(e.target, true); $('li-msg').textContent = '';
    try {
      const { error } = await sb.auth.signInWithPassword({ email: loginId($('li-email').value), password: $('li-pass').value });
      if (error) throw error;
      await enter();
    } catch (err) { $('li-msg').textContent = errText(err); } finally { busy(e.target, false); }
  });

  $('v-signup').addEventListener('submit', async (e) => {
    e.preventDefault(); busy(e.target, true); $('su-msg').textContent = '';
    const code = $('su-code').value.trim().toUpperCase();
    try {
      if (!/^[A-Z0-9]{6,12}$/.test(code)) throw new Error('邀請碼格式不正確');
      // 不開放公開註冊：由後端函式驗證邀請碼後才建立帳號並綁定
      const phone = normPhone($('su-email').value), password = $('su-pass').value;
      if (!/^09\d{8}$/.test(phone)) throw new Error('請輸入 09 開頭的 10 碼手機號碼');
      const email = loginId(phone);
      const { data, error } = await sb.functions.invoke('portal-signup', { body: { code, phone, password } });
      if (error) {
        let m = '註冊失敗，請稍後再試';
        try { m = (await error.context.json()).error || m; } catch { /* 讀不到原因 */ }
        throw new Error(m);
      }
      if (!data || !data.ok) throw new Error((data && data.error) || '註冊失敗');
      store.set('');
      if (invite) history.replaceState(null, '', location.pathname);
      const { error: e2 } = await sb.auth.signInWithPassword({ email, password });
      if (e2) throw e2;
      await enter();
    } catch (err) { $('su-msg').textContent = errText(err); } finally { busy(e.target, false); }
  });

  $('v-bind').addEventListener('submit', async (e) => {
    e.preventDefault(); busy(e.target, true); $('bd-msg').textContent = '';
    try { await redeem($('bd-code').value.trim()); await enter(); } catch (err) { $('bd-msg').textContent = errText(err); } finally { busy(e.target, false); }
  });

  $('v-forgot').addEventListener('submit', async (e) => {
    e.preventDefault(); busy(e.target, true);
    const { error } = await sb.auth.resetPasswordForEmail($('fg-email').value.trim(), { redirectTo: `${location.origin}${location.pathname}` });
    $('fg-msg').textContent = error ? errText(error) : '已寄出重設信，請到信箱點連結設定新密碼。';
    busy(e.target, false);
  });

  $('v-reset').addEventListener('submit', async (e) => {
    e.preventDefault(); busy(e.target, true);
    const { error } = await sb.auth.updateUser({ password: $('rs-pass').value });
    if (error) { $('rs-msg').textContent = errText(error); busy(e.target, false); return; }
    history.replaceState(null, '', location.pathname);
    try { await enter(); } catch { show('v-login'); }
    busy(e.target, false);
  });

  boot();
})();
