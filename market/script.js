// 財經日報 前端邏輯
// 每 60 秒更新一次：四大指數、即時匯率（來自 Supabase 的 market-data 服務，代抓 Yahoo Finance）、財經頭條。
// market-data 抓不到匯率時，自動改用 open.er-api.com（每日更新一次）當備援。

const REFRESH_MS = 60 * 1000; // 60 秒

// 行情服務（四大指數 + 台幣匯率），公開資料、不需登入
const MARKET_URL = "https://kocyedkngpxckixtudku.supabase.co/functions/v1/market-data";

// 匯率目標幣別對應（1 單位外幣可兌換多少台幣 TWD）
const RATE_SYMBOLS = {
  "美元": "USD",
  "澳幣": "AUD",
  "日幣": "JPY",
  "人民幣": "CNY",
};


function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function setTodayDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  document.getElementById("today-date").textContent = `${y}.${m}.${d} News`;
}

// ---------------- 匯率 ----------------
function showRates(data) {
  document.querySelectorAll("#rates-grid .card").forEach((card) => {
    const valueEl = card.querySelector(".card-value");
    if (data[card.dataset.key] !== undefined) valueEl.textContent = data[card.dataset.key];
  });
}

// 備援：open.er-api.com（每日更新）
async function refreshRatesFallback() {
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD");
    const payload = await res.json();
    if (payload.result !== "success") throw new Error("匯率 API 回傳非成功狀態");

    const ratesUsdBase = payload.rates || {};
    const usdToTwd = ratesUsdBase["TWD"];
    if (!usdToTwd) throw new Error("回傳資料中找不到 TWD 匯率");

    const data = {};
    Object.entries(RATE_SYMBOLS).forEach(([label, code]) => {
      if (code === "USD") {
        data[label] = round3(usdToTwd);
        return;
      }
      const usdToCode = ratesUsdBase[code];
      if (usdToCode) data[label] = round3(usdToTwd / usdToCode);
    });
    showRates(data);
  } catch (err) {
    console.error("匯率更新失敗", err);
  }
}

// ---------------- 四大指數 ----------------
const fmtPrice = (n) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function showIndices(indices) {
  (indices || []).forEach((q) => {
    const card = document.querySelector(`#indices-grid .card[data-key="${q.key}"]`);
    if (!card) return;
    if (q.error || typeof q.price !== "number") return; // 抓不到就保留上一次的數字

    card.querySelector(".card-value").textContent = fmtPrice(q.price);
    const changeEl = card.querySelector(".card-change");
    const pctEl = card.querySelector(".card-pct");
    card.classList.remove("is-up", "is-down");
    if (typeof q.change === "number") {
      const sign = q.change > 0 ? "+" : q.change < 0 ? "−" : "";
      changeEl.textContent = `${sign}${fmtPrice(Math.abs(q.change))}`;
      pctEl.textContent = typeof q.changePct === "number" ? `(${sign}${Math.abs(q.changePct).toFixed(2)}%)` : "";
      if (q.change > 0) card.classList.add("is-up");
      if (q.change < 0) card.classList.add("is-down");
    } else {
      changeEl.textContent = "";
      pctEl.textContent = "";
    }
  });
}

// 指數與匯率一起向 market-data 服務要
async function refreshMarket() {
  try {
    const res = await fetch(MARKET_URL);
    const data = await res.json();
    showIndices(data.indices);
    queueFit();

    const fx = data.fx || {};
    const rates = {};
    Object.entries(RATE_SYMBOLS).forEach(([label, code]) => {
      if (typeof fx[code] === "number") rates[label] = round3(fx[code]);
    });
    if (Object.keys(rates).length === Object.keys(RATE_SYMBOLS).length) showRates(rates);
    else await refreshRatesFallback();
  } catch (err) {
    console.error("行情更新失敗", err);
    await refreshRatesFallback();
  }
}

// ---------------- 新聞 ----------------
// 優先讀 AI 重點摘要（news-digest：合併重複報導、改寫成中性標題＋一句重點，每天 07:55／12:55／18:55 更新）；
// 不再直接顯示 Google 新聞：它的 RSS 限個人非商業使用
const DIGEST_URL = "https://kocyedkngpxckixtudku.supabase.co/functions/v1/news-digest";
const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function refreshNews() {
  const list = document.getElementById("news-list");
  try {
    const res = await fetch(DIGEST_URL, { cache: "no-cache" });
    const d = await res.json();
    const items = (d.items || []).filter((x) => x.title && x.link).slice(0, 5);
    if (!res.ok || items.length < 3) throw new Error("摘要尚未產生");
    list.innerHTML = items.map((x) => `
        <li class="news-item digest">
          <a href="${escHtml(x.link)}" target="_blank" rel="noopener noreferrer">
            <span class="news-title">${escHtml(x.title)}</span>
            <span class="news-sum">${escHtml(x.summary)}</span>
          </a>
        </li>`).join("");
    fitHeadlines();
    return;
  } catch (err) {
    console.warn("AI 摘要讀取失敗，改用原始標題", err);
  }
  refreshRawNews(list);
}

function refreshRawNews(list) {
  list.innerHTML = '<li class="news-item skeleton">今日重點整理中，稍後再試</li>';
}

// 標題太長時先把字縮小一點（最多縮到 78%）讓整行顯示；真的放不下才用「…」
function fitHeadlines() {
  document.querySelectorAll(".news-item:not(.digest) a, .news-item.digest .news-title").forEach((a) => {
    a.style.fontSize = "";
    const base = parseFloat(getComputedStyle(a).fontSize);
    let size = base;
    while (a.scrollWidth > a.clientWidth && size > base * 0.78) {
      size -= 0.5;
      a.style.fontSize = `${size}px`;
    }
  });
  fitPage();
}
// 整頁一定要塞進一個畫面（每日截圖與手機都是單一畫面）：內容超出時逐步收緊
// fit-1 縮小間距與摘要字級 → fit-2 摘要只留一行 → fit-3 隱藏摘要（只剩標題）
// 每次都從「不收緊」重新量；字型、行情、新聞或畫面大小有變動就重量一次，空間夠了會自動放回摘要
function fitPage() {
  const page = document.querySelector(".page");
  if (!page) return;
  const fits = () => {
    const ps = getComputedStyle(page);
    const avail = page.clientHeight - parseFloat(ps.paddingTop) - parseFloat(ps.paddingBottom);
    const need = [...page.children].reduce((sum, k) => {
      const ks = getComputedStyle(k);
      return sum + k.getBoundingClientRect().height + parseFloat(ks.marginTop) + parseFloat(ks.marginBottom);
    }, 0);
    return need <= avail + 1;
  };
  const steps = ["fit-1", "fit-2", "fit-3"];
  document.body.classList.remove(...steps);
  for (const c of steps) {
    if (fits()) break;
    document.body.classList.add(c);
  }
}
let fitQueued = false;
function queueFit() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => { fitQueued = false; fitHeadlines(); });
}
let fitTimer;
window.addEventListener("resize", () => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(fitHeadlines, 150);
});
window.addEventListener("load", queueFit);
if (document.fonts) {
  if (document.fonts.ready) document.fonts.ready.then(queueFit);
  // 網路字型是用到才下載：新聞出現後字型才載完，要再量一次
  document.fonts.addEventListener?.("loadingdone", queueFit);
}
[600, 1500, 3000].forEach((ms) => setTimeout(queueFit, ms));

// ---------------- 啟動 ----------------
setTodayDate();
refreshMarket();
refreshNews();
setInterval(refreshMarket, REFRESH_MS);
setInterval(refreshNews, REFRESH_MS);

// ===== 手機／平板：下拉頁面自動刷新 =====
// 在最上方往下拉超過門檻後放開，重新抓指數、匯率與新聞（不重新整理整頁）
(function pullToRefresh() {
  const THRESHOLD = 70, MAX = 110;
  const tip = document.createElement('div');
  tip.className = 'ptr';
  tip.innerHTML = '<span class="ptr-icon">↓</span><span class="ptr-text">下拉更新</span>';
  document.body.appendChild(tip);
  let startY = null, dist = 0, busy = false;
  const atTop = () => (window.scrollY || document.documentElement.scrollTop || 0) <= 0;
  const show = (d) => {
    tip.style.transform = `translate(-50%, ${Math.min(d, MAX) - 50}px)`;
    tip.style.opacity = Math.min(1, d / THRESHOLD);
    tip.classList.toggle('ready', d >= THRESHOLD);
    tip.querySelector('.ptr-text').textContent = d >= THRESHOLD ? '放開更新' : '下拉更新';
  };
  const reset = () => { tip.style.transition = 'transform .2s, opacity .2s'; show(0); setTimeout(() => (tip.style.transition = ''), 220); };
  window.addEventListener('touchstart', (e) => {
    if (busy || e.touches.length !== 1 || !atTop()) { startY = null; return; }
    startY = e.touches[0].clientY; dist = 0;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (startY === null) return;
    dist = (e.touches[0].clientY - startY) * 0.55;
    if (dist > 0 && atTop()) { if (e.cancelable) e.preventDefault(); show(dist); }
  }, { passive: false });
  window.addEventListener('touchend', async () => {
    if (startY === null) return;
    startY = null;
    if (dist < THRESHOLD) { reset(); return; }
    busy = true;
    tip.classList.add('loading');
    tip.querySelector('.ptr-text').textContent = '更新中…';
    tip.style.transform = `translate(-50%, ${THRESHOLD - 50}px)`;
    try { await Promise.all([refreshMarket(), refreshNews()]); tip.querySelector('.ptr-text').textContent = '已更新'; }
    catch { tip.querySelector('.ptr-text').textContent = '更新失敗，稍後再試'; }
    tip.classList.remove('loading');
    setTimeout(() => { reset(); busy = false; }, 700);
  });
})();
