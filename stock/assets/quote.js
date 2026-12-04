/*
 * 東石行情 - 資料整理（只呈現事實，不評分、不給燈號或進出場建議）
 * ================================================================
 * 115/12/04 起取代原本的評分引擎：公開頁面只顯示股價、均線、估值與財報等客觀數字，
 * 避免構成證券投資顧問業務。評分邏輯已移到內部研究環境，不在這個網站上。
 *
 * 輸入的 bundle 就是 FinMind v4 API 回傳的 data 陣列，欄位名稱不變。
 */
(function (root) {
  "use strict";

  const isNum = (x) => typeof x === "number" && isFinite(x);
  const sum = (w) => w.reduce((a, b) => a + b, 0);
  const avg = (w) => sum(w) / w.length;
  const last = (arr) => arr[arr.length - 1];
  const round = (x, d) => (isNum(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
  const fmtPct = (x, d = 1, sign = false) => (sign && x > 0 ? "+" : "") + (x * 100).toFixed(d) + "%";
  const fmtNum = (x, d = 2) => Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtInt = (x) => Math.round(x).toLocaleString("en-US");
  const quarterLabel = (d) => d.slice(0, 4) + "Q" + (Math.floor((+d.slice(5, 7) - 1) / 3) + 1);
  const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

  function rolling(arr, n, fn) {
    const out = new Array(arr.length).fill(null);
    for (let i = n - 1; i < arr.length; i++) {
      const w = arr.slice(i - n + 1, i + 1);
      out[i] = w.every(isNum) ? fn(w) : null;
    }
    return out;
  }

  function pivot(rows) {
    const map = {};
    (rows || []).forEach((r) => {
      const v = Number(r.value);
      if (!isFinite(v)) return;
      (map[r.type] = map[r.type] || {});
      if (!(r.date in map[r.type])) map[r.type][r.date] = v;
    });
    const out = {};
    Object.keys(map).forEach((t) => { out[t] = Object.keys(map[t]).sort().map((d) => [d, map[t][d]]); });
    return out;
  }
  const pick = (p, ...names) => { for (const n of names) if (p[n] && p[n].length) return p[n]; return []; };

  // 台股欄位：close / Trading_Volume / spread；美股欄位：Close / Volume，沒有漲跌，用前一日收盤自己算
  function preparePrice(daily) {
    const rows = daily.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    const close = rows.map((r) => Number(r.close != null ? r.close : r.Close));
    const p = {
      date: rows.map((r) => r.date),
      close,
      volume: rows.map((r) => Number(r.Trading_Volume != null ? r.Trading_Volume : r.Volume)),
      spread: rows.map((r, i) => (r.spread != null ? Number(r.spread) : i > 0 ? close[i] - close[i - 1] : null)),
    };
    [20, 60, 240].forEach((n) => { p["MA" + n] = rolling(p.close, n, avg); });
    return p;
  }

  const fact = (name, value_text, detail) => ({ name, value_text: value_text || "資料不足", detail: detail || "" });

  // 價格面：一年區間、漲跌幅、成交量（純統計）
  function priceFacts(p, us) {
    const L = p.close.length - 1, from = Math.max(0, L - 249);
    const yr = p.close.slice(from).filter(isNum);
    const out = [];
    if (yr.length) {
      const hi = Math.max(...yr), lo = Math.min(...yr);
      out.push(fact("近一年最高／最低", fmtNum(hi) + "／" + fmtNum(lo), "依每日收盤價"));
      const base = p.close[from];
      if (isNum(base) && base) out.push(fact("近一年漲跌幅", fmtPct(p.close[L] / base - 1, 1, true), p.date[from] + " 起算"));
    }
    const v = p.volume[L];
    if (isNum(v)) out.push(fact("最新成交量", us ? fmtInt(v) + " 股" : fmtInt(v / 1000) + " 張", p.date[L]));
    return out;
  }

  // 財報、估值、籌碼：只列數字與出處，不打分數
  // 順序配合電腦版 5＋5：上排「一年高低、漲跌幅、成交量、法人、本益比」，下排「淨值比、殖利率、EPS、ROE、負債比」
  function companyFacts(bundle, warnings) {
    const income = pivot(bundle.income), balance = pivot(bundle.balance);
    const out = [];

    if ((bundle.inst || []).length) {
      const byDate = {};
      bundle.inst.forEach((r) => { byDate[r.date] = (byDate[r.date] || 0) + Number(r.buy) - Number(r.sell); });
      const d = Object.keys(byDate).sort().pop(), n = byDate[d] / 1000;
      out.push(fact("三大法人買賣超", (n > 0 ? "+" : "") + fmtInt(n) + " 張", d + "（合計）"));
    }

    const perRows = (bundle.per || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    const lastPer = last(perRows);
    if (lastPer) {
      const per = Number(lastPer.PER), pbr = Number(lastPer.PBR), dy = Number(lastPer.dividend_yield);
      out.push(fact("本益比", isNum(per) && per > 0 ? per.toFixed(1) + " 倍" : per === 0 ? "近四季虧損" : "", lastPer.date));
      if (isNum(pbr)) out.push(fact("股價淨值比", pbr.toFixed(2) + " 倍", lastPer.date));
      if (isNum(dy)) out.push(fact("殖利率", dy.toFixed(2) + "%", lastPer.date));
    }

    const eps = pick(income, "EPS", "BasicEarningsPerShare");
    if (eps.length) {
      const [d, cur] = last(eps);
      const prevDate = (+d.slice(0, 4) - 1) + d.slice(4);
      const prev = eps.find((x) => x[0] === prevDate);
      out.push(fact("每股盈餘 EPS", cur.toFixed(2) + " 元", quarterLabel(d) + (prev ? "；去年同期 " + prev[1].toFixed(2) + " 元" : "")));
    }

    const ni = pick(income, "IncomeAfterTaxes", "IncomeAfterTax", "IncomeFromContinuingOperations", "ProfitLoss", "NetIncomeLoss");
    const equity = pick(balance, "Equity", "EquityAttributableToOwnersOfParent", "StockholdersEquity");
    if (ni.length >= 4 && equity.length) {
      const last4 = ni.slice(-4), span = daysBetween(last4[0][0], last4[3][0]);
      if (span >= 240 && span <= 300) out.push(fact("股東權益報酬率 ROE", fmtPct(sum(last4.map((x) => x[1])) / last(equity)[1]), "近四季淨利 ÷ 股東權益（" + quarterLabel(last(equity)[0]) + "）"));
    }

    const liab = pick(balance, "TotalLiabilities", "Liabilities"), assets = pick(balance, "TotalAssets");
    if (liab.length && assets.length) out.push(fact("負債比", fmtPct(last(liab)[1] / last(assets)[1]), quarterLabel(last(liab)[0]) + " 資產負債表"));

    if (!(bundle.income || []).length) warnings.push("查無財報資料（新上市股票或資料源尚未更新）");
    return out;
  }

  function diagnose(stockId, bundle, name) {
    if (!bundle.daily || !bundle.daily.length) {
      const err = new Error("找不到 " + stockId + " 的股價資料：代號有誤，或這檔已經下市");
      err.notFound = true;
      throw err;
    }
    const warnings = [];
    const us = isUS(stockId), etf = isEtf(stockId);
    const price = preparePrice(bundle.daily);
    const L = price.close.length - 1;
    const close = price.close[L], spread = price.spread[L];
    const prevClose = isNum(spread) ? close - spread : null;
    const from = Math.max(0, L - 249);
    const tail = (arr) => arr.slice(from).map((x) => round(x, 2));
    if (price.close.length < 240) warnings.push("上市未滿一年，年線（MA240）資料不足");

    return {
      stock: { id: stockId, name: name || "" },
      as_of: price.date[L],
      price: { close: round(close, 2), change: round(spread, 2), change_pct: prevClose ? round(spread / prevClose, 4) : null },
      etf,
      market: us ? "US" : "TW",
      us_etf: us && !!bundle.usEtf,
      etf_type: us ? { code: "", label: bundle.usEtf ? "美股 ETF" : "美股", family: "us", foreign: true } : etfType(stockId),
      facts: [...priceFacts(price, us), ...(us || etf ? [] : companyFacts(bundle, warnings))],
      chart: {
        dates: price.date.slice(from),
        close: tail(price.close), MA20: tail(price.MA20), MA60: tail(price.MA60), MA240: tail(price.MA240),
      },
      warnings,
    };
  }

  // 台灣 ETF 代號一律 00 開頭（例如 0050、00878）
  function isEtf(stockId) { return /^00/.test(String(stockId || "")); }
  // 美股代號是英文字母開頭（AAPL、BRK-B）；台股一律數字開頭
  function isUS(stockId) { return /^[A-Za-z]/.test(String(stockId || "")); }

  // ETF 代號結尾的英文字母代表類別，例如 00679B、00631L、00632R、00635U、00980A
  const ETF_SUFFIX = {
    B: { label: "債券型", family: "bond" }, L: { label: "槓桿型", family: "lev" }, R: { label: "反向型", family: "inv" },
    U: { label: "期貨型", family: "fut" }, A: { label: "主動式", family: "active" }, D: { label: "主動式債券型", family: "bond" },
    T: { label: "被動式平衡型", family: "mix" },
    K: { label: "股票型", family: "stock", foreign: true }, C: { label: "債券型", family: "bond", foreign: true },
    M: { label: "槓桿型", family: "lev", foreign: true }, S: { label: "反向型", family: "inv", foreign: true },
    V: { label: "期貨型", family: "fut", foreign: true },
  };
  function etfType(stockId) {
    if (!isEtf(stockId)) return null;
    const m = /([A-Za-z])$/.exec(String(stockId));
    if (!m) return { code: "", label: "ETF", family: "stock", foreign: false };
    const code = m[1].toUpperCase(), t = ETF_SUFFIX[code];
    if (!t) return { code, label: "ETF（" + code + " 類）", family: "other", foreign: false };
    return { code, label: (t.foreign ? "外幣計價 · " : "") + t.label + " ETF", family: t.family, foreign: !!t.foreign };
  }

  // 資料格式版本：自選股存的舊資料（含舊版分數）一律視為過期，開啟時自動改抓新格式
  const VERSION = 3;

  const api = { diagnose, isEtf, isUS, etfType, VERSION };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Quote = api;
})(typeof self !== "undefined" ? self : this);
